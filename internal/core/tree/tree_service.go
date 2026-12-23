package tree

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"sync"

	"github.com/perber/wiki/internal/core/ignore"
	"github.com/perber/wiki/internal/core/treemigration"
)

// TreeService is our main component for handling tree operations
// We use this service to create pages, delete pages, update pages, etc.
type TreeService struct {
	storageDir   string
	unreadable   int // skipped Markdown files in the currently loaded tree
	tree         *PageNode
	store        *NodeStore
	log          *slog.Logger
	nodesByID    map[string]*PageNode
	nodesByTitle map[string][]*PageNode
	childSlugs   map[string]map[string]*PageNode
	slugs        *SlugService

	mu        sync.RWMutex
	contentMu sync.Mutex
}

const (
	legacyTreeFilename         = "tree.json"
	errNilTreeReconstructed    = "internal error: tree reconstruction returned nil tree"
	errPersistChildOrderFailed = "could not persist child order: %w"
	errGetPageContentFailed    = "could not get page content: %w"
	errRollbackMovedNodeFailed = "rollback moved node: %w"
)

// NewTreeService returns a tree over storageDir that enforces the slug rules
// of slugs on every write; the node store uses the same instance. slugs is
// required: pass NewSlugService(nil) to reserve only the structural names.
func NewTreeService(storageDir string, slugs *SlugService) *TreeService {
	if slugs == nil {
		panic("tree: NewTreeService needs a SlugService; pass tree.NewSlugService(nil) for structural names only")
	}
	store := NewNodeStore(storageDir, slugs)

	return &TreeService{
		storageDir:   storageDir,
		tree:         nil,
		store:        store,
		log:          slog.Default().With("component", "TreeService"),
		nodesByID:    make(map[string]*PageNode),
		nodesByTitle: make(map[string][]*PageNode),
		childSlugs:   make(map[string]map[string]*PageNode),
		slugs:        slugs,
	}
}

// SetIgnoreCache sets the ignore cache for multi-level ignore resolution.
func (t *TreeService) SetIgnoreCache(ignoreCache *ignore.Cache) {
	t.store.SetIgnoreCache(ignoreCache)
}

// LoadTree reconstructs the in-memory tree from the filesystem.
// Legacy tree.json data is only used as a migration source for older schema versions.
func (t *TreeService) LoadTree() error {
	t.mu.Lock()
	defer t.mu.Unlock()

	t.log.Info("Checking schema version...")
	schema, err := loadSchema(t.storageDir)
	if err != nil {
		t.log.Error("Error loading schema", "error", err)
		return err
	}

	if schema.Version == CurrentSchemaVersion {
		var unreadable int
		reconstructed, err := t.store.reconstructTreeFromFS(context.Background(), &unreadable)
		if err != nil {
			return err
		}
		if reconstructed == nil {
			return errors.New(errNilTreeReconstructed)
		}
		t.unreadable = unreadable
		t.tree = reconstructed
		t.rebuildIndexesLocked()
		return nil
	}

	legacyTreePath := filepath.Join(t.storageDir, legacyTreeFilename)
	if info, statErr := os.Stat(legacyTreePath); statErr == nil && !info.IsDir() {
		legacyTree, legacyErr := t.store.LoadTree(legacyTreeFilename)
		if legacyErr != nil {
			t.log.Warn("Could not load legacy tree, falling back to filesystem reconstruction", "path", legacyTreePath, "error", legacyErr)
			t.tree, err = t.store.ReconstructTreeFromFS()
			if err != nil {
				return err
			}
		} else {
			t.tree = legacyTree
		}
	} else {
		t.tree, err = t.store.ReconstructTreeFromFS()
		if err != nil {
			return err
		}
	}

	if t.tree == nil {
		return errors.New(errNilTreeReconstructed)
	}

	t.log.Info("Migrating schema", "fromVersion", schema.Version, "toVersion", CurrentSchemaVersion)
	if err := treemigration.Run(schema.Version, t.migrationDependencies()); err != nil {
		t.log.Error("Error migrating schema", "error", err)
		return err
	}

	var unreadable int
	reconstructed, err := t.store.reconstructTreeFromFS(context.Background(), &unreadable)
	if err != nil {
		return err
	}
	if reconstructed == nil {
		return errors.New(errNilTreeReconstructed)
	}

	t.unreadable = unreadable
	t.tree = reconstructed
	t.rebuildIndexesLocked()

	if err := os.Remove(legacyTreePath); err != nil && !errors.Is(err, os.ErrNotExist) {
		t.log.Warn("Could not remove migrated legacy tree snapshot", "path", legacyTreePath, "error", err)
	}

	return nil
}

func (t *TreeService) withLockedTree(fn func() error) error {
	t.mu.Lock()
	defer t.mu.Unlock()

	return fn()
}

func (t *TreeService) withRLockedTree(fn func() error) error {
	t.mu.RLock()
	defer t.mu.RUnlock()

	return fn()
}

// TreeHash returns the current hash of the tree
func (t *TreeService) TreeHash() string {
	var hash string
	_ = t.withRLockedTree(func() error {
		hash = t.tree.Hash()
		return nil
	})
	return hash
}

// ReconstructTreeFromFS reconstructs the tree from the filesystem.
// The slow FS scan runs without holding the write lock so readers can
// continue serving the current tree concurrently. The lock is acquired
// only for the fast in-memory swap and index rebuild.
func (t *TreeService) ReconstructTreeFromFS() error {
	return t.ReconstructTreeFromFSContext(context.Background())
}

func (t *TreeService) ReconstructTreeFromFSContext(ctx context.Context) error {
	if err := ctx.Err(); err != nil {
		return err
	}

	var unreadable int
	newTree, err := t.store.reconstructTreeFromFS(ctx, &unreadable)
	if err != nil {
		t.log.Error("Error reconstructing tree from filesystem", "error", err)
		return err
	}
	if newTree == nil {
		return fmt.Errorf("internal error: ReconstructTreeFromFS returned nil tree")
	}

	if err := ctx.Err(); err != nil {
		return err
	}

	t.mu.Lock()
	defer t.mu.Unlock()
	oldTree := t.tree
	t.tree = newTree
	t.rebuildIndexesLocked()
	if err := saveSchema(t.storageDir, CurrentSchemaVersion); err != nil {
		t.log.Error("Error saving schema after reconstruction", "error", err)
		t.tree = oldTree
		t.rebuildIndexesLocked()
		return err
	}
	t.unreadable = unreadable
	return nil
}

// UnreadablePages returns the number of documents skipped on the most
// recent successful filesystem scan. No document names or paths are exposed.
func (t *TreeService) UnreadablePages() int {
	t.mu.RLock()
	defer t.mu.RUnlock()
	return t.unreadable
}

// ContentLock coordinates whole document operations (including assets,
// revisions and snapshots) across services. Acquire it before the tree
// mutex and only at the outermost write boundary. Reads remain concurrent.
func (t *TreeService) ContentLock() sync.Locker { return &t.contentMu }
