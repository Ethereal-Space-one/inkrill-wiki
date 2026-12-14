package restore

import (
	"archive/zip"
	"encoding/json"
	"io"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/perber/wiki/internal/core/revision"
	"github.com/perber/wiki/internal/snapshot"
	"github.com/perber/wiki/internal/test_utils"
)

func historySnapshot(t *testing.T) (*snapshot.Manager, string) {
	t.Helper()
	source := t.TempDir()
	test_utils.WriteFile(t, source, "root/test.md", "version B")
	test_utils.WriteFile(t, source, ".leafwiki/tmp/not-a-snapshot", "temporary")
	test_utils.WriteFile(t, source, ".leafwiki/trash/entry/page.md", "trashed")
	// The current site has no live attachments, but revision A has one.
	users := filepath.Join(source, "users.db")
	createTestUsersDB(t, users, "review@example.com")
	store := revision.NewFSStore(source, nil)
	content, err := store.SaveContentBlob("page", []byte("version A"))
	if err != nil {
		t.Fatal(err)
	}
	asset := test_utils.WriteFile(t, t.TempDir(), "old.txt", "old attachment")
	hash, size, err := store.SaveAssetBlobFromPath(asset)
	if err != nil {
		t.Fatal(err)
	}
	manifest, err := store.SaveAssetManifest([]revision.AssetRef{{Name: "old.txt", SHA256: hash, SizeBytes: size}})
	if err != nil {
		t.Fatal(err)
	}
	if err := store.SaveRevision(&revision.Revision{ID: "a", PageID: "page", CreatedAt: time.Now(), ContentHash: content, AssetManifestHash: manifest}); err != nil {
		t.Fatal(err)
	}

	m := snapshot.NewManager(snapshot.Config{
		BackupsDir:  filepath.Join(source, "backups"),
		RootDir:     filepath.Join(source, "root"),
		AssetsDir:   filepath.Join(source, "assets"),
		UsersDBPath: users,
	})
	_, id := mustRunOnce(t, m)
	return m, id
}

func TestHistorySnapshotRestoresIntoCleanAndExistingSites(t *testing.T) {
	m, id := historySnapshot(t)
	archive, err := m.SnapshotZipPath(id)
	if err != nil {
		t.Fatal(err)
	}
	for _, mode := range []string{"clean", "existing"} {
		t.Run(mode, func(t *testing.T) {
			live := t.TempDir()
			if mode == "existing" {
				for _, later := range []string{"assets/page/later.txt", ".leafwiki/revisions/page/later.json", ".leafwiki/trash/later/item", ".leafwiki/other/keep"} {
					test_utils.WriteFile(t, live, later, "later")
				}
			}
			if err := RestoreOffline(live, archive); err != nil {
				t.Fatal(err)
			}
			for _, missing := range []string{"assets/page/later.txt", ".leafwiki/revisions/page/later.json", ".leafwiki/trash/later/item", ".leafwiki/tmp/not-a-snapshot"} {
				if _, err := os.Stat(filepath.Join(live, missing)); !os.IsNotExist(err) {
					t.Errorf("unexpected %s: %v", missing, err)
				}
			}
			if mode == "existing" {
				if _, err := os.Stat(filepath.Join(live, ".leafwiki/other/keep")); err != nil {
					t.Fatal(err)
				}
			}
			if b, err := os.ReadFile(filepath.Join(live, ".leafwiki/trash/entry/page.md")); err != nil || string(b) != "trashed" {
				t.Errorf("trash: %q %v", b, err)
			}
			store := revision.NewFSStore(live, nil)
			rev, err := store.GetRevision("page", "a")
			if err != nil {
				t.Fatal(err)
			}
			if b, err := store.ReadContentBlob("page", rev.ContentHash); err != nil || string(b) != "version A" {
				t.Fatalf("revision: %q %v", b, err)
			}
			files, err := store.LoadAssetManifest(rev.AssetManifestHash)
			if err != nil || len(files) != 1 {
				t.Fatalf("manifest: %v %v", files, err)
			}
			if b, err := store.ReadAssetBlob(files[0].SHA256); err != nil || string(b) != "old attachment" {
				t.Fatalf("old attachment: %q %v", b, err)
			}
		})
	}
}

func TestHistorySnapshotRejectsMissingOrChangedMembersBeforeSwap(t *testing.T) {
	m, id := historySnapshot(t)
	file, err := m.SnapshotZipPath(id)
	if err != nil {
		t.Fatal(err)
	}
	r, err := zip.OpenReader(file)
	if err != nil {
		t.Fatal(err)
	}
	defer test_utils.WrapCloseWithErrorCheck(r.Close, t)
	for _, which := range []string{"missing manifest", "modified page", "missing empty directory", "omit required root/", "omit required assets/", "omit required .leafwiki/blobs/", "missing manifest with matching inventory"} {
		t.Run(which, func(t *testing.T) {
			entries := map[string]string{}
			for _, entry := range r.File {
				manifest := strings.HasPrefix(entry.Name, ".leafwiki/manifests/") && !entry.FileInfo().IsDir()
				if (which == "missing manifest" && manifest) || (which == "missing empty directory" && entry.Name == "assets/") {
					continue
				}
				src, err := entry.Open()
				if err != nil {
					t.Fatal(err)
				}
				raw, err := io.ReadAll(src)
				test_utils.WrapCloseWithErrorCheck(src.Close, t)
				if err != nil {
					t.Fatal(err)
				}
				entries[entry.Name] = string(raw)
			}
			if which == "modified page" {
				entries["root/test.md"] = "version C"
			}
			if strings.HasPrefix(which, "omit required ") || which == "missing manifest with matching inventory" {
				var meta snapshot.ArchiveMeta
				if err := json.Unmarshal([]byte(entries["backup-meta.json"]), &meta); err != nil {
					t.Fatal(err)
				}
				missing := strings.TrimPrefix(which, "omit required ")
				for name := range entries {
					if name == missing || which == "missing manifest with matching inventory" && strings.HasPrefix(name, ".leafwiki/manifests/") && !strings.HasSuffix(name, "/") {
						delete(entries, name)
						delete(meta.Members, name)
					}
				}
				b, err := json.Marshal(meta)
				if err != nil {
					t.Fatal(err)
				}
				entries["backup-meta.json"] = string(b)
			}
			live := t.TempDir()
			existing := test_utils.WriteFile(t, live, "root/live.md", "existing")
			if err := RestoreOffline(live, writeRawZip(t, entries)); err == nil {
				t.Fatal("damaged archive accepted")
			}
			if b, err := os.ReadFile(existing); err != nil || string(b) != "existing" {
				t.Errorf("live page: %q %v", b, err)
			}
		})
	}
}

