package tree

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"hash"
	"io"
	"io/fs"
	"os"
	"path"
	"regexp"
	"slices"
	"strings"
	"time"
)

const trashDir = ".leafwiki/trash"

var (
	ErrTrashNotFound = errors.New("trash entry not found")
	ErrTrashInvalid  = errors.New("invalid or incomplete trash entry")
	trashIDPattern   = regexp.MustCompile("^[A-Z2-7]{26,64}$")
)

// TrashActor captures the authenticated account at deletion time. Its ID
// remains canonical even if the username changes or is later reused.
type TrashActor struct {
	ID       string
	Username string
}

type TrashEntry struct {
	ID            string    `json:"id"`
	PageID        string    `json:"pageId"`
	ParentID      string    `json:"parentId"`
	Slug          string    `json:"slug"`
	Title         string    `json:"title"`
	Path          string    `json:"path"`
	DeletedAt     time.Time `json:"deletedAt"`
	DeletedBy     string    `json:"deletedBy"`
	DeletedByName string    `json:"deletedByName,omitempty"`
	Pages         int       `json:"pages"`
	Assets        int       `json:"assets"`
}

type trashRecord struct {
	Entry TrashEntry `json:"entry"`
	Node  *PageNode  `json:"node"`
	// Only page-owned directories are moved. Content-addressed shared blobs
	// and manifests may still be referenced by live pages or other entries.
	Digest string          `json:"digest"`
	Owned  map[string]bool `json:"owned"`
}

func (r *trashRecord) dir() string { return trashDir + "/" + r.Entry.ID }

func newTrashRecord(n *PageNode, actor TrashActor, preview DeletePreview) *trashRecord {
	return &trashRecord{Node: n, Owned: make(map[string]bool), Entry: TrashEntry{
		ID: rand.Text(), PageID: n.ID, Title: n.Title, Slug: n.Slug, Path: strings.TrimPrefix(n.CalculatePath(), "/"), ParentID: n.Parent.ID,
		DeletedAt: time.Now().UTC(), DeletedBy: actor.ID, DeletedByName: actor.Username, Pages: preview.Pages, Assets: preview.Assets,
	}}
}

func safeTrashPart(v string) bool {
	return v != "" && v != "." && v != ".." && !strings.ContainsAny(v, "/\\:\x00")
}

// Reject links even when the OS would resolve them inside the data directory.
// A redirect into a different page or service is never a valid trash path.
func trashStat(root *os.Root, rel string) (fs.FileInfo, error) {
	if !fs.ValidPath(rel) || rel == "." {
		return nil, ErrTrashInvalid
	}
	var info fs.FileInfo
	var err error
	prefix := ""
	for _, part := range strings.Split(rel, "/") {
		if !safeTrashPart(part) {
			return nil, ErrTrashInvalid
		}
		prefix = path.Join(prefix, part)
		info, err = root.Lstat(prefix)
		if err != nil {
			return nil, err
		}
		if !info.Mode().IsRegular() && !info.IsDir() {
			return nil, ErrTrashInvalid
		}
	}
	return info, nil
}

func requireVacant(root *os.Root, rel string) error {
	_, err := trashStat(root, rel)
	if errors.Is(err, fs.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	return ErrPageAlreadyExists
}

func readTrash(root *os.Root, id string) (*trashRecord, error) {
	if !trashIDPattern.MatchString(id) {
		return nil, ErrTrashNotFound
	}
	name := trashDir + "/" + id + "/entry.json"
	if _, err := trashStat(root, name); err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return nil, ErrTrashNotFound
		}
		return nil, err
	}
	b, err := root.ReadFile(name)
	if err != nil {
		return nil, err
	}
	var rec trashRecord
	if json.Unmarshal(b, &rec) != nil || rec.Entry.ID != id || rec.Node == nil || rec.Node.ID != rec.Entry.PageID ||
		rec.Entry.DeletedAt.IsZero() || rec.Owned == nil || rec.Entry.Slug != rec.Node.Slug {
		return nil, ErrTrashInvalid
	}
	return &rec, nil
}

