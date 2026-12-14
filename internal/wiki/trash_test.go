package wiki

import (
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"testing"
	"time"

	sharederrors "github.com/perber/wiki/internal/core/shared/errors"
	"github.com/perber/wiki/internal/core/tree"
	"github.com/perber/wiki/internal/sharing"
	"github.com/perber/wiki/internal/test_utils"
)

func onlyTrashEntry(t *testing.T, w *Wiki) tree.TrashEntry {
	t.Helper()
	entries, err := w.tree.ListTrash()
	if err != nil || len(entries) != 1 {
		t.Fatalf("expected one trash entry, got %+v, %v", entries, err)
	}
	return entries[0]
}

func assertTrashSearch(t *testing.T, w *Wiki, word, id, path string) {
	t.Helper()
	found, err := w.searchIndex.Search(t.Context(), word, nil, 0, 10)
	if err != nil {
		t.Fatal(err)
	}
	if id == "" {
		if len(found.Items) != 0 {
			t.Fatalf("deleted page still searchable: %+v", found.Items)
		}
		return
	}
	if len(found.Items) != 1 || found.Items[0].PageID != id || found.Items[0].Path != path {
		t.Fatalf("search %q: got %+v, want %s at %s", word, found.Items, id, path)
	}
}

func TestTrashSubtreeSurvivesSnapshotMigration(t *testing.T) {
	src := createWikiTestInstance(t)
	defer test_utils.WrapCloseWithErrorCheck(src.Close, t)
	section := tree.NodeKindSection
	parent := createPageForTest(t, src, "alice", nil, "Handbook", "handbook", &section)
	nested := createPageForTest(t, src, "alice", &parent.ID, "Benefits", "benefits", &section)
	child := createPageForTest(t, src, "alice", &nested.ID, "Leave", "leave", pageNodeKind())
	save := func(body, attachment string) string {
		t.Helper()
		test_utils.WriteFile(t, filepath.Join(src.storageDir, "assets", child.ID), "policy.txt", attachment)
		if _, _, err := src.revision.RecordAssetChange(child.ID, "alice", ""); err != nil {
			t.Fatal(err)
		}
		updatePageForTest(t, src, "alice", child.ID, child.Title, child.Slug, &body, pageNodeKind())
		r, err := src.revision.GetLatestRevision(child.ID)
		if err != nil {
			t.Fatal(err)
		}
		return r.ID
	}
	oldID := save("original policy", "old attachment")
	currentID := save("currentleavepolicy", "new attachment")
	assertTrashSearch(t, src, "currentleavepolicy", child.ID, "handbook/benefits/leave")
	history, err := src.revision.ListRevisions(child.ID)
	if err != nil {
		t.Fatal(err)
	}
	deletePageForTest(t, src, "alice", parent.ID, true)
	entry := onlyTrashEntry(t, src)
	if entry.PageID != parent.ID || entry.Path != "handbook" || entry.Pages != 3 || entry.Assets != 1 || entry.DeletedBy != "alice" || entry.DeletedAt.IsZero() {
		t.Fatalf("invalid subtree metadata: %+v", entry)
	}
	for _, id := range []string{parent.ID, nested.ID, child.ID} {
		if _, err := src.tree.GetPage(id); !errors.Is(err, tree.ErrPageNotFound) {
			t.Fatalf("deleted page %s: %v", id, err)
		}
		if revs, err := src.revision.ListRevisions(id); err != nil || len(revs) != 0 {
			t.Fatalf("deleted page %s still has live revisions: %+v %v", id, revs, err)
		}
	}
	if _, err := os.Stat(filepath.Join(src.storageDir, "assets", child.ID)); !os.IsNotExist(err) {
		t.Fatalf("deleted attachment directory: %v", err)
	}
	assertTrashSearch(t, src, "currentleavepolicy", "", "")

	dst := migrateToCleanWiki(t, src)
	if got := onlyTrashEntry(t, dst); got != entry {
		t.Fatalf("trash metadata changed during migration: %+v -> %+v", entry, got)
	}
	restored, err := dst.pagesRoutes.RestoreTrash(t.Context(), "admin", entry.ID, tree.TrashTarget{})
	if err != nil || restored.ID != parent.ID || restored.Path != "handbook" {
		t.Fatalf("restore subtree: %+v, %v", restored, err)
	}
	if entries, err := dst.tree.ListTrash(); err != nil || len(entries) != 0 {
		t.Fatalf("restored entry remains: %+v %v", entries, err)
	}
	page, err := dst.tree.GetPage(child.ID)
	if err != nil || page.Content != "currentleavepolicy" || page.Parent == nil || page.Parent.ID != nested.ID || page.Parent.Parent == nil || page.Parent.Parent.ID != parent.ID {
		t.Fatalf("restored child: %+v, %v", page, err)
	}
	assertTrashSearch(t, dst, "currentleavepolicy", child.ID, "handbook/benefits/leave")
	if b, err := os.ReadFile(filepath.Join(dst.storageDir, "assets", child.ID, "policy.txt")); err != nil || string(b) != "new attachment" {
		t.Fatalf("live attachment: %q %v", b, err)
	}
	if got, err := dst.revision.ListRevisions(child.ID); err != nil || !reflect.DeepEqual(got, history) {
		t.Fatalf("history changed during trash restore: %d -> %d revisions, %v", len(history), len(got), err)
	}
	change, err := dst.revision.CompareRevisionSnapshots(child.ID, oldID, currentID)
	if err != nil || change.Base.Content != "original policy" || change.Target.Content != page.Content || len(change.AssetChanges) != 1 {
		t.Fatalf("restored history: %+v %v", change, err)
	}
	oldAsset, err := dst.revision.GetRevisionAsset(child.ID, oldID, "policy.txt")
	if err != nil {
		t.Fatal(err)
	}
	if b, err := os.ReadFile(oldAsset.Path); err != nil || string(b) != "old attachment" {
		t.Fatalf("historical attachment: %q %v", b, err)
	}
	edited := "revisedleavepolicy"
	updatePageForTest(t, dst, "bob", child.ID, child.Title, child.Slug, &edited, pageNodeKind())
	latest, err := dst.revision.GetLatestRevision(child.ID)
	if err != nil || latest == nil || latest.ID == currentID {
		t.Fatalf("save after restore: %+v %v", latest, err)
	}
	after, err := dst.revision.CompareRevisionSnapshots(child.ID, currentID, latest.ID)
	if err != nil || after.Target.Content != edited || len(after.AssetChanges) != 0 {
		t.Fatalf("post-restore change: %+v %v", after, err)
	}
	if issues, err := dst.revision.CheckRevisionIntegrity(child.ID); err != nil || len(issues) > 0 {
		t.Fatalf("history integrity: %+v %v", issues, err)
	}
	assertTrashSearch(t, dst, edited, child.ID, "handbook/benefits/leave")
}

