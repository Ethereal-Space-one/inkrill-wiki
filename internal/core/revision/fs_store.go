package revision

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log/slog"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

type FSStore struct {
	storageDir string
	log        *slog.Logger
}

type revisionIndex map[string]string

const (
	revisionIndexFileName = "_index.json"
	errInvalidPageID      = "invalid page ID: %w"
	errReadRevisionFailed = "read revision %s: %w"
)

func NewFSStore(storageDir string, logger *slog.Logger) *FSStore {
	if logger == nil {
		logger = slog.Default()
	}
	return &FSStore{
		storageDir: storageDir,
		log:        logger.With("component", "FSStore"),
	}
}

func (s *FSStore) SaveContentBlob(pageID string, content []byte) (string, error) {
	if err := validateStorageID(pageID); err != nil {
		return "", fmt.Errorf(errInvalidPageID, err)
	}
	hash := sha256HexBytes(content)
	if err := s.writeFile(s.contentBlobPath(pageID, hash), content, true); err != nil {
		return "", fmt.Errorf("write content blob: %w", err)
	}
	return hash, nil
}

func (s *FSStore) SaveAssetBlobFromPath(srcPath string) (string, int64, error) {
	root, err := os.OpenRoot(filepath.Dir(srcPath))
	if err != nil {
		return "", 0, fmt.Errorf("open live asset directory: %w", err)
	}
	defer func() { _ = root.Close() }()
	src, err := openRegular(root, filepath.Base(srcPath))
	if err != nil {
		return "", 0, fmt.Errorf("open live asset %s: %w", srcPath, err)
	}
	defer func() { _ = src.Close() }()
	return s.saveAssetBlob(src)
}

func (s *FSStore) saveAssetBlob(src io.Reader) (string, int64, error) {
	base, err := openConfinedDir(s.storageDir, s.baseDir(), true)
	if err != nil {
		return "", 0, fmt.Errorf("open revision store: %w", err)
	}
	defer func() { _ = base.Close() }()
	tmpDir, err := openConfinedChildDir(base, "tmp", true)
	if err != nil {
		return "", 0, fmt.Errorf("ensure revision temp directory: %w", err)
	}
	defer func() { _ = tmpDir.Close() }()
	tmp, tmpName, err := createConfinedTemp(tmpDir)
	if err != nil {
		return "", 0, fmt.Errorf("create temp asset blob: %w", err)
	}
	defer func() {
		_ = tmp.Close()
		_ = tmpDir.Remove(tmpName)
	}()

	hasher := sha256.New()
	written, err := io.Copy(io.MultiWriter(tmp, hasher), src)
	if err != nil {
		return "", 0, fmt.Errorf("copy asset to temp blob: %w", err)
	}
	if err := tmp.Close(); err != nil {
		return "", 0, fmt.Errorf("close temp asset blob: %w", err)
	}

	hash := hex.EncodeToString(hasher.Sum(nil))
	dst := assetBlobRelativePath(hash)
	blobs, err := openConfinedDir(s.storageDir, filepath.Join(s.baseDir(), filepath.Dir(dst)), true)
	if err != nil {
		return "", 0, fmt.Errorf("ensure asset blob directory: %w", err)
	}
	defer func() { _ = blobs.Close() }()
	if _, err := statRegular(blobs, hash); err == nil {
		return hash, written, nil
	} else if !os.IsNotExist(err) {
		return "", 0, err
	}
	if err := base.Rename(filepath.Join("tmp", tmpName), dst); err != nil {
		if _, statErr := statRegular(blobs, hash); statErr == nil {
			return hash, written, nil
		}
		return "", 0, fmt.Errorf("move asset blob into place: %w", err)
	}

	return hash, written, nil
}

func (s *FSStore) SaveAssetManifest(items []AssetRef) (string, error) {
	if err := validateAssetRefs(items); err != nil {
		return "", err
	}
	canonical := cloneAndSortAssetRefs(items)

	raw, err := json.Marshal(assetManifest{Items: canonical})
	if err != nil {
		return "", fmt.Errorf("marshal asset manifest: %w", err)
	}

	hash := sha256HexBytes(raw)
	if err := s.writeFile(s.assetManifestPath(hash), raw, true); err != nil {
		return "", fmt.Errorf("write asset manifest: %w", err)
	}

	return hash, nil
}

