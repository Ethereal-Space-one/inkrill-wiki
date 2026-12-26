package wiki

import (
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/perber/wiki/internal/core/tree"
	"github.com/perber/wiki/internal/test_utils"
)

func TestTrashExpirationIsOptInAndBasedOnDeletionTime(t *testing.T) {
	w := createWikiTestInstance(t)
	defer test_utils.WrapCloseWithErrorCheck(w.Close, t)
	p := createPageForTest(t, w, "alice", nil, "Contracts", "contracts", pageNodeKind())
	deletePageForTest(t, w, "alice", p.ID, false)
	entry := onlyTrashEntry(t, w)
	file := filepath.Join(w.storageDir, ".leafwiki", "trash", entry.ID, "content")
	w.expireTrash(entry.DeletedAt.AddDate(2, 0, 0), 0)
	w.expireTrash(entry.DeletedAt.Add(24*time.Hour-time.Second), 1)
	if got := onlyTrashEntry(t, w); got.ID != entry.ID {
		t.Fatalf("entry expired prematurely: %+v", got)
	}
	replacement := createPageForTest(t, w, "bob", nil, "New contracts", "contracts", pageNodeKind())
	w.expireTrash(entry.DeletedAt.Add(24*time.Hour), 1)
	if _, err := os.Stat(file); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("payload still present: %v", err)
	}
	if _, err := w.tree.GetPage(replacement.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := w.pagesRoutes.RestoreTrash(t.Context(), "admin", entry.ID, tree.TrashTarget{}); !errors.Is(err, tree.ErrTrashNotFound) {
		t.Fatalf("expired entry: %v", err)
	}
	// Exercise startup, timer cancellation and shutdown without waiting for a tick.
	w.startTrashCleanup(1)
}

func TestTrashRestoreRejectsIncompletePayloadAndUnindexedCollision(t *testing.T) {
	w := createWikiTestInstance(t)
	defer test_utils.WrapCloseWithErrorCheck(w.Close, t)
	p := createPageForTest(t, w, "alice", nil, "Minutes", "minutes", pageNodeKind())
	test_utils.WriteFile(t, filepath.Join(w.storageDir, "assets", p.ID), "proof.txt", "proof")
	deletePageForTest(t, w, "alice", p.ID, false)
	entry := onlyTrashEntry(t, w)
	restore := func() error {
		_, err := w.pagesRoutes.RestoreTrash(t.Context(), "admin", entry.ID, tree.TrashTarget{})
		return err
	}
	disk := test_utils.WriteFile(t, filepath.Join(w.storageDir, "root"), "minutes.md", "unindexed file")
	if err := restore(); !errors.Is(err, tree.ErrPageAlreadyExists) {
		t.Fatalf("disk collision: %v", err)
	}
	if b, err := os.ReadFile(disk); err != nil || string(b) != "unindexed file" {
		t.Fatalf("changed file: %s %v", b, err)
	}
	if err := os.Rename(disk, disk+".saved"); err != nil {
		t.Fatal(err)
	}
	dir := filepath.Join(w.storageDir, ".leafwiki", "trash", entry.ID, "owned", "assets", p.ID)
	test_utils.WriteFile(t, dir, "proof.txt", "wrong")
	if err := restore(); !errors.Is(err, tree.ErrTrashInvalid) {
		t.Fatalf("changed same-size attachment: %v", err)
	}
	if _, err := w.tree.GetPage(p.ID); !errors.Is(err, tree.ErrPageNotFound) {
		t.Fatalf("incomplete entry restored: %v", err)
	}
	if got := onlyTrashEntry(t, w); got.ID != entry.ID {
		t.Fatal("missing retry entry")
	}
	test_utils.WriteFile(t, dir, "proof.txt", "proof")
	if err := restore(); err != nil {
		t.Fatal(err)
	}
}

func TestTrashFailedOrderWriteKeepsLivePageAndRevision(t *testing.T) {
	w := createWikiTestInstance(t)
	defer test_utils.WrapCloseWithErrorCheck(w.Close, t)
	p := createPageForTest(t, w, "alice", nil, "Notes", "notes", pageNodeKind())
	test_utils.WriteFile(t, filepath.Join(w.storageDir, "assets", p.ID), "proof.txt", "proof")
	order := filepath.Join(w.storageDir, "root", ".order.json")
	if err := os.Rename(order, order+".saved"); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(order, 0700); err != nil {
		t.Fatal(err)
	}
	preview, err := w.tree.PreviewDeletion(p.ID)
	if err != nil {
		t.Fatal(err)
	}
	if err = w.tree.TrashNode(tree.TrashActor{ID: "alice"}, p.ID, p.Version(), false, preview); err == nil {
		t.Fatal("failed order write should have blocked deletion")
	}
	if got, err := w.tree.GetPage(p.ID); err != nil || got.Title != p.Title {
		t.Fatalf("page: %+v %v", got, err)
	}
	if b, err := os.ReadFile(filepath.Join(w.storageDir, "assets", p.ID, "proof.txt")); err != nil || string(b) != "proof" {
		t.Fatalf("asset: %s %v", b, err)
	}
	if rev, err := w.revision.GetLatestRevision(p.ID); err != nil || rev == nil {
		t.Fatalf("revision: %+v %v", rev, err)
	}
	if items, err := w.tree.ListTrash(); err != nil || len(items) != 0 {
		t.Fatalf("incomplete entries: %+v %v", items, err)
	}
}
