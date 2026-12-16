package snapshot

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestArchivePresence(t *testing.T) {
	for _, tt := range []struct {
		name string
		want string
	}{
		{"intact", ""}, {"missing", "missing"}, {"truncated", "size_mismatch"}, {"empty", "size_mismatch"},
		{"unreadable", "unavailable"}, {"directory", "unavailable"}, {"brokenJSON", "metadata"}, {"zipOnly", "metadata"},
		{"wrongID", "metadata"}, {"noSize", "metadata"}, {"wrongSize", "size_mismatch"},
		{"symlink", "unavailable"}, {"sameSizeNotAVerification", ""},
	} {
		t.Run(tt.name, func(t *testing.T) {
			cfg := newTestConfig(t)
			m := NewManager(cfg)
			id, err := createSnapshot(t.Context(), cfg)
			if err != nil {
				t.Fatal(err)
			}
			entries, err := m.List()
			if err != nil || len(entries) != 1 {
				t.Fatal(entries, err)
			}
			e := entries[0]
			zipPath := filepath.Join(cfg.BackupsDir, id+".zip")
			jsonPath := filepath.Join(cfg.BackupsDir, id+".json")
			switch tt.name {
			case "missing":
				err = os.Remove(zipPath)
			case "truncated":
				err = os.Truncate(zipPath, e.SizeBytes-1)
			case "empty":
				err = os.Truncate(zipPath, 0)
			case "directory":
				if err = os.Remove(zipPath); err == nil {
					err = os.Mkdir(zipPath, 0o700)
				}
			case "unreadable":
				if err = os.Chmod(zipPath, 0); err == nil {
					if f, openErr := os.Open(zipPath); openErr == nil {
						_ = f.Close()
						t.Skip("host identity can still open a file with mode 000")
					}
				}
			case "symlink":
				if err = os.Rename(zipPath, zipPath+".copy"); err == nil {
					if err = os.Symlink(zipPath+".copy", zipPath); err != nil {
						t.Skipf("symlink unavailable: %v", err)
					}
				}
			case "zipOnly":
				err = os.Remove(jsonPath)
			case "brokenJSON":
				err = os.WriteFile(jsonPath, []byte("{"), 0o600)
			case "wrongID":
				copy := e
				copy.ID = "snapshot-other"
				writeSidecarFixture(t, cfg.BackupsDir, copy)
				err = os.Rename(filepath.Join(cfg.BackupsDir, copy.ID+".json"), jsonPath)
			case "noSize":
				e.SizeBytes = 0
				writeSidecarFixture(t, cfg.BackupsDir, e)
			case "wrongSize":
				e.SizeBytes++
				writeSidecarFixture(t, cfg.BackupsDir, e)
			case "sameSizeNotAVerification":
				err = os.WriteFile(zipPath, make([]byte, e.SizeBytes), 0o600)
			}
			if err != nil {
				t.Fatal(err)
			}
			entries, err = m.List()
			if err != nil || len(entries) != 1 || entries[0].ID != id || entries[0].ArchiveIssue != tt.want {
				t.Fatalf("List = %+v, %v; want issue %q", entries, err, tt.want)
			}
			present, err := m.presentSnapshots()
			if err != nil || (len(present) == 1) != (tt.want == "") {
				t.Fatal(present, err)
			}
			_, err = m.SnapshotZipPath(id)
			switch {
			case tt.want == "missing":
				assertLocalizedErrorCode(t, err, "snapshot_not_found")
			case tt.want != "":
				assertLocalizedErrorCode(t, err, "snapshot_unavailable")
			case err != nil:
				t.Fatal(err)
			}
		})
	}
}