func (s *FSStore) SaveRevision(rev *Revision) error {
	if err := validateRevision(rev); err != nil {
		return err
	}

	index, err := s.loadRevisionIndex(rev.PageID)
	if err != nil {
		return err
	}
	dst := s.revisionFilePath(rev.PageID, rev.ID, rev.CreatedAt)
	if err := s.writeJSONAtomic(dst, rev); err != nil {
		return fmt.Errorf("write revision: %w", err)
	}
	index[rev.ID] = filepath.Base(dst)
	if err := s.saveRevisionIndex(rev.PageID, index); err != nil {
		return err
	}
	return nil
}

func (s *FSStore) ListRevisions(pageID string) ([]*Revision, error) {
	revisions, _, err := s.ListRevisionsPage(pageID, "", 0)
	if err != nil {
		return nil, err
	}
	return revisions, nil
}

func (s *FSStore) ListRevisionsPage(pageID, cursor string, limit int) ([]*Revision, string, error) {
	if err := validateStorageID(pageID); err != nil {
		return nil, "", fmt.Errorf(errInvalidPageID, err)
	}
	names, err := s.revisionFileNames(pageID)
	if err != nil {
		return nil, "", err
	}
	if len(names) == 0 {
		return []*Revision{}, "", nil
	}

	start := 0
	cursor = strings.TrimSpace(cursor)
	if cursor != "" {
		start = len(names)
		for i, name := range names {
			if name == cursor {
				start = i + 1
				break
			}
		}
		if start >= len(names) {
			return []*Revision{}, "", nil
		}
	}

	end := len(names)
	if limit > 0 && limit < end-start {
		end = start + limit
	}

	revisions := make([]*Revision, 0, end-start)
	for _, name := range names[start:end] {
		rev, err := s.readRevision(pageID, name)
		if err != nil {
			return nil, "", fmt.Errorf(errReadRevisionFailed, name, err)
		}
		revisions = append(revisions, rev)
	}

	nextCursor := ""
	if end < len(names) {
		nextCursor = names[end-1]
	}
	return revisions, nextCursor, nil
}

func (s *FSStore) GetLatestRevision(pageID string) (*Revision, error) {
	if err := validateStorageID(pageID); err != nil {
		return nil, fmt.Errorf(errInvalidPageID, err)
	}
	names, err := s.revisionFileNames(pageID)
	if err != nil {
		return nil, err
	}
	if len(names) == 0 {
		return nil, nil
	}
	rev, err := s.readRevision(pageID, names[0])
	if err != nil {
		return nil, fmt.Errorf("read latest revision %s: %w", names[0], err)
	}
	return rev, nil
}

func (s *FSStore) GetRevision(pageID, revisionID string) (*Revision, error) {
	rev, _, err := s.findRevision(pageID, revisionID)
	return rev, err
}

func (s *FSStore) findRevision(pageID, revisionID string) (*Revision, string, error) {
	if err := validateStorageID(pageID); err != nil {
		return nil, "", fmt.Errorf(errInvalidPageID, err)
	}
	if err := validateStorageID(revisionID); err != nil {
		return nil, "", os.ErrNotExist
	}

	index, err := s.loadRevisionIndex(pageID)
	if err != nil {
		return nil, "", err
	}
	if name := index[revisionID]; name != "" {
		if rev, err := s.readRevision(pageID, name); err == nil {
			return rev, name, nil
		} else if !errors.Is(err, os.ErrNotExist) {
			return nil, "", fmt.Errorf(errReadRevisionFailed, name, err)
		}
	}

	names, err := s.revisionFileNames(pageID)
	if err != nil {
		return nil, "", err
	}
	for _, name := range names {
		if id, ok := revisionFileID(name); ok && id == revisionID {
			rev, err := s.readRevision(pageID, name)
			if err != nil {
				return nil, "", fmt.Errorf(errReadRevisionFailed, name, err)
			}
			index[revisionID] = name
			_ = s.saveRevisionIndex(pageID, index)
			return rev, name, nil
		}
	}
	return nil, "", os.ErrNotExist
}

// UpdateRevision overwrites an existing revision file in-place (used for coalescing).
// The revision ID and filename are unchanged; only the JSON content is replaced.
func (s *FSStore) UpdateRevision(rev *Revision) error {
	if err := validateRevision(rev); err != nil {
		return err
	}
	_, name, err := s.findRevision(rev.PageID, rev.ID)
	if err != nil {
		return err
	}
	return s.writeJSONAtomic(filepath.Join(s.revisionsPageDir(rev.PageID), name), rev)
}

