package wiki

import (
	"fmt"
	"os"
	"path/filepath"
	"testing"

	"github.com/perber/wiki/internal/test_utils"
)

// A Markdown file skipped while building the tree is invisible to WalkNodes.
// Both bootstrap and the admin's full resync must still report it, without
// counting deliberately ignored documents or disclosing the offending path.
func TestWiki_SearchRebuild_PartialThenRetry(t *testing.T) {
	dir := t.TempDir()
	const body = "# Readable\nrebuildtoken\n"
	for n := range 99 {
		test_utils.WriteFile(t, dir, fmt.Sprintf("root/doc-%d.md", n), body)
	}
	test_utils.WriteFile(t, dir, "root/.leafwikiignore", "ignored.md")
	const broken = "---\nleafwiki_id: {unclosed\n---\nrebuildtoken\n"
	test_utils.WriteFile(t, dir, "root/ignored.md", broken)
	test_utils.WriteFile(t, dir, "root/private-document.md", broken)
	w, err := newWikiOnDir(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer test_utils.WrapCloseWithErrorCheck(w.Close, t)

	check := func(indexed, failed int) {
		t.Helper()
		w.reloadWG.Wait()
		s := w.status.Snapshot()
		if s.Active || s.Aborted || s.FinishedAt.IsZero() || s.Indexed != indexed || s.Failed != failed {
			t.Fatalf("unexpected indexing status: %+v", s)
		}
		if s.IsFailed() != (failed > 0) || s.IsReady() != (failed == 0) {
			t.Fatalf("inconsistent readiness: %+v", s)
		}
		result, err := w.searchIndex.Search(t.Context(), "rebuildtoken", nil, 0, 10)
		if err != nil || result.Count != indexed {
			t.Fatalf("search = %+v, %v; want %d hits", result, err, indexed)
		}
	}
	check(99, 1)
	w.TriggerResyncAsync()
	check(99, 1)
	job := w.ResyncStatus()
	if !job.Done || job.Running || job.Phase != "search" || job.Indexed != 99 || job.Failed != 1 || job.Error != "search index incomplete: 99 indexed, 1 failed" {
		t.Fatalf("unexpected partial resync response: %+v", job)
	}

	test_utils.WriteFile(t, dir, "root/private-document.md", body)
	w.TriggerResyncAsync()
	check(100, 0)
	if job := w.ResyncStatus(); !job.Done || job.Error != "" || job.Failed != 0 {
		t.Fatalf("failed status persisted after successful retry: %+v", job)
	}
}

func TestWiki_SearchRebuild_AbortedThenRetry(t *testing.T) {
	w := createWikiTestInstance(t)
	defer test_utils.WrapCloseWithErrorCheck(w.Close, t)
	w.reloadWG.Wait()
	// Two entries have the same slug. The raw reconstruction error contains
	// absolute paths. Only the phase and a safe summary should reach the UI.
	conflict := test_utils.WriteFile(t, w.GetStorageDir(), "root/conflict.md", "# Page")
	test_utils.WriteFile(t, w.GetStorageDir(), "root/conflict/index.md", "# Section")
	w.TriggerResyncAsync()
	w.reloadWG.Wait()
	if job := w.ResyncStatus(); !job.Done || job.Error != "tree reconstruction failed" {
		t.Fatalf("unexpected reconstruction error: %+v", job)
	}
	if s := w.status.Snapshot(); !s.Aborted || !s.IsFailed() || s.IsReady() || s.Failed != 0 || s.Indexed != 0 {
		t.Fatalf("interrupted run should not invent page counts: %+v", s)
	}
	if err := os.Rename(conflict, filepath.Join(w.GetStorageDir(), "root", "renamed.md")); err != nil {
		t.Fatal(err)
	}
	w.TriggerResyncAsync()
	w.reloadWG.Wait()
	if s := w.status.Snapshot(); !s.IsReady() || s.Aborted || s.IsFailed() {
		t.Fatalf("retry should clear the aborted state: %+v", s)
	}
}