func TestTrashRestoreConflictsAndMissingParentAllowRetargeting(t *testing.T) {
	w := createWikiTestInstance(t)
	defer test_utils.WrapCloseWithErrorCheck(w.Close, t)
	section := tree.NodeKindSection
	parent := createPageForTest(t, w, "alice", nil, "Archive", "archive", &section)
	page := createPageForTest(t, w, "alice", &parent.ID, "Original", "draft", pageNodeKind())
	deletePageForTest(t, w, "alice", page.ID, false)
	entry := onlyTrashEntry(t, w)
	replacement := createPageForTest(t, w, "alice", &parent.ID, "Replacement", "draft", pageNodeKind())
	restore := func(target tree.TrashTarget) error {
		_, err := w.pagesRoutes.RestoreTrash(t.Context(), "admin", entry.ID, target)
		return err
	}
	if err := restore(tree.TrashTarget{}); !errors.Is(err, tree.ErrPageAlreadyExists) {
		t.Fatalf("occupied path: %v", err)
	}
	if got, err := w.tree.GetPage(replacement.ID); err != nil || got.Title != "Replacement" {
		t.Fatalf("replacement lost: %+v %v", got, err)
	}
	if got := onlyTrashEntry(t, w); got != entry {
		t.Fatalf("conflict changed entry: %+v", got)
	}
	deletePageForTest(t, w, "alice", parent.ID, true)
	if err := restore(tree.TrashTarget{}); !errors.Is(err, tree.ErrParentNotFound) {
		t.Fatalf("missing parent: %v", err)
	}
	dest := createPageForTest(t, w, "alice", nil, "Reviewed", "reviewed", &section)
	result, err := w.pagesRoutes.RestoreTrash(t.Context(), "admin", entry.ID, tree.TrashTarget{ParentID: dest.ID, Slug: "approved"})
	if err != nil || result.ID != page.ID || result.Path != "reviewed/approved" {
		t.Fatalf("restore to another path: %+v %v", result, err)
	}
	if remaining := onlyTrashEntry(t, w); remaining.PageID != parent.ID {
		t.Fatalf("wrong trash entry removed: %+v", remaining)
	}
	assertTrashSearch(t, w, "Original", page.ID, "reviewed/approved")
}