// PruneRevisions removes the oldest revision files beyond keepCount for the given page.
// Files are sorted newest-first, so names[keepCount:] are the oldest ones.
// Content blobs and asset manifests are NOT deleted — they are content-addressed and
// may be shared across multiple revisions.
func (s *FSStore) PruneRevisions(pageID string, keepCount int) error {
	if keepCount <= 0 {
		return nil
	}
	if err := validateStorageID(pageID); err != nil {
		return fmt.Errorf(errInvalidPageID, err)
	}
	names, err := s.revisionFileNames(pageID)
	if err != nil || len(names) <= keepCount {
		return err
	}

	index, err := s.loadRevisionIndex(pageID)
	if err != nil {
		return err
	}

	// Build reverse map: filename → revisionID for index cleanup
	filenameToID := make(map[string]string, len(index))
	for id, filename := range index {
		filenameToID[filename] = id
	}

	toDelete := names[keepCount:]
	dir, err := openConfinedDir(s.storageDir, s.revisionsPageDir(pageID), false)
	if err != nil {
		return err
	}
	defer func() { _ = dir.Close() }()
	indexChanged := false

	for _, name := range toDelete {
		if err := dir.Remove(name); err != nil && !os.IsNotExist(err) {
			return fmt.Errorf("delete revision file %s: %w", name, err)
		}
		if id, ok := filenameToID[name]; ok {
			delete(index, id)
			indexChanged = true
		}
	}

	if indexChanged {
		return s.saveRevisionIndex(pageID, index)
	}
	return nil
}

func (s *FSStore) revisionFileNames(pageID string) ([]string, error) {
	dir, err := openConfinedDir(s.storageDir, s.revisionsPageDir(pageID), false)
	if err != nil {
		if os.IsNotExist(err) {
			return []string{}, nil
		}
		return nil, fmt.Errorf("read revisions dir: %w", err)
	}
	defer func() { _ = dir.Close() }()
	entries, err := fs.ReadDir(dir.FS(), ".")
	if err != nil {
		return nil, err
	}

	names := make([]string, 0, len(entries))
	for _, entry := range entries {
		if _, ok := revisionFileID(entry.Name()); !ok || !entry.Type().IsRegular() {
			continue
		}
		names = append(names, entry.Name())
	}
	sort.Sort(sort.Reverse(sort.StringSlice(names)))
	return names, nil
}

func (s *FSStore) readRevision(pageID, name string) (*Revision, error) {
	id, ok := revisionFileID(name)
	if !ok {
		return nil, fmt.Errorf("invalid revision filename")
	}
	var rev Revision
	if err := s.readJSON(filepath.Join(s.revisionsPageDir(pageID), name), &rev); err != nil {
		return nil, err
	}
	if rev.PageID != pageID || rev.ID != id {
		return nil, fmt.Errorf("revision metadata does not match its storage location")
	}
	if err := validateRevision(&rev); err != nil {
		return nil, err
	}
	return &rev, nil
}

func (s *FSStore) ReadContentBlob(pageID, hash string) ([]byte, error) {
	file, err := s.OpenContentBlob(pageID, hash)
	if err != nil {
		return nil, err
	}
	defer func() { _ = file.Close() }()
	return io.ReadAll(file)
}

// OpenContentBlob returns a streaming reader for the content blob.
// The caller is responsible for closing the returned ReadCloser.
// Use this instead of ReadContentBlob when you don't need the full content in memory.
func (s *FSStore) OpenContentBlob(pageID, hash string) (io.ReadCloser, error) {
	if err := validateStorageID(pageID); err != nil {
		return nil, fmt.Errorf(errInvalidPageID, err)
	}
	if hash == "" {
		return io.NopCloser(strings.NewReader("")), nil
	}
	if !isCanonicalSHA256(hash) {
		return nil, errInvalidSHA256
	}
	scopedPath := s.contentBlobPath(pageID, hash)
	if f, err := s.openFile(scopedPath); err == nil {
		return f, nil
	} else if !os.IsNotExist(err) {
		return nil, fmt.Errorf("open content blob: %w", err)
	}
	s.log.Debug("content blob not found at scoped path, falling back to legacy", "pageID", pageID, "hash", hash, "path", scopedPath)
	f, err := s.openFile(s.contentBlobPathLegacy(hash))
	if err != nil {
		return nil, fmt.Errorf("open content blob: %w", err)
	}
	return f, nil
}

