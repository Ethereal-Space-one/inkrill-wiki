package wiki

import (
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/perber/wiki/internal/core/revision"
	"github.com/perber/wiki/internal/restore"
	"github.com/perber/wiki/internal/snapshot"
	"github.com/perber/wiki/internal/test_utils"
	"github.com/perber/wiki/internal/wiki/revisions"
)

func snapshotForMigration(t *testing.T, w *Wiki) string {
	t.Helper()
	dir := w.GetStorageDir()
	cfg := snapshot.Config{BackupsDir: filepath.Join(dir, "snapshots"), RootDir: filepath.Join(dir, "root"), AssetsDir: filepath.Join(dir, "assets"), UsersDBPath: filepath.Join(dir, "users.db"), SchemaFile: filepath.Join(dir, "schema.json"), WikiVersion: "test"}
	for _, f := range restore.StateDBFiles() {
		cfg.StateDBPaths = append(cfg.StateDBPaths, filepath.Join(dir, f))
	}
	m := snapshot.NewManager(cfg)
	if err := m.RunOnce(t.Context()); err != nil {
		t.Fatal(err)
	}
	items, err := m.List()
	if err != nil || len(items) != 1 {
		t.Fatalf("snapshot list: %v %v", items, err)
	}
	file, err := m.SnapshotZipPath(items[0].ID)
	if err != nil {
		t.Fatal(err)
	}
	return file
}

func migrateToCleanWiki(t *testing.T, w *Wiki) *Wiki {
	t.Helper()
	dir := t.TempDir()
	if err := restore.RestoreOffline(dir, snapshotForMigration(t, w)); err != nil {
		t.Fatal(err)
	}
	dst, err := NewWiki(&WikiOptions{StorageDir: dir, AdminPassword: "adminpassword", JWTSecret: "secretkey", AccessTokenTimeout: 15 * time.Minute, RefreshTokenTimeout: 7 * 24 * time.Hour, EnableRevision: true})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { test_utils.WrapCloseWithErrorCheck(dst.Close, t) })
	return dst
}

func TestSnapshotMigrationKeepsRevisionIDsAndAllowsRestoreAndSave(t *testing.T) {
	w := createWikiTestInstance(t)
	defer test_utils.WrapCloseWithErrorCheck(w.Close, t)
	p := createPageForTest(t, w, "author", nil, "Policy", "policy", pageNodeKind())
	save := func(text string) *revision.Revision {
		test_utils.WriteFile(t, filepath.Join(w.storageDir, "assets", p.ID), "sample.txt", "asset"+text)
		if _, _, err := w.revision.RecordAssetChange(p.ID, "author", ""); err != nil {
			t.Fatal(err)
		}
		updatePageForTest(t, w, "author", p.ID, p.Title, p.Slug, &text, pageNodeKind())
		r, err := w.revision.GetLatestRevision(p.ID)
		if err != nil {
			t.Fatal(err)
		}
		return r
	}
	a, b := save("A"), save("B")
	src, err := w.revision.ListRevisions(p.ID)
	if err != nil {
		t.Fatal(err)
	}
	dst := migrateToCleanWiki(t, w)
	history, err := dst.revision.ListRevisions(p.ID)
	if err != nil || len(history) != len(src) {
		t.Fatalf("revisions %d -> %d: %v", len(src), len(history), err)
	}
	for i, r := range history {
		if r.ID != src[i].ID {
			t.Fatalf("changed revision ID at %d", i)
		}
	}
	diff, err := dst.revision.CompareRevisionSnapshots(p.ID, a.ID, b.ID)
	if err != nil || !diff.ContentChanged || len(diff.AssetChanges) != 1 || diff.Base.Content != "A" || diff.Target.Content != "B" {
		t.Fatalf("diff %#v: %v", diff, err)
	}
	live, err := dst.tree.GetPage(p.ID)
	if err != nil {
		t.Fatal(err)
	}
	uc := revisions.NewRestoreRevisionUseCase(dst.revision, dst.tree, dst.newPageOrchestrator(), dst.log, nil)
	out, err := uc.Execute(t.Context(), revisions.RestoreRevisionInput{PageID: p.ID, UserID: "editor", RevisionID: a.ID, Baseline: revision.RestoreBaseline{Version: live.Version(), LatestRevisionID: b.ID, AssetManifestHash: b.AssetManifestHash}})
	if err != nil || out.Page.Content != "A" {
		t.Fatalf("restore: %#v %v", out, err)
	}
	c := "C"
	updatePageForTest(t, dst, "editor", p.ID, p.Title, p.Slug, &c, pageNodeKind())
	got, err := os.ReadFile(filepath.Join(dst.storageDir, "assets", p.ID, "sample.txt"))
	if err != nil || string(got) != "assetA" {
		t.Fatalf("asset after save %q: %v", got, err)
	}
	if issues, err := dst.revision.CheckRevisionIntegrity(p.ID); err != nil || len(issues) != 0 {
		t.Fatalf("integrity: %v %v", issues, err)
	}
}
