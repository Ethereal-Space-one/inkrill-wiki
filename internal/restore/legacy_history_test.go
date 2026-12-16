package restore

import (
	"bytes"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/perber/wiki/internal/core/revision"
	"github.com/perber/wiki/internal/core/tree"
	"github.com/perber/wiki/internal/test_utils"
)

func legacyArchive(t *testing.T, text, owner, attachment string) string {
	t.Helper()
	entries := map[string]string{
		"backup-meta.json": `{"id":"old","version":"v0.2.2"}`,
		"users.db":         string(validUsersDBBytes(t)),
		"root/guide.md":    "---\nleafwiki_id: guide\nleafwiki_title: Guide\nowner: " + owner + "\n---\n" + text,
	}
	if attachment != "" {
		entries["assets/guide/file.txt"] = attachment
	}
	return writeRawZip(t, entries)
}

func liveLegacyRestore(t *testing.T, dir, archive string, reload func() error) JobStatus {
	t.Helper()
	f, err := os.Open(archive)
	if err != nil {
		t.Fatal(err)
	}
	defer test_utils.WrapCloseWithErrorCheck(f.Close, t)
	gate := NewWriteGate()
	m := NewManager(Config{DataDir: dir, WriteGate: gate, ReloadContent: reload})
	if err := m.TriggerRestoreFromUpload(f); err != nil {
		t.Fatal(err)
	}
	m.Wait()
	status := m.Status()
	if !status.Done || status.NeedsIntervention || gate.Engaged() {
		t.Fatalf("restore did not finish: %+v", status)
	}
	return status
}

func checkLegacyHead(t *testing.T, dir, text, owner, asset string) *revision.Revision {
	t.Helper()
	store := revision.NewFSStore(dir, nil)
	head, err := store.GetLatestRevision("guide")
	if err != nil || head == nil {
		t.Fatalf("missing head: %+v %v", head, err)
	}
	body, err := store.ReadContentBlob("guide", head.ContentHash)
	if err != nil || strings.TrimSpace(string(body)) != text || head.ExtraFrontmatter["owner"] != owner {
		t.Fatalf("body=%q metadata=%v err=%v", body, head.ExtraFrontmatter, err)
	}
	refs, err := store.LoadAssetManifest(head.AssetManifestHash)
	if err != nil || len(refs) != 1 || refs[0].Name != "file.txt" {
		t.Fatalf("manifest=%+v err=%v", refs, err)
	}
	raw, err := store.ReadAssetBlob(refs[0].SHA256)
	if err != nil || string(raw) != asset {
		t.Fatalf("historical attachment=%q err=%v", raw, err)
	}
	live, err := os.ReadFile(filepath.Join(dir, "assets/guide/file.txt"))
	if err != nil || !bytes.Equal(raw, live) {
		t.Fatalf("live attachment=%q err=%v", live, err)
	}
	return head
}

func TestLegacyRestoreReconcilesOnlyChangedPages(t *testing.T) {
	first := legacyArchive(t, "initial", "alice", "AAA")
	for _, tc := range []struct{ name, text, owner, asset, wantAsset string }{
		{"same name and size", "initial", "alice", "BBB", "BBB"},
		{"only properties", "initial", "bob", "", "AAA"},
		{"content and assets", "restored", "alice", "CCC", "CCC"},
	} {
		archive := legacyArchive(t, tc.text, tc.owner, tc.asset)
		for _, mode := range []string{"online", "offline"} {
			t.Run(tc.name+"/"+mode, func(t *testing.T) {
				dir := t.TempDir()
				pages := tree.NewTreeService(dir, tree.NewSlugService(nil))
				service := revision.NewService(dir, pages, nil)
				restore := func(path string) {
					t.Helper()
					if mode == "online" {
						status := liveLegacyRestore(t, dir, path, func() error {
							service.ResetCaches()
							return pages.ReconstructTreeFromFS()
						})
						if status.Error != "" || status.VersionWarning == "" {
							t.Fatalf("restore: %+v", status)
						}
					} else {
						if err := RestoreOffline(dir, path); err != nil {
							t.Fatal(err)
						}
						if err := pages.LoadTree(); err != nil {
							t.Fatal(err)
						}
						service = revision.NewService(dir, pages, nil)
					}
				}
				restore(first)
				original := checkLegacyHead(t, dir, "initial", "alice", "AAA")
				restore(archive)
				head := checkLegacyHead(t, dir, tc.text, tc.owner, tc.wantAsset)
				if head.ID == original.ID {
					t.Fatal("old revision overwritten")
				}
				restore(archive)
				list, err := service.ListRevisions("guide")
				if err != nil || len(list) != 2 || list[0].ID != head.ID || list[1].ID != original.ID {
					t.Fatalf("repeat restore changed history: %+v %v", list, err)
				}
				updated := "continued"
				if err := pages.UpdateNode(tree.UpdateNodeInput{UserID: "owner", ID: "guide", Title: "Guide", Slug: "guide", Content: &updated, ExpectedVersion: tree.VersionUnchecked}); err != nil {
					t.Fatal(err)
				}
				if _, _, err := service.RecordContentUpdate("guide", "owner", "edit"); err != nil {
					t.Fatal(err)
				}
				current := checkLegacyHead(t, dir, updated, tc.owner, tc.wantAsset)
				page, err := pages.GetPage("guide")
				if err != nil {
					t.Fatal(err)
				}
				seen := revision.RestoreBaseline{Version: page.Version(), LatestRevisionID: current.ID, AssetManifestHash: current.AssetManifestHash}
				if err := service.RestoreRevisionIfCurrent("guide", original.ID, "owner", seen); err != nil {
					t.Fatal(err)
				}
				checkLegacyHead(t, dir, "initial", "alice", "AAA")
			})
		}
	}
}

func TestLegacyRestoreRollsBackReconciledHistory(t *testing.T) {
	dir := t.TempDir()
	if err := RestoreOffline(dir, legacyArchive(t, "original", "alice", "old")); err != nil {
		t.Fatal(err)
	}
	original := checkLegacyHead(t, dir, "original", "alice", "old")
	index := filepath.Join(dir, ".leafwiki", "revisions", "guide", "_index.json")
	before, err := os.ReadFile(index)
	if err != nil {
		t.Fatal(err)
	}
	status := liveLegacyRestore(t, dir, legacyArchive(t, "restored", "bob", "new"), func() error { return errors.New("test reload failure") })
	if !strings.Contains(status.Error, "test reload failure") {
		t.Fatalf("expected rollback: %+v", status)
	}
	after, err := os.ReadFile(index)
	if err != nil || !bytes.Equal(before, after) {
		t.Fatalf("original index changed: %v", err)
	}
	if got := checkLegacyHead(t, dir, "original", "alice", "old"); got.ID != original.ID {
		t.Fatal("rollback lost history")
	}
}