// DeleteContentBlobIfUnreferenced deletes the content blob for the given hash if no
// revision of pageID still references it. Errors are non-fatal — callers should log them.
func (s *FSStore) DeleteContentBlobIfUnreferenced(pageID, hash string) error {
	if err := validateStorageID(pageID); err != nil {
		return fmt.Errorf(errInvalidPageID, err)
	}
	if !isCanonicalSHA256(hash) {
		return errInvalidSHA256
	}
	names, err := s.revisionFileNames(pageID)
	if err != nil {
		return err
	}
	for _, name := range names {
		rev, err := s.readRevision(pageID, name)
		if err != nil {
			return err
		}
		if rev.ContentHash == hash {
			return nil
		}
	}
	p := s.contentBlobPath(pageID, hash)
	dir, err := openConfinedDir(s.storageDir, filepath.Dir(p), false)
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil {
		return err
	}
	defer func() { _ = dir.Close() }()
	if err := dir.Remove(filepath.Base(p)); err == nil {
		s.log.Debug("deleted orphaned content blob", "pageID", pageID, "hash", hash, "path", p)
		return nil
	} else if !os.IsNotExist(err) {
		return fmt.Errorf("delete orphaned content blob: %w", err)
	}
	return nil
}

func (s *FSStore) LoadAssetManifest(hash string) ([]AssetRef, error) {
	if hash == "" {
		return []AssetRef{}, nil
	}
	if !isCanonicalSHA256(hash) {
		return nil, errInvalidSHA256
	}

	var manifest assetManifest
	if err := s.readJSON(s.assetManifestPath(hash), &manifest); err != nil {
		return nil, fmt.Errorf("read asset manifest: %w", err)
	}
	if err := validateAssetRefs(manifest.Items); err != nil {
		return nil, err
	}
	return cloneAndSortAssetRefs(manifest.Items), nil
}

func (s *FSStore) ReadAssetBlob(hash string) ([]byte, error) {
	file, err := s.OpenAssetBlob(hash)
	if err != nil {
		return nil, err
	}
	defer func() { _ = file.Close() }()
	return io.ReadAll(file)
}

// OpenAssetBlob returns an open file handle for the given asset blob.
// The caller is responsible for closing the returned file.
func (s *FSStore) OpenAssetBlob(hash string) (*os.File, error) {
	if !isCanonicalSHA256(hash) {
		return nil, errInvalidSHA256
	}
	f, err := s.openFile(s.AssetBlobPath(hash))
	if err != nil {
		return nil, fmt.Errorf("open asset blob: %w", err)
	}
	return f, nil
}

// CopyAssetBlobToPath streams the asset blob identified by hash to dstPath,
// verifying hash and size during the copy. The write is atomic (temp + rename).
func (s *FSStore) CopyAssetBlobToPath(hash string, expectedSize int64, dstPath string) error {
	if !isCanonicalSHA256(hash) {
		return errInvalidSHA256
	}
	root, err := os.OpenRoot(filepath.Dir(dstPath))
	if err != nil {
		return err
	}
	defer func() { _ = root.Close() }()
	return s.copyAssetBlob(hash, expectedSize, root, filepath.Base(dstPath))
}

func (s *FSStore) copyAssetBlob(hash string, expectedSize int64, dst *os.Root, name string) error {
	src, err := s.OpenAssetBlob(hash)
	if err != nil {
		return err
	}
	defer func() { _ = src.Close() }()

	return writeConfinedFile(dst, name, func(file io.Writer) error {
		hasher := sha256.New()
		written, err := io.Copy(io.MultiWriter(file, hasher), src)
		if err != nil {
			return fmt.Errorf("stream asset blob: %w", err)
		}
		if computedHash := hex.EncodeToString(hasher.Sum(nil)); computedHash != hash {
			return fmt.Errorf("asset blob hash mismatch: computed %s, want %s", computedHash, hash)
		}
		if written != expectedSize {
			return fmt.Errorf("asset blob size mismatch: got %d, want %d", written, expectedSize)
		}
		return nil
	})
}

func (s *FSStore) DeletePageRevisions(pageID string) error {
	if err := validateStorageID(pageID); err != nil {
		return nil
	}

	dir, err := openConfinedDir(s.storageDir, s.revisionsDir(), false)
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil {
		return err
	}
	defer func() { _ = dir.Close() }()
	if err := dir.RemoveAll(pageID); err != nil {
		return fmt.Errorf("delete page revisions: %w", err)
	}
	return nil
}

