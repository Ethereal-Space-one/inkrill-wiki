package revision

import (
	"errors"
	"testing"
	"time"

	"github.com/perber/wiki/internal/core/markdown"
	"github.com/perber/wiki/internal/core/tree"
)

func TestRestoreRevisionIfCurrent_RejectsCoalescedEdit(t *testing.T) {
	s, pages, _ := newRevisionTestServiceWithWindow(t, time.Hour)
	id := createRevisionTestPage(t, pages, "Page", "page", "A")
	target, _, err := s.RecordContentUpdate(id, "alice", "")
	if err != nil {
		t.Fatal(err)
	}
	save := func(body string) *Revision {
		t.Helper()
		if err := pages.UpdateNode(tree.UpdateNodeInput{UserID: "bob", ID: id, Title: "Page", Slug: "page", Content: &body, ExpectedVersion: tree.VersionUnchecked}); err != nil {
			t.Fatal(err)
		}
		rev, _, err := s.RecordContentUpdate(id, "bob", "")
		if err != nil {
			t.Fatal(err)
		}
		return rev
	}
	b := save("B")
	page, err := pages.GetPage(id)
	if err != nil {
		t.Fatal(err)
	}
	seen := RestoreBaseline{Version: page.Version(), LatestRevisionID: b.ID, AssetManifestHash: b.AssetManifestHash}
	c := save("C")
	if c.ID != b.ID || c.AssetManifestHash != b.AssetManifestHash {
		t.Fatal("expected the newer edit to reuse the latest revision ID and manifest")
	}
	lock := pages.ContentLock()
	lock.Lock()
	defer lock.Unlock()
	if err := s.RestoreRevisionIfCurrent(id, target.ID, "alice", seen); !errors.Is(err, tree.ErrVersionConflict) {
		t.Fatalf("stale restore after coalescing: %v", err)
	}
	if live, err := pages.GetPage(id); err != nil || live.Content != "C" {
		t.Fatalf("live page: %+v %v", live, err)
	}
}

func TestRestoreRevisionIfCurrent_LegacyHistoryPreservesProperties(t *testing.T) {
	s, pages, _ := newRevisionTestService(t)
	id := createRevisionTestPage(t, pages, "Page", "page", "legacy")
	legacyRevision := func(author string) *Revision {
		t.Helper()
		rev, _, err := s.RecordContentUpdate(id, author, "")
		if err != nil {
			t.Fatal(err)
		}
		// Emulate an imported history that predates custom fields and asset manifests.
		rev.ExtraFrontmatter, rev.ExtraFrontmatterHash, rev.AssetManifestHash = nil, "", ""
		if err := s.store.UpdateRevision(rev); err != nil {
			t.Fatal(err)
		}
		return rev
	}
	target := legacyRevision("alice")
	raw := "---\nowner: bob\n---\ncurrent"
	if err := pages.UpdateNode(tree.UpdateNodeInput{UserID: "bob", ID: id, Title: "Page", Slug: "page", Content: &raw, PreserveFrontmatter: true, ExpectedVersion: tree.VersionUnchecked}); err != nil {
		t.Fatal(err)
	}
	latest := legacyRevision("bob")
	live, err := pages.GetPage(id)
	if err != nil {
		t.Fatal(err)
	}
	lock := pages.ContentLock()
	lock.Lock()
	defer lock.Unlock()
	seen := RestoreBaseline{Version: live.Version(), LatestRevisionID: latest.ID, AssetManifestHash: latest.AssetManifestHash}
	if err := s.RestoreRevisionIfCurrent(id, target.ID, "alice", seen); err != nil {
		t.Fatal(err)
	}
	raw, err = pages.ReadPageRaw(id)
	if err != nil {
		t.Fatal(err)
	}
	fm, body, has, err := markdown.ParseFrontmatter(raw)
	if err != nil || !has || fm.ExtraFields["owner"] != "bob" || body != "legacy" {
		t.Fatalf("legacy restore: %q %v", raw, err)
	}
}

func TestResetCaches_DropsObsoleteButReadableManifest(t *testing.T) {
	s, pages, dir := newRevisionTestService(t)
	id := createRevisionTestPage(t, pages, "Page", "page", "A")
	first, _, err := s.RecordContentUpdate(id, "author", "")
	if err != nil {
		t.Fatal(err)
	}
	writeLiveAsset(t, dir, id, "a.txt", "replacement")
	// Simulate a site replacement writing new history behind the live service.
	replaced, _, err := NewService(dir, pages, nil).RecordAssetChange(id, "author", "")
	if err != nil || replaced.AssetManifestHash == first.AssetManifestHash {
		t.Fatalf("test setup: %#v %v", replaced, err)
	}
	s.ResetCaches()
	got, err := s.resolveAssetManifestHash(id, replaced)
	if err != nil || got != replaced.AssetManifestHash {
		t.Fatalf("resolved obsolete manifest %q, want %q: %v", got, replaced.AssetManifestHash, err)
	}
}
