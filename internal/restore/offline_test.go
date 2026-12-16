package restore

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/perber/wiki/internal/core/auth"
	snapshotSvc "github.com/perber/wiki/internal/snapshot"
	"github.com/perber/wiki/internal/test_utils"
)

func TestRestoreOffline_SwapsFilesWithoutAnyLiveMachinery(t *testing.T) {
	zipPath := buildFixtureSnapshot(t, "v1.0.0")

	dataDir := t.TempDir()
	test_utils.WriteFile(t, dataDir, "root/live-page.md", "# Live content before restore\n")
	createTestUsersDB(t, filepath.Join(dataDir, "users.db"), "live-admin@example.com")

	if err := RestoreOffline(dataDir, zipPath); err != nil {
		t.Fatalf("RestoreOffline failed: %v", err)
	}

	if _, err := os.Stat(filepath.Join(dataDir, "root", "welcome.md")); err != nil {
		t.Errorf("expected restored root/welcome.md: %v", err)
	}
	if _, err := os.Stat(filepath.Join(dataDir, "root", "live-page.md")); !os.IsNotExist(err) {
		t.Errorf("expected pre-restore live content to be gone, got err=%v", err)
	}
	if hasPreRestoreEntries(t, dataDir) {
		t.Error("expected .pre-restore-* backup entries to be cleaned up by CommitAll")
	}
	// No leftover staging directory either.
	entries, err := os.ReadDir(dataDir)
	if err != nil {
		t.Fatalf("ReadDir failed: %v", err)
	}
	for _, e := range entries {
		if filepath.Ext(e.Name()) == "" && e.IsDir() && e.Name()[0] == '.' {
			t.Errorf("expected no leftover staging directory, found %s", e.Name())
		}
	}
}

// TestRestoreOffline_LeavesWALSidecarsUntouchedForDatabaseNotInSnapshot is
// the regression test for a real bug found in review: the WAL-sidecar
// cleanup that runs before SwapAll used to remove every known database's
// stale -wal/-shm files unconditionally, even for a database SwapAll would
// then leave untouched because the snapshot never captured it (see
// newSwapper's doc comment) — buildFixtureSnapshot's snapshot has no
// favorites.db (not in StateDBPaths). Deleting that WAL sidecar first
// would discard any committed-but-uncheckpointed data it holds, for a
// database the restore was never even going to touch.
func TestRestoreOffline_LeavesWALSidecarsUntouchedForDatabaseNotInSnapshot(t *testing.T) {
	zipPath := buildFixtureSnapshot(t, "v1.0.0")

	dataDir := t.TempDir()
	createTestUsersDB(t, filepath.Join(dataDir, "users.db"), "live-admin@example.com")
	test_utils.WriteFile(t, dataDir, "favorites.db", "live favorites content")
	test_utils.WriteFile(t, dataDir, "favorites.db-wal", "live favorites WAL content, must survive")

	if err := RestoreOffline(dataDir, zipPath); err != nil {
		t.Fatalf("RestoreOffline failed: %v", err)
	}

	got, err := os.ReadFile(filepath.Join(dataDir, "favorites.db-wal"))
	if err != nil {
		t.Fatalf("expected favorites.db-wal to survive (not part of the restored snapshot): %v", err)
	}
	if string(got) != "live favorites WAL content, must survive" {
		t.Errorf("favorites.db-wal content changed: got %q", got)
	}
}

func TestRestoreOffline_InvalidZip_LeavesDataDirUntouched(t *testing.T) {
	dataDir := t.TempDir()
	test_utils.WriteFile(t, dataDir, "root/live-page.md", "# Live content\n")

	badZip := filepath.Join(t.TempDir(), "not-a-zip.zip")
	if err := os.WriteFile(badZip, []byte("garbage"), 0o644); err != nil {
		t.Fatal(err)
	}

	if err := RestoreOffline(dataDir, badZip); err == nil {
		t.Fatal("expected an error for an invalid zip")
	}
	if _, err := os.Stat(filepath.Join(dataDir, "root", "live-page.md")); err != nil {
		t.Errorf("expected live content to be untouched after a failed validation: %v", err)
	}
}

func TestRestoreOfflineRevokesSessionsAcrossRestartForTheSameAccount(t *testing.T) {
	dataDir := t.TempDir()
	root := filepath.Join(dataDir, "root")
	test_utils.WriteFile(t, root, "welcome.md", "# Snapshot content\n")
	userID := createRealUsersDB(t, dataDir, "same-user", "same-user@example.com", "same-user-password")
	snapshots := snapshotSvc.NewManager(snapshotSvc.Config{
		BackupsDir: filepath.Join(dataDir, "backups"), RootDir: root,
		UsersDBPath: filepath.Join(dataDir, "users.db"), WikiVersion: "v0.1.0",
	})
	if err := snapshots.RunOnce(context.Background()); err != nil {
		t.Fatal(err)
	}
	entries, err := snapshots.List()
	if err != nil || len(entries) != 1 {
		t.Fatalf("snapshot list: %v %v", entries, err)
	}
	zipPath, err := snapshots.SnapshotZipPath(entries[0].ID)
	if err != nil {
		t.Fatal(err)
	}
	openAuth := func() *auth.AuthService {
		t.Helper()
		users, err := auth.NewUserStore(dataDir)
		if err != nil {
			t.Fatal(err)
		}
		sessions, err := auth.NewSessionStore(dataDir)
		if err != nil {
			_ = users.Close()
			t.Fatal(err)
		}
		manager := auth.NewSessionManager(sessions, "test-secret-key-for-offline-restore", time.Hour, time.Hour)
		return auth.NewAuthService(auth.NewUserService(users), manager, nil)
	}
	before := openAuth()
	initial := collaborationGeneration(t, before)
	if err := before.Close(); err != nil {
		t.Fatal(err)
	}
	before = openAuth()
	if initial != collaborationGeneration(t, before) {
		t.Fatal("normal restart changed collaboration generation")
	}
	issued, err := before.IssueSessionForUser(userID)
	if closeErr := before.Close(); closeErr != nil {
		t.Fatal(closeErr)
	}
	if err != nil {
		t.Fatal(err)
	}
	if err := RestoreOffline(dataDir, zipPath); err != nil {
		t.Fatal(err)
	}
	after := openAuth()
	defer func() { _ = after.Close() }()
	if initial == collaborationGeneration(t, after) {
		t.Fatal("offline restore reused the collaboration generation")
	}
	if _, err := after.ValidateToken(issued.Token); !errors.Is(err, auth.ErrInvalidToken) {
		t.Fatalf("old access session returned %v", err)
	}
	if _, err := after.RefreshToken(issued.RefreshToken); !errors.Is(err, auth.ErrInvalidToken) {
		t.Fatalf("old refresh session returned %v", err)
	}
	user, err := after.UserService().GetUserByID(userID)
	if err != nil || user.Username != "same-user" {
		t.Fatalf("same account was not restored: %+v %v", user, err)
	}
	fresh, err := after.Login("same-user", "same-user-password", "")
	if err != nil {
		t.Fatal(err)
	}
	if user, err := after.ValidateToken(fresh.Token); err != nil || user.ID != userID {
		t.Fatalf("new session could not access restored account: %+v %v", user, err)
	}
}