func (t *TreeService) ListTrash() ([]TrashEntry, error) {
	t.mu.RLock()
	defer t.mu.RUnlock()
	root, err := os.OpenRoot(t.storageDir)
	if err != nil {
		return nil, err
	}
	defer func() { _ = root.Close() }()
	items := make([]TrashEntry, 0)
	if _, err := trashStat(root, trashDir); errors.Is(err, fs.ErrNotExist) {
		return items, nil
	} else if err != nil {
		return nil, err
	}
	dirs, err := fs.ReadDir(root.FS(), trashDir)
	if err != nil {
		return nil, err
	}
	for _, d := range dirs {
		if !d.IsDir() || !trashIDPattern.MatchString(d.Name()) {
			continue
		}
		rec, err := readTrash(root, d.Name())
		if err != nil {
			t.log.Warn("skipping unreadable trash entry", "id", d.Name(), "error", err)
			continue
		}
		items = append(items, rec.Entry)
	}
	slices.SortFunc(items, func(a, b TrashEntry) int { return b.DeletedAt.Compare(a.DeletedAt) })
	return items, nil
}

// PurgeTrash accepts only a complete entry ID, never a path or a page ID.
func (t *TreeService) PurgeTrash(id string) error {
	_, err := t.PurgeTrashPages(id)
	return err
}

// PurgeTrashPages returns only the deleted IDs that have no live page.
// Callers use them for cleanup after the filesystem operation has succeeded.
func (t *TreeService) PurgeTrashPages(id string) ([]string, error) {
	t.mu.Lock()
	defer t.mu.Unlock()
	root, err := os.OpenRoot(t.storageDir)
	if err != nil {
		return nil, err
	}
	defer func() { _ = root.Close() }()
	rec, err := readTrash(root, id)
	if err != nil {
		return nil, err
	}
	nodes, err := rec.validateTree()
	if err != nil {
		return nil, err
	}
	var ids []string
	for _, node := range nodes {
		if t.getNodeByIDLocked(node.ID) == nil {
			ids = append(ids, node.ID)
		}
	}
	if err := root.RemoveAll(rec.dir()); err != nil {
		return nil, err
	}
	return ids, nil
}

type trashMove struct{ from, to string }

// Keep the original bytes, including unindexed files, .order, metadata and
// revision timestamps. A failed rename or order write rolls back every move.
func runTrashMoves(root *os.Root, moves []trashMove, commit func() error) (err error) {
	moved := 0
	defer func() {
		if err == nil {
			return
		}
		for i := moved - 1; i >= 0; i-- {
			m := moves[i]
			if rollback := root.Rename(m.to, m.from); rollback != nil {
				err = errors.Join(err, fmt.Errorf("rollback %s: %w", m.from, rollback))
			}
		}
	}()
	for _, m := range moves {
		if err = root.MkdirAll(path.Dir(m.to), 0700); err != nil {
			return err
		}
		if err = requireVacant(root, m.to); err != nil {
			return err
		}
		if err = root.Rename(m.from, m.to); err != nil {
			return err
		}
		moved++
	}
	return commit()
}

// Hash using the archive names even on the way in. This permits a different
// destination while detecting a missing or altered file before any restore.
func hashTrashSource(root *os.Root, source, archive string, h hash.Hash) error {
	return fs.WalkDir(root.FS(), source, func(name string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		writeString(h, archive+strings.TrimPrefix(name, source))
		if d.IsDir() {
			writeString(h, "dir")
			return nil
		}
		if !d.Type().IsRegular() {
			return ErrTrashInvalid
		}
		f, err := root.Open(name)
		if err != nil {
			return err
		}
		sum := sha256.New()
		_, err = io.Copy(sum, f)
		_ = f.Close()
		if err != nil {
			return err
		}
		writeString(h, hex.EncodeToString(sum.Sum(nil)))
		return nil
	})
}