func TestRetentionCountsOnlyPresentPairs(t *testing.T) {
	dir := t.TempDir()
	m := NewManager(Config{BackupsDir: dir, RetentionCount: 1})
	now := time.Now().UTC()
	writePairFixture(t, dir, SnapshotEntry{ID: "snapshot-old", CreatedAt: now.Add(-2 * time.Hour), SizeBytes: 1})
	writePairFixture(t, dir, SnapshotEntry{ID: "snapshot-keep", CreatedAt: now.Add(-time.Hour), SizeBytes: 1})
	writePairFixture(t, dir, SnapshotEntry{ID: "snapshot-incomplete", CreatedAt: now, SizeBytes: 2})
	if err := os.Truncate(filepath.Join(dir, "snapshot-incomplete.zip"), 1); err != nil {
		t.Fatal(err)
	}
	if err := m.pruneOldSnapshots(); err != nil {
		t.Fatal(err)
	}
	all, err := m.List()
	if err != nil || len(all) != 2 || all[0].ID != "snapshot-incomplete" || all[1].ID != "snapshot-keep" || all[1].ArchiveIssue != "" {
		t.Fatalf("remaining = %+v; err %v", all, err)
	}
}

func TestStartupUsesNewestPresentPair(t *testing.T) {
	cfg := newTestConfig(t)
	cfg.Interval = 24 * time.Hour
	m := NewManager(cfg)
	seeded := time.Now().UTC().Add(-2 * time.Hour)
	writePairFixture(t, cfg.BackupsDir, SnapshotEntry{ID: "snapshot-prior", CreatedAt: seeded, SizeBytes: 1})
	writeSidecarFixture(t, cfg.BackupsDir, SnapshotEntry{ID: "snapshot-recent", CreatedAt: time.Now().UTC(), SizeBytes: 1})
	s := NewScheduler(m)
	defer s.Stop()
	last := m.Status().LastSnapshotAt
	if s.firstRun == nil || last == nil || !last.Equal(seeded) {
		t.Fatalf("expected deferred run based on earlier pair; got %v", last)
	}
}

func TestIncompleteBackupDoesNotDisplaceGood(t *testing.T) {
	cfg := newTestConfig(t)
	m := NewManager(cfg)
	for range 2 {
		if err := m.RunOnce(t.Context()); err != nil {
			t.Fatal(err)
		}
		time.Sleep(2 * time.Millisecond)
	}
	entries, err := m.List()
	if err != nil || len(entries) != 2 {
		t.Fatal(entries, err)
	}
	if err := os.Remove(filepath.Join(cfg.BackupsDir, entries[0].ID+".zip")); err != nil {
		t.Fatal(err)
	}
	m.cfg.RetentionCount = 1
	if err := m.pruneOldSnapshots(); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(cfg.BackupsDir, entries[1].ID+".zip")); err != nil {
		t.Fatal("newer JSON-only entry displaced last good backup", err)
	}
}

func TestNoZIPDoesNotPostponeStartup(t *testing.T) {
	cfg := newTestConfig(t)
	cfg.Interval = 24 * time.Hour
	id, err := createSnapshot(t.Context(), cfg)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(filepath.Join(cfg.BackupsDir, id+".zip")); err != nil {
		t.Fatal(err)
	}
	m := NewManager(cfg)
	s := NewScheduler(m)
	defer s.Stop()
	if s.firstRun != nil {
		t.Fatal("missing ZIP deferred startup")
	}
	waitForSnapshotSuccess(t, m, 10*time.Second)
}

func TestListRechecksDiskWithoutRewritingLastRun(t *testing.T) {
	cfg := newTestConfig(t)
	m := NewManager(cfg)
	if err := m.RunOnce(t.Context()); err != nil {
		t.Fatal(err)
	}
	previous := m.Status().LastSnapshotAt
	original, err := m.List()
	if err != nil || len(original) != 1 || previous == nil {
		t.Fatal(original, err, previous)
	}
	path := filepath.Join(cfg.BackupsDir, original[0].ID+".zip")
	if err := os.Rename(path, path+".offline"); err != nil {
		t.Fatal(err)
	}
	if missing, err := m.presentSnapshots(); err != nil || len(missing) != 0 {
		t.Fatal(missing, err)
	}
	if err := os.Rename(path+".offline", path); err != nil {
		t.Fatal(err)
	}
	if restored, err := m.presentSnapshots(); err != nil || len(restored) != 1 || restored[0].ID != original[0].ID {
		t.Fatal(restored, err)
	}
	if last := m.Status().LastSnapshotAt; last == nil || !last.Equal(*previous) {
		t.Fatalf("inventory must not rewrite run history: %v", last)
	}
}
