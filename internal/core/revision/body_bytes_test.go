package revision

import (
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/perber/wiki/internal/core/markdown"
	"github.com/perber/wiki/internal/core/tree"
)

func TestRevisionPreservesMixedBodyBytesAcrossSaveRestoreAndResave(t *testing.T) {
	s, pages, _ := newRevisionTestService(t)
	const original = "---\r\nowner: literal body\r\n---\r\n# 首页\r\n\n```txt\r\n a  \r\nb\r```\r\n"
	id := createRevisionTestPage(t, pages, "Page", "page", original)
	check := func(want string, rev *Revision) {
		t.Helper()
		raw, err := pages.ReadPageRaw(id)
		if err != nil || markdown.OriginalBody(raw) != want {
			t.Fatalf("stored body = %q, want %q, err=%v", markdown.OriginalBody(raw), want, err)
		}
		snapshot, err := s.GetRevisionSnapshot(id, rev.ID)
		if err != nil || snapshot.Content != want || rev.ContentHash != sha256HexBytes([]byte(want)) {
			t.Fatalf("snapshot or content hash differs from file: %+v, %v", snapshot, err)
		}
		state, err := s.CapturePageState(id)
		if err != nil || state.Content != want || state.ContentHash != rev.ContentHash {
			t.Fatalf("restore baseline differs from file: %+v, %v", state, err)
		}
	}
	record := func(user string) *Revision {
		t.Helper()
		rev, changed, err := s.RecordContentUpdate(id, user, "")
		if err != nil || !changed {
			t.Fatalf("recording content: %v, changed=%t", err, changed)
		}
		return rev
	}
	first := record("tester")
	check(original, first)
	if _, changed, err := s.RecordContentUpdate(id, "system", "baseline"); err != nil || changed {
		t.Fatalf("unchanged body created another baseline: %v", err)
	}
	edit := func(next string) {
		t.Helper()
		page, err := pages.GetPage(id)
		if err != nil {
			t.Fatal(err)
		}
		if strings.Contains(page.Content, "\r") {
			t.Fatal("ordinary page reads must keep normalized line endings")
		}
		if err := pages.UpdateNode(tree.UpdateNodeInput{
			UserID: "editor", ID: id, Title: page.Title, Slug: page.Slug, Content: &next,
			ExpectedVersion: page.Version(), ExpectedRawContent: &page.RawContent,
		}); err != nil {
			t.Fatal(err)
		}
	}
	const second = "changed\r\nbody\nwithout final newline"
	edit(second)
	latest := record("editor")
	check(second, latest)
	seen := RestoreBaseline{Version: latest.PageUpdatedAt.Format(time.RFC3339Nano), LatestRevisionID: latest.ID, AssetManifestHash: latest.AssetManifestHash}
	lock := pages.ContentLock()
	lock.Lock()
	err := s.RestoreRevisionIfCurrent(id, first.ID, "restorer", seen)
	lock.Unlock()
	if err != nil {
		t.Fatal(err)
	}
	restored, err := s.GetLatestRevision(id)
	if err != nil || restored.Type != RevisionTypeRestore {
		t.Fatalf("restored revision: %+v, %v", restored, err)
	}
	check(original, restored)
	const next = original + "继续协作\r\n"
	edit(next)
	check(next, record("editor"))
}

func TestRevisionCoalescesLineEndingChangesWithoutLosingOriginalBytes(t *testing.T) {
	s, pages, _ := newRevisionTestServiceWithWindow(t, time.Hour)
	id := createRevisionTestPage(t, pages, "Page", "page", "initial\n")
	target, _, err := s.RecordContentUpdate(id, "alice", "")
	if err != nil {
		t.Fatal(err)
	}
	save := func(body string) *Revision {
		t.Helper()
		if err := pages.UpdateNode(tree.UpdateNodeInput{
			UserID: "bob", ID: id, Title: "Page", Slug: "page", Content: &body, ExpectedVersion: tree.VersionUnchecked,
		}); err != nil {
			t.Fatal(err)
		}
		rev, changed, err := s.RecordContentUpdate(id, "bob", "")
		if err != nil || !changed {
			t.Fatalf("line ending change was ignored: %v", err)
		}
		return rev
	}
	before := save("same\ntext\n")
	seen := RestoreBaseline{Version: before.PageUpdatedAt.Format(time.RFC3339Nano), LatestRevisionID: before.ID, AssetManifestHash: before.AssetManifestHash}
	after := save("same\r\ntext\r\n")
	if before.ID != after.ID || before.ContentHash == after.ContentHash {
		t.Fatal("coalescing should reuse only the revision ID")
	}
	snapshot, err := s.GetRevisionSnapshot(id, after.ID)
	if err != nil || snapshot.Content != "same\r\ntext\r\n" {
		t.Fatalf("coalesced snapshot: %+v, %v", snapshot, err)
	}
	lock := pages.ContentLock()
	lock.Lock()
	defer lock.Unlock()
	if err := s.RestoreRevisionIfCurrent(id, target.ID, "alice", seen); !errors.Is(err, tree.ErrVersionConflict) {
		t.Fatalf("stale coalesced baseline restored over new content: %v", err)
	}
}