func TestHistorySnapshotLegacyKeepsOmittedData(t *testing.T) {
	legacy := writeRawZip(t, map[string]string{"backup-meta.json": `{"id":"old","version":"v0.1.0"}`, "users.db": string(validUsersDBBytes(t)), "root/old.md": "old body"})
	live := t.TempDir()
	paths := []string{"assets/page/later.txt", ".leafwiki/revisions/page/later.json", ".leafwiki/trash/later/item"}
	for _, path := range paths {
		test_utils.WriteFile(t, live, path, "keep")
	}
	if err := RestoreOffline(live, legacy); err != nil {
		t.Fatal(err)
	}
	for _, path := range paths {
		if b, err := os.ReadFile(filepath.Join(live, path)); err != nil || string(b) != "keep" {
			t.Errorf("%s: %q %v", path, b, err)
		}
	}
}

func TestHistorySnapshotLiveRestoreByIDAndUpload(t *testing.T) {
	snap, id := historySnapshot(t)
	path, err := snap.SnapshotZipPath(id)
	if err != nil {
		t.Fatal(err)
	}
	for _, mode := range []string{"saved", "upload"} {
		t.Run(mode, func(t *testing.T) {
			live := t.TempDir()
			file := test_utils.WriteFile(t, live, "assets/page/only-after-snapshot.txt", "later")
			var lock sync.Mutex
			gate := NewWriteGate()
			calls := 0
			mgr := NewManager(Config{SnapshotManager: snap, DataDir: live, WriteGate: gate, ContentLock: &lock, ReloadContent: func() error {
				calls++
				if !gate.Engaged() {
					t.Error("write gate released before caches cleared")
				}
				if lock.TryLock() {
					lock.Unlock()
					t.Error("content lock released before caches cleared")
				}
				return nil
			}})
			var triggerErr error
			if mode == "saved" {
				triggerErr = mgr.TriggerRestore(id)
			} else {
				f, err := os.Open(path)
				if err != nil {
					t.Fatal(err)
				}
				triggerErr = mgr.TriggerRestoreFromUpload(f)
				test_utils.WrapCloseWithErrorCheck(f.Close, t)
			}
			if triggerErr != nil {
				t.Fatal(triggerErr)
			}
			mgr.Wait()
			if status := mgr.Status(); !status.Done || status.Error != "" || calls != 1 {
				t.Fatalf("status=%+v reset=%d", status, calls)
			}
			if _, err := os.Stat(file); !os.IsNotExist(err) {
				t.Fatalf("attachment added after snapshot survived: %v", err)
			}
			if _, err := revision.NewFSStore(live, nil).GetRevision("page", "a"); err != nil {
				t.Fatal(err)
			}
			if gate.Engaged() || !lock.TryLock() {
				t.Fatal("writes blocked after restore")
			}
			lock.Unlock()
		})
	}
}

func TestHistorySnapshotRollbackRestoresExistingHistory(t *testing.T) {
	f := newManagerFixtureWithBranding(t, "v1", "{invalid")
	paths := snapshot.HistoryPaths()
	for _, dir := range paths {
		test_utils.WriteFile(t, f.dataDir, filepath.Join(dir, "live"), "original")
	}
	f.manager.cfg.ReloadContent = func() error { t.Error("reload called after failed config swap"); return nil }
	if err := f.manager.TriggerRestore(f.snapshotID); err != nil {
		t.Fatal(err)
	}
	f.manager.Wait()
	if status := f.manager.Status(); status.Error == "" || status.NeedsIntervention {
		t.Fatalf("expected successful rollback, got %+v", status)
	}
	for _, dir := range paths {
		if b, err := os.ReadFile(filepath.Join(f.dataDir, dir, "live")); err != nil || string(b) != "original" {
			t.Errorf("lost %s: %v", dir, err)
		}
	}
}

func TestLiveRestoreTreeFailureRollsBackBeforeWritesResume(t *testing.T) {
	f := newManagerFixture(t, "v1")
	f.manager.cfg.ReloadContent = func() error {
		if !f.manager.cfg.WriteGate.Engaged() {
			t.Error("writes allowed during tree reload")
		}
		return os.ErrInvalid
	}
	if err := f.manager.TriggerRestore(f.snapshotID); err != nil {
		t.Fatal(err)
	}
	f.manager.Wait()
	if status := f.manager.Status(); !strings.Contains(status.Error, "reload restored content") || status.NeedsIntervention || f.manager.cfg.WriteGate.Engaged() || f.resyncCalls != 0 {
		t.Fatalf("unexpected rollback status %+v", status)
	}
	if b, err := os.ReadFile(filepath.Join(f.dataDir, "root", "live-page.md")); err != nil || !strings.Contains(string(b), "Live content before restore") {
		t.Fatalf("previous content missing: %q %v", b, err)
	}
}
