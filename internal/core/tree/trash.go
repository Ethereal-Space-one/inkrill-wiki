package tree

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io/fs"
	"os"
	"slices"
	"strings"
)

// validateTree reconstructs parent pointers without trusting paths from JSON.
// Every move is derived from a validated page ID or the selected live parent.
func (r *trashRecord) validateTree() ([]*PageNode, error) {
	seen := make(map[string]bool)
	var nodes []*PageNode
	var visit func(*PageNode) error
	visit = func(n *PageNode) error {
		if n == nil || !safeTrashPart(n.ID) || n.ID == "root" || seen[n.ID] || !safeTrashPart(n.Slug) ||
			(n.Kind != NodeKindSection && (n.Kind != NodeKindPage || len(n.Children) > 0)) {
			return ErrTrashInvalid
		}
		seen[n.ID] = true
		nodes = append(nodes, n)
		slugs := make(map[string]bool)
		for _, child := range n.Children {
			if child == nil || slugs[strings.ToLower(child.Slug)] {
				return ErrTrashInvalid
			}
			slugs[strings.ToLower(child.Slug)] = true
			if child.Parent == nil {
				child.Parent = n
			}
			if err := visit(child); err != nil {
				return err
			}
		}
		return nil
	}
	if err := visit(r.Node); err != nil || len(nodes) != r.Entry.Pages {
		return nil, ErrTrashInvalid
	}
	return nodes, nil
}

func ownedDirs(id string) []string {
	dirs := []string{"assets/" + id, ".leafwiki/revisions/" + id}
	if !strings.EqualFold(id, "sha256") {
		dirs = append(dirs, ".leafwiki/blobs/content/"+id)
	}
	return dirs
}

func (r *trashRecord) planMoves(root *os.Root, nodes []*PageNode, restore bool) ([]trashMove, error) {
	dest := GeneratePathFromPageNode(r.Node)
	if restore {
		parent, err := trashStat(root, GeneratePathFromPageNode(r.Node.Parent))
		if errors.Is(err, fs.ErrNotExist) || (err == nil && !parent.IsDir()) {
			return nil, ErrParentNotFound
		}
		if err != nil {
			return nil, err
		}
		for _, p := range []string{dest, dest + ".md"} {
			if err := requireVacant(root, p); err != nil {
				return nil, err
			}
		}
	}
	if r.Node.Kind == NodeKindPage {
		dest += ".md"
	}
	moves := []trashMove{{dest, r.dir() + "/content"}}
	for _, node := range nodes {
		for _, dir := range ownedDirs(node.ID) {
			if restore {
				if err := requireVacant(root, dir); err != nil {
					return nil, err
				}
				if !r.Owned[dir] {
					continue
				}
			} else {
				info, err := trashStat(root, dir)
				if errors.Is(err, fs.ErrNotExist) {
					continue
				}
				if err != nil {
					return nil, err
				}
				if !info.IsDir() {
					return nil, ErrTrashInvalid
				}
				r.Owned[dir] = true
			}
			moves = append(moves, trashMove{dir, r.dir() + "/owned/" + dir})
		}
	}
	if restore && len(moves) != len(r.Owned)+1 {
		return nil, ErrTrashInvalid
	}
	digest := sha256.New()
	// The chosen slug can change. Bind the original metadata and IDs to the payload.
	original := *r.Node
	original.Slug = r.Entry.Slug
	writeString(digest, original.Hash())
	writeString(digest, r.Entry.ParentID)
	for i, m := range moves {
		if restore {
			moves[i] = trashMove{m.to, m.from}
		}
		info, err := trashStat(root, moves[i].from)
		if err != nil {
			return nil, err
		}
		if info.IsDir() != (i > 0 || r.Node.Kind == NodeKindSection) {
			return nil, ErrTrashInvalid
		}
		if err := hashTrashSource(root, moves[i].from, m.to, digest); err != nil {
			return nil, err
		}
	}
	sum := hex.EncodeToString(digest.Sum(nil))
	if restore && sum != r.Digest {
		return nil, ErrTrashInvalid
	}
	r.Digest = sum
	return moves, nil
}

// Save the new order atomically before publishing any change to live readers.
func (t *TreeService) publishChildren(parent *PageNode, children []*PageNode) error {
	proposed := *parent
	proposed.Children = children
	if err := t.store.SaveChildOrder(&proposed); err != nil {
		return err
	}
	parent.Children = children
	for i, c := range children {
		c.Position = i
	}
	t.rebuildIndexesLocked()
	return nil
}

