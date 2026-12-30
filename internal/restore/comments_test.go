package restore

import (
	"database/sql"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/perber/wiki/internal/comments"
	snapshotSvc "github.com/perber/wiki/internal/snapshot"
	"github.com/perber/wiki/internal/test_utils"
)

func openComments(t *testing.T, dir string) *comments.Store {
	t.Helper()
	store, err := comments.NewStore(dir)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { test_utils.WrapCloseWithErrorCheck(store.Close, t) })
	return store
}

func seedDiscussion(t *testing.T, store *comments.Store, quote string) comments.Thread {
	t.Helper()
	people := func() (map[string]comments.Member, error) {
		return map[string]comments.Member{
			"a": {ID: "a", Username: "Alice"},
			"b": {ID: "b", Username: "Bob"},
		}, nil
	}
	thread, err := store.Apply(t.Context(), comments.Mutation{
		PageID: "same-page", Version: "v1", UserID: "a", RequestID: uuid.NewString(),
		Anchor: &comments.Anchor{Quote: quote, Count: 1}, Body: "@Bob 请确认", Mentions: []string{"b"},
	}, people)
	if err != nil {
		t.Fatal(err)
	}
	thread, err = store.Apply(t.Context(), comments.Mutation{
		PageID: "same-page", ThreadID: thread.ID, UserID: "b", Revision: thread.Revision, RequestID: uuid.NewString(), Body: "已确认",
	}, people)
	if err != nil {
		t.Fatal(err)
	}
	resolved := true
	thread, err = store.Apply(t.Context(), comments.Mutation{
		PageID: "same-page", ThreadID: thread.ID, UserID: "a", Revision: thread.Revision, Resolved: &resolved,
	}, people)
	if err != nil {
		t.Fatal(err)
	}
	if err := store.MarkRead(t.Context(), "b", []string{thread.Messages[0].ID}); err != nil {
		t.Fatal(err)
	}
	return thread
}

// Use identical page and user IDs on the two sites. A leftover live
// notification would still resolve against the restored page and user.
func TestManager_Restore_Comments(t *testing.T) {
	for _, kind := range []string{"current", "legacy"} {
		t.Run(kind, func(t *testing.T) {
			src := t.TempDir()
			test_utils.WriteFile(t, src, "root/welcome.md", "# Snapshot content\n")
			createTestUsersDB(t, filepath.Join(src, "users.db"), "snapshot@example.com")
			cfg := snapshotSvc.Config{
				BackupsDir:  filepath.Join(src, "backups"),
				RootDir:     filepath.Join(src, "root"),
				UsersDBPath: filepath.Join(src, "users.db"),
				WikiVersion: "v1.0.0",
			}
			var expected comments.Thread
			if kind == "current" {
				expected = seedDiscussion(t, openComments(t, src), "snapshot")
				cfg.StateDBPaths = []string{filepath.Join(src, CommentsDBFile)}
			}
			snapshots := snapshotSvc.NewManager(cfg)
			_, id := mustRunOnce(t, snapshots)
			live := t.TempDir()
			createTestUsersDB(t, filepath.Join(live, "users.db"), "live@example.com")
			store := openComments(t, live)
			seedDiscussion(t, store, "live only")
			manager := NewManager(Config{
				SnapshotManager: snapshots, DataDir: live, WikiVersion: cfg.WikiVersion, WriteGate: NewWriteGate(),
				Stores: []LiveStore{{File: CommentsDBFile, Store: store}},
			})
			if err := manager.TriggerRestore(id); err != nil {
				t.Fatal(err)
			}
			if status := waitForRestoreDone(t, manager); status.Error != "" {
				t.Fatalf("restore failed: %s", status.Error)
			}
			assertDiscussion(t, store, expected)
			if kind == "legacy" {
				seedDiscussion(t, store, "after restore")
			}
		})
	}
}

func TestManager_Restore_RollsBackCommentsAfterSwap(t *testing.T) {
	// Invalid branding fails late, after the legacy snapshot has swapped
	// in a fresh comments.db. Rollback must restore the live connection too.
	f := newManagerFixtureWithBranding(t, "v1.0.0", "invalid json")
	store := openComments(t, f.dataDir)
	expected := seedDiscussion(t, store, "live only")
	f.manager.cfg.Stores = append(f.manager.cfg.Stores, LiveStore{File: CommentsDBFile, Store: store})
	if err := f.manager.TriggerRestore(f.snapshotID); err != nil {
		t.Fatal(err)
	}
	status := waitForRestoreDone(t, f.manager)
	if status.Error == "" || !status.RequiresLogin || status.NeedsIntervention {
		t.Fatalf("expected a late failure followed by a clean rollback, got %+v", status)
	}
	assertDiscussion(t, store, expected)
}

func assertDiscussion(t *testing.T, store *comments.Store, expected comments.Thread) {
	t.Helper()
	threads, err := store.List(t.Context(), "same-page")
	if err != nil {
		t.Fatal(err)
	}
	inbox, err := store.Inbox(t.Context(), "b", func([]string) (map[string]comments.Page, error) {
		return map[string]comments.Page{"same-page": {Title: "Page", Path: "page"}}, nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if expected.ID == "" {
		if len(threads) != 0 || len(inbox.Items) != 0 || inbox.Unread != 0 {
			t.Fatalf("old backup inherited live data: threads=%+v inbox=%+v", threads, inbox)
		}
		return
	}
	if !reflect.DeepEqual(threads, []comments.Thread{expected}) {
		t.Errorf("restored threads = %+v, want only %+v", threads, expected)
	}
	if len(inbox.Items) != 2 || inbox.Unread != 1 ||
		inbox.Items[0].ThreadID != expected.ID || inbox.Items[0].Kind != "resolved" ||
		!inbox.Items[1].Read || inbox.Items[1].ID != expected.Messages[0].ID {
		t.Errorf("restored inbox lost mention or resolution: %+v", inbox)
	}
}

func TestExtractAndValidate_RejectsIncompleteComments(t *testing.T) {
	users := string(validUsersDBBytes(t))
	for _, tc := range []struct{ table, statement string }{
		{"comment_events", "DROP TABLE comment_events"},
		{"comment_events", "ALTER TABLE comment_events DROP COLUMN request_hash"},
		{"comment_notifications", "DROP TABLE comment_notifications"},
		{"comment_notifications", "ALTER TABLE comment_notifications DROP COLUMN read"},
	} {
		t.Run(tc.statement, func(t *testing.T) {
			dir := t.TempDir()
			if err := openComments(t, dir).Close(); err != nil {
				t.Fatal(err)
			}
			path := filepath.Join(dir, CommentsDBFile)
			db, err := sql.Open("sqlite", path)
			if err != nil {
				t.Fatal(err)
			}
			if _, err := db.Exec(tc.statement); err != nil {
				_ = db.Close()
				t.Fatal(err)
			}
			if err := db.Close(); err != nil {
				t.Fatal(err)
			}
			data, err := os.ReadFile(path)
			if err != nil {
				t.Fatal(err)
			}
			zipPath := writeRawZip(t, map[string]string{
				"backup-meta.json": `{"id":"x","version":"v1"}`,
				"users.db":         users,
				CommentsDBFile:     string(data),
			})
			if _, _, err := extractAndValidate(zipPath, t.TempDir()); err == nil || !strings.Contains(err.Error(), tc.table) {
				t.Fatalf("expected schema error for %s, got %v", tc.table, err)
			}
		})
	}
}