func TestTrashRestoreRollsBackWhenShareRevocationFails(t *testing.T) {
	w, err := NewWiki(&WikiOptions{
		StorageDir:          t.TempDir(),
		AdminPassword:       "adminpassword",
		JWTSecret:           "secretkey",
		AccessTokenTimeout:  15 * time.Minute,
		RefreshTokenTimeout: 7 * 24 * time.Hour,
		EnableRevision:      true,
		EnableShareLinks:    true,
	})
	if err != nil {
		t.Fatal(err)
	}
	defer test_utils.WrapCloseWithErrorCheck(w.Close, t)
	section := tree.NodeKindSection
	parent := createPageForTest(t, w, "alice", nil, "Contracts", "contracts", &section)
	child := createPageForTest(t, w, "alice", &parent.ID, "Signedcontract", "signed", pageNodeKind())
	asset := test_utils.WriteFile(t, filepath.Join(w.storageDir, "assets", child.ID), "terms.txt", "signed terms")
	if _, _, err := w.revision.RecordAssetChange(child.ID, "alice", ""); err != nil {
		t.Fatal(err)
	}
	_, token, err := w.shareLinks.Create(t.Context(), sharing.CreateShareLinkInput{CreatedBy: "alice", PageID: child.ID})
	if err != nil {
		t.Fatal(err)
	}
	deletePageForTest(t, w, "alice", parent.ID, true)
	entry := onlyTrashEntry(t, w)
	if err := w.shareLinks.PauseForSwap(); err != nil {
		t.Fatal(err)
	}
	_, err = w.pagesRoutes.RestoreTrash(t.Context(), "admin", entry.ID, tree.TrashTarget{})
	if loc, ok := sharederrors.AsLocalizedError(err); !ok || loc.Code != sharing.ErrCodeShareLinkStoreUnavailable {
		t.Fatalf("expected failed share revocation, got %v", err)
	}
	if got := onlyTrashEntry(t, w); got != entry {
		t.Fatalf("failed restore consumed entry: %+v", got)
	}
	if _, err := w.tree.GetPage(child.ID); !errors.Is(err, tree.ErrPageNotFound) {
		t.Fatalf("child published before revocation: %v", err)
	}
	for _, path := range []string{filepath.Join(w.storageDir, "root", "contracts"), asset, filepath.Join(w.storageDir, ".leafwiki", "revisions", child.ID)} {
		if _, err := os.Stat(path); !os.IsNotExist(err) {
			t.Fatalf("restore left live path %s: %v", path, err)
		}
	}
	assertTrashSearch(t, w, "Signedcontract", "", "")
	if err := w.shareLinks.Replace(w.storageDir); err != nil {
		t.Fatal(err)
	}
	if _, err := w.pagesRoutes.RestoreTrash(t.Context(), "admin", entry.ID, tree.TrashTarget{}); err != nil {
		t.Fatal(err)
	}
	if _, err := w.shareLinks.Resolve(t.Context(), token); !errors.Is(err, sharing.ErrShareLinkNotFound) {
		t.Fatalf("old child share reactivated: %v", err)
	}
	if b, err := os.ReadFile(asset); err != nil || string(b) != "signed terms" {
		t.Fatalf("retry lost asset: %q %v", b, err)
	}
	assertTrashSearch(t, w, "Signedcontract", child.ID, "contracts/signed")
}
