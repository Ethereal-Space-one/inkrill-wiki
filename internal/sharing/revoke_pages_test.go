package sharing

import (
	"bytes"
	"database/sql"
	"errors"
	"os"
	"path/filepath"
	"sync"
	"testing"

	"github.com/perber/wiki/internal/core/tree"
	"github.com/perber/wiki/internal/test_utils"
)

func TestRevokePages_OnlyDirectBindingsAndNoReactivation(t *testing.T) {
	svc := newTestService(t)
	_, single := mustCreate(t, svc, CreateShareLinkInput{PageID: "page-1", CreatedBy: "alice"})
	_, subtree := mustCreate(t, svc, CreateShareLinkInput{PageID: "page-1", CreatedBy: "bob", IncludeDescendants: true})
	_, kept := mustCreate(t, svc, CreateShareLinkInput{PageID: "page-2", CreatedBy: "alice", IncludeDescendants: true})
	// The page is absent while the trash entry is being restored.
	delete(svc.pages.(fakePages), "page-1")
	for range 2 {
		if err := svc.RevokePages(t.Context(), []string{"page-1", "missing", "page-1"}); err != nil {
			t.Fatal(err)
		}
	}
	svc.pages.(fakePages)["page-1"] = true
	for _, token := range []string{single, subtree} {
		if _, err := svc.Resolve(t.Context(), token); !errors.Is(err, ErrShareLinkNotFound) {
			t.Fatalf("previous token resolved after restoring its target: %v", err)
		}
	}
	if grant, err := svc.Resolve(t.Context(), kept); err != nil || grant.PageID != "page-2" {
		t.Fatalf("unrelated grant changed: %v, %v", grant, err)
	}
	if err := svc.PauseForSwap(); err != nil {
		t.Fatal(err)
	}
	if err := svc.RevokePages(t.Context(), []string{"page-2"}); errorCode(err) != ErrCodeShareLinkStoreUnavailable {
		t.Fatalf("expected suspended store error, got %v", err)
	}
}

func TestRevokePages_RollbackAllPages(t *testing.T) {
	svc := newTestService(t)
	for _, id := range []string{"page-1", "page-2"} {
		mustCreate(t, svc, CreateShareLinkInput{PageID: id, CreatedBy: "alice"})
	}
	if err := svc.store.withDB(func(db *sql.DB) error {
		_, err := db.Exec(`CREATE TRIGGER stop_delete BEFORE DELETE ON share_links
			WHEN old.page_id = 'page-2' BEGIN SELECT RAISE(ABORT, 'test failure'); END`)
		return err
	}); err != nil {
		t.Fatal(err)
	}
	if err := svc.RevokePages(t.Context(), []string{"page-1", "page-2"}); err == nil {
		t.Fatal("expected second page deletion to fail")
	}
	if got := storedLinkIDs(t, svc.store); len(got) != 2 {
		t.Fatalf("other page deletion was not rolled back: %v", got)
	}
}

func TestRevokeStoredPages_SharingDisabled(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "legacy share #20%")
	if err := os.Mkdir(dir, 0700); err != nil {
		t.Fatal(err)
	}
	store, err := NewShareLinkStore(dir, nil)
	if err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{"page-1", "page-2", "page-10"} {
		if err := store.Insert(t.Context(), testLink(id, id, id)); err != nil {
			t.Fatal(err)
		}
	}
	test_utils.WrapCloseWithErrorCheck(store.Close, t)
	if err := RevokeStoredPages(t.Context(), dir, []string{"page-1", "page-2"}); err != nil {
		t.Fatal(err)
	}
	reopened, err := NewShareLinkStore(dir, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer test_utils.WrapCloseWithErrorCheck(reopened.Close, t)
	if got := storedLinkIDs(t, reopened); len(got) != 1 || got[0] != "page-10" {
		t.Fatalf("stored links after re-enabling sharing: %v", got)
	}
}

func TestRevokeStoredPages_DoesNotCreateOrRepairDatabase(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "share_links.db")
	ids := []string{"page-1"}
	if err := RevokeStoredPages(t.Context(), dir, ids); err != nil {
		t.Fatal(err)
	}
	if files, err := os.ReadDir(dir); err != nil || len(files) != 0 {
		t.Fatalf("created files in unused storage: %v, %v", files, err)
	}
	for _, raw := range [][]byte{nil, []byte("damaged database")} {
		if err := os.WriteFile(path, raw, 0600); err != nil {
			t.Fatal(err)
		}
		if err := RevokeStoredPages(t.Context(), dir, ids); err == nil {
			t.Fatal("ignored damaged database")
		}
		if got, err := os.ReadFile(path); err != nil || !bytes.Equal(got, raw) {
			t.Fatalf("database was modified: %v, %v", got, err)
		}
		if files, err := os.ReadDir(dir); err != nil || len(files) != 1 {
			t.Fatalf("created sidecar or quarantine file: %v, %v", files, err)
		}
	}
}

type lockedPageLookup struct {
	mu sync.Mutex
}

func (p *lockedPageLookup) ContentLock() sync.Locker { return &p.mu }

func (p *lockedPageLookup) FindPageByID(id string) (*tree.PageNode, error) {
	if p.mu.TryLock() {
		p.mu.Unlock()
		return nil, errors.New("page checked outside the tree content lock")
	}
	return &tree.PageNode{ID: id}, nil
}

func TestCreateShareLink_SerializesWithTrashRestore(t *testing.T) {
	pages := &lockedPageLookup{}
	svc := NewShareLinkService(newTestStore(t), pages, nil)
	mustCreate(t, svc, CreateShareLinkInput{PageID: "page-1", CreatedBy: "alice"})
	if !pages.mu.TryLock() {
		t.Fatal("share creation did not release the tree content lock")
	}
	pages.mu.Unlock()
}