func (s *FSStore) baseDir() string {
	return filepath.Join(s.storageDir, ".leafwiki")
}

func (s *FSStore) revisionsDir() string {
	return filepath.Join(s.baseDir(), "revisions")
}

func (s *FSStore) revisionsPageDir(pageID string) string {
	return filepath.Join(s.revisionsDir(), pageID)
}

func (s *FSStore) revisionFilePath(pageID, revisionID string, createdAt time.Time) string {
	filename := fmt.Sprintf("%s_%s.json", revisionFileTimestamp(createdAt), revisionID)
	return filepath.Join(s.revisionsPageDir(pageID), filename)
}

func (s *FSStore) contentBlobPath(pageID, hash string) string {
	return filepath.Join(s.baseDir(), "blobs", "content", pageID, "sha256", shardHash(hash), hash)
}

func (s *FSStore) contentBlobPathLegacy(hash string) string {
	return filepath.Join(s.baseDir(), "blobs", "content", "sha256", shardHash(hash), hash)
}

func (s *FSStore) AssetBlobPath(hash string) string {
	if !isCanonicalSHA256(hash) {
		return ""
	}
	return filepath.Join(s.baseDir(), assetBlobRelativePath(hash))
}

func assetBlobRelativePath(hash string) string {
	return filepath.Join("blobs", "assets", "sha256", shardHash(hash), hash)
}

func (s *FSStore) AssetManifestExists(hash string) bool {
	if !isCanonicalSHA256(hash) {
		return false
	}
	f, err := s.openFile(s.assetManifestPath(hash))
	if err != nil {
		return false
	}
	_ = f.Close()
	return true
}

func (s *FSStore) assetManifestPath(hash string) string {
	return filepath.Join(s.baseDir(), "manifests", "assets", "sha256", shardHash(hash), hash+".json")
}

func shardHash(hash string) string {
	if len(hash) < 2 {
		return "00"
	}
	return hash[:2]
}

func revisionFileTimestamp(ts time.Time) string {
	return ts.UTC().Format(revisionTimeLayout)
}

func (s *FSStore) writeJSONAtomic(dst string, value any) error {
	raw, err := json.MarshalIndent(value, "", "  ")
	if err != nil {
		return err
	}
	raw = append(raw, byte('\n'))
	return s.writeFile(dst, raw, false)
}

func (s *FSStore) readJSON(path string, out any) error {
	f, err := s.openFile(path)
	if err != nil {
		return err
	}
	defer func() { _ = f.Close() }()
	raw, err := io.ReadAll(f)
	if err != nil {
		return err
	}
	if err := json.Unmarshal(raw, out); err != nil {
		return err
	}
	return nil
}

func sha256HexBytes(data []byte) string {
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}

func cloneAndSortAssetRefs(items []AssetRef) []AssetRef {
	cloned := make([]AssetRef, len(items))
	copy(cloned, items)

	sort.SliceStable(cloned, func(i, j int) bool {
		if cloned[i].Name == cloned[j].Name {
			return cloned[i].SHA256 < cloned[j].SHA256
		}
		return cloned[i].Name < cloned[j].Name
	})

	return cloned
}

func (s *FSStore) revisionIndexPath(pageID string) string {
	return filepath.Join(s.revisionsPageDir(pageID), revisionIndexFileName)
}

func (s *FSStore) loadRevisionIndex(pageID string) (revisionIndex, error) {
	path := s.revisionIndexPath(pageID)
	var index revisionIndex
	if err := s.readJSON(path, &index); err != nil {
		if os.IsNotExist(err) {
			return revisionIndex{}, nil
		}
		return nil, fmt.Errorf("read revision index: %w", err)
	}
	if index == nil {
		return revisionIndex{}, nil
	}
	for id, name := range index {
		// The index is derived. An invalid entry can be recovered by scanning
		// the canonical records without using the untrusted filename.
		if actual, ok := revisionFileID(name); !ok || actual != id {
			delete(index, id)
		}
	}
	return index, nil
}

func (s *FSStore) saveRevisionIndex(pageID string, index revisionIndex) error {
	if index == nil {
		index = revisionIndex{}
	}
	path := s.revisionIndexPath(pageID)
	if err := s.writeJSONAtomic(path, index); err != nil {
		return fmt.Errorf("write revision index: %w", err)
	}
	return nil
}