// TrashNode is called under ContentLock with a freshly verified preview.
func (t *TreeService) TrashNode(actor TrashActor, id, version string, recursive bool, preview DeletePreview) error {
	t.mu.Lock()
	defer t.mu.Unlock()
	n := t.getNodeByIDLocked(id)
	if n == nil || n.Parent == nil {
		return ErrPageNotFound
	}
	if err := checkNodeVersion(n, version); err != nil {
		return err
	}
	if n.HasChildren() && !recursive {
		return ErrPageHasChildren
	}
	parent := n.Parent
	idx := slices.Index(parent.Children, n)
	if idx < 0 {
		return ErrParentNotFound
	}
	rec := newTrashRecord(n, actor, preview)
	nodes, err := rec.validateTree()
	if err != nil {
		return err
	}
	root, err := os.OpenRoot(t.storageDir)
	if err != nil {
		return err
	}
	defer func() { _ = root.Close() }()
	moves, err := rec.planMoves(root, nodes, false)
	if err != nil {
		return err
	}
	if err := requireVacant(root, rec.dir()); err != nil {
		return err
	}
	if err := root.MkdirAll(trashDir, 0700); err != nil {
		return err
	}
	if err := root.Mkdir(rec.dir(), 0700); err != nil {
		return err
	}
	data, err := json.Marshal(rec)
	if err != nil {
		return err
	}
	pending := rec.dir() + "/pending.json"
	if err := root.WriteFile(pending, data, 0600); err != nil {
		return err
	}
	moves = append(moves, trashMove{pending, rec.dir() + "/entry.json"})
	children := slices.Delete(slices.Clone(parent.Children), idx, idx+1)
	err = runTrashMoves(root, moves, func() error { return t.publishChildren(parent, children) })
	if err != nil {
		// Never discard a payload if a filesystem failure also blocked rollback.
		for _, m := range moves {
			if _, statErr := root.Lstat(m.to); !errors.Is(statErr, fs.ErrNotExist) {
				return err
			}
		}
		_ = root.RemoveAll(rec.dir())
	}
	return err
}

type TrashTarget struct {
	ParentID string
	Slug     string
}

// RestoreTrash checks every live ID and destination before revoking old
// direct shares. Readers cannot see the revived IDs until revocation succeeds.
func (t *TreeService) RestoreTrash(id string, target TrashTarget, revoke func([]string) error) ([]string, error) {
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
	ids := make([]string, 0, len(nodes))
	for _, n := range nodes {
		if t.getNodeByIDLocked(n.ID) != nil {
			return nil, ErrPageAlreadyExists
		}
		ids = append(ids, n.ID)
	}
	if target.ParentID == "" {
		target.ParentID = rec.Entry.ParentID
	}
	parent := t.getNodeByIDLocked(target.ParentID)
	if parent == nil {
		return nil, ErrParentNotFound
	}
	if parent != t.tree && parent.Kind != NodeKindSection {
		return nil, ErrInvalidOperation
	}
	n := rec.Node
	n.Parent = parent
	if target.Slug != "" {
		n.Slug = target.Slug
	}
	if t.slugs.ValidateChildSlug(parent, n.Slug) != nil {
		return nil, ErrInvalidOperation
	}
	if parent.ChildAlreadyExists(n.Slug) {
		return nil, ErrPageAlreadyExists
	}
	for _, node := range nodes {
		rel := strings.TrimPrefix(node.CalculatePath(), "/")
		if t.store.isPathIgnored(rel, node.Kind == NodeKindSection) || (node.Kind == NodeKindPage && t.store.isPathIgnored(rel+".md", false)) {
			return nil, ErrInvalidOperation
		}
	}
	moves, err := rec.planMoves(root, nodes, true)
	if err != nil {
		return nil, err
	}
	idx := len(parent.Children)
	if parent.ID == rec.Entry.ParentID && n.Position >= 0 {
		idx = min(idx, n.Position)
	}
	children := slices.Insert(slices.Clone(parent.Children), idx, n)
	// Hide the record from expiry while a restore is incomplete.
	moves = slices.Insert(moves, 0, trashMove{rec.dir() + "/entry.json", rec.dir() + "/restoring.json"})
	err = runTrashMoves(root, moves, func() error {
		for _, node := range nodes {
			if _, err := t.store.ReadPageRaw(node); err != nil {
				return err
			}
		}
		if err := revoke(ids); err != nil {
			return err
		}
		return t.publishChildren(parent, children)
	})
	if err != nil {
		return nil, err
	}
	if err := root.RemoveAll(rec.dir()); err != nil {
		t.log.Warn("trash metadata cleanup failed", "entry", id, "error", err)
	}
	return ids, nil
}
