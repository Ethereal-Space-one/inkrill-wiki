package pages_test

import (
	"context"
	"errors"
	"log/slog"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/perber/wiki/internal/core/markdown"
	"github.com/perber/wiki/internal/core/revision"
	"github.com/perber/wiki/internal/core/tree"
	"github.com/perber/wiki/internal/wiki/pages"
	"github.com/perber/wiki/internal/wiki/revisions"
)

func newCollaborationPage(t *testing.T) (*testDeps, *pages.CollaborationPages, pages.CollaborationPage) {
	t.Helper()
	d := newTestDeps(t)
	create := pages.NewCreatePageUseCase(d.tree, d.slug, d.orchestrator(), slog.Default(), nil)
	update := pages.NewUpdatePageUseCase(d.tree, d.slug, d.orchestrator(), slog.Default(), nil).
		CollaborationPages(func() (string, error) { return "test-generation", nil }, nil)
	created, err := create.Execute(t.Context(), pages.CreatePageInput{
		UserID: "owner", Title: "文档", Slug: "doc", Kind: pageKind(),
	})
	if err != nil {
		t.Fatal(err)
	}
	doc, err := update.ReadCollaborationPage(created.Page.ID)
	if err != nil || doc.Version == "" || doc.PageVersion != created.Page.Version() ||
		doc.Content != created.Page.Content || doc.Path != "/doc" || doc.Slug != "doc" || doc.Title != "文档" {
		t.Fatalf("read collaboration page: %+v, %v", doc, err)
	}
	return d, update, doc
}

func TestCollaborationPreservesOriginalNewlines(t *testing.T) {
	d, update, doc := newCollaborationPage(t)
	raw, err := d.tree.ReadPageRaw(doc.ID)
	if err != nil {
		t.Fatal(err)
	}
	const body = "first\r\n\r\n~~~mermaid\r\ngraph LR\nA-->B\r\n~~~\r\n\r\nlast\r\n"
	header := "\ufeff" + strings.ReplaceAll(strings.TrimSuffix(raw, markdown.OriginalBody(raw)), "\n", "\r\n")
	file := filepath.Join(d.storageDir, "root", "doc.md")
	if err := os.WriteFile(file, []byte(header+body), 0o644); err != nil {
		t.Fatal(err)
	}
	before, err := update.ReadCollaborationPage(doc.ID)
	if err != nil || before.Content != body {
		t.Fatalf("original body: %q %v", before.Content, err)
	}
	changed := strings.Replace(body, "last", "edited", 1)
	saved, err := update.SaveCollaborationPage(t.Context(), "editor", doc.ID, before.Version, changed)
	if err != nil || saved.Content != changed {
		t.Fatalf("saved body: %q %v", saved.Content, err)
	}
	disk, err := os.ReadFile(file)
	if err != nil || !strings.HasPrefix(string(disk), "\ufeff---\r\n") || !strings.HasSuffix(string(disk), "---\r\n"+changed) {
		t.Fatalf("on disk: %q %v", disk, err)
	}
}

func TestCollaborationBodyPreservesMetadataAssetsAndHistory(t *testing.T) {
	d, update, doc := newCollaborationPage(t)
	raw, err := d.tree.ReadPageRaw(doc.ID)
	if err != nil {
		t.Fatal(err)
	}
	const extras = "# authored metadata\ntags: [project, draft]\ncustom:\n  flags: [true, false]\n  code: '007'\n  notes: |\n    first\n    ---\n    last\n"
	raw = strings.Replace(raw, "---\n", "---\n"+extras, 1)
	file := filepath.Join(d.storageDir, "root", "doc.md")
	if err := os.WriteFile(file, []byte(raw), 0o644); err != nil {
		t.Fatal(err)
	}
	original, _, _, err := markdown.ParseFrontmatter(raw)
	if err != nil {
		t.Fatal(err)
	}
	asset := filepath.Join(d.assets.GetAssetsDir(), doc.ID, "file.txt")
	if err := os.MkdirAll(filepath.Dir(asset), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(asset, []byte("payload"), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, _, err := d.revision.RecordAssetChange(doc.ID, "owner", ""); err != nil {
		t.Fatal(err)
	}
	before, err := update.ReadCollaborationPage(doc.ID)
	if err != nil || before.Version == doc.Version || before.PageVersion != doc.PageVersion || before.Content != doc.Content {
		t.Fatalf("metadata changed only on disk: %+v, %v", before, err)
	}
	if _, err := update.SaveCollaborationPage(t.Context(), "editor", doc.ID, doc.Version, "stale"); !errors.Is(err, pages.ErrCollaborationConflict) {
		t.Fatalf("stale metadata: %v", err)
	}
	// Pasted YAML at the start of the editor must remain ordinary body text.
	const body = "---\nleafwiki_title: forged\ntags: []\n---\n# 协作\n[Next](/target)\n"
	saved, err := update.SaveCollaborationPage(t.Context(), "editor", before.ID, before.Version, body)
	if err != nil || saved.Content != body || saved.Version == before.Version || saved.PageVersion == before.PageVersion ||
		saved.Title != before.Title || saved.Slug != before.Slug || saved.Path != before.Path {
		t.Fatalf("save: %+v, %v", saved, err)
	}
	fileBytes, err := os.ReadFile(file)
	if err != nil {
		t.Fatal(err)
	}
	fm, content, _, err := markdown.ParseFrontmatter(string(fileBytes))
	if err != nil || content != body || fm.LeafWikiTitle != doc.Title || fm.LeafWikiID != doc.ID ||
		fm.LeafWikiCreatorID != "owner" || fm.LeafWikiLastAuthorID != "editor" || fm.LeafWikiUpdatedAt != saved.PageVersion ||
		!reflect.DeepEqual(fm.ExtraFields, original.ExtraFields) || !strings.Contains(string(fileBytes), "# authored metadata") {
		t.Fatalf("metadata or content changed: %s, %v", fileBytes, err)
	}
	if data, err := os.ReadFile(asset); err != nil || string(data) != "payload" {
		t.Fatalf("asset: %q, %v", data, err)
	}
	outgoing, err := d.links.GetOutgoingLinksForPage(doc.ID)
	if err != nil || outgoing.Count != 1 || outgoing.Outgoings[0].ToPath != "/target" {
		t.Fatalf("link index: %+v, %v", outgoing, err)
	}
	unchanged, err := update.SaveCollaborationPage(t.Context(), "other", doc.ID, saved.Version, body)
	if err != nil || unchanged != saved {
		t.Fatalf("same body changed state: %+v, %v", unchanged, err)
	}
	revs, err := d.revision.ListRevisions(doc.ID)
	if err != nil || len(revs) != 3 {
		t.Fatalf("want create + asset + one content revision: %v, %v", revs, err)
	}
	latest, err := d.revision.GetLatestRevision(doc.ID)
	if err != nil || latest.Type != revision.RevisionTypeContentUpdate || latest.AuthorID != "editor" || latest.LastAuthorID != "editor" {
		t.Fatalf("revision attribution: %+v, %v", latest, err)
	}
	snapshot, err := d.revision.GetRevisionSnapshot(doc.ID, latest.ID)
	if err != nil || snapshot.Content != body || len(snapshot.Assets) != 1 || snapshot.Assets[0].Name != "file.txt" {
		t.Fatalf("snapshot: %+v, %v", snapshot, err)
	}
}

func TestCollaborationRejectsDiskChangesBeforeReplacement(t *testing.T) {
	d, update, doc := newCollaborationPage(t)
	before, err := d.tree.ReadPageRaw(doc.ID)
	if err != nil {
		t.Fatal(err)
	}
	external := before + "external edit\n"
	file := filepath.Join(d.storageDir, "root", "doc.md")
	if err := os.WriteFile(file, []byte(external), 0o644); err != nil {
		t.Fatal(err)
	}
	fresh, err := update.ReadCollaborationPage(doc.ID)
	if err != nil || fresh.PageVersion != doc.PageVersion || fresh.Version == doc.Version || fresh.Content != doc.Content+"external edit\n" {
		t.Fatalf("fresh disk read: %+v, %v", fresh, err)
	}
	for _, version := range []string{doc.Version, doc.PageVersion, "", tree.VersionUnchecked} {
		if _, err := update.SaveCollaborationPage(t.Context(), "editor", doc.ID, version, "lost"); !errors.Is(err, pages.ErrCollaborationConflict) {
			t.Fatalf("unexpected error for %q: %v", version, err)
		}
	}
	// Simulate a disk change between the use case's read and the final rename.
	newBody := "late write"
	err = d.tree.UpdateNode(tree.UpdateNodeInput{
		ID: doc.ID, UserID: "editor", Title: doc.Title, Slug: doc.Slug, Content: &newBody,
		ExpectedVersion: doc.PageVersion, ExpectedRawContent: &before,
	})
	if !errors.Is(err, tree.ErrVersionConflict) {
		t.Fatalf("unprotected replacement: %v", err)
	}
	if got, err := update.ReadCollaborationPage(doc.ID); err != nil || got != fresh {
		t.Fatalf("stale write altered disk or tree: %+v, %v", got, err)
	}
	if revs, err := d.revision.ListRevisions(doc.ID); err != nil || len(revs) != 1 {
		t.Fatalf("conflict created history: %v, %v", revs, err)
	}
}

func TestCollaborationAndRegularEditsInvalidateEachOther(t *testing.T) {
	d, update, doc := newCollaborationPage(t)
	regular := pages.UpdatePageInput{ID: doc.ID, UserID: "owner", Title: "Renamed", Slug: doc.Slug, Version: doc.PageVersion}
	if _, err := update.Execute(t.Context(), regular); err != nil {
		t.Fatal(err)
	}
	if _, err := update.SaveCollaborationPage(t.Context(), "editor", doc.ID, doc.Version, "stale"); !errors.Is(err, pages.ErrCollaborationConflict) {
		t.Fatalf("overwrote regular edit: %v", err)
	}
	fresh, err := update.ReadCollaborationPage(doc.ID)
	if err != nil || fresh.Title != regular.Title {
		t.Fatalf("renamed page: %+v, %v", fresh, err)
	}
	saved, err := update.SaveCollaborationPage(t.Context(), "editor", doc.ID, fresh.Version, "")
	if err != nil || saved.Content != "" || saved.Title != regular.Title {
		t.Fatalf("empty-body save: %+v, %v", saved, err)
	}
	regular.Version = fresh.PageVersion
	if _, err := update.Execute(t.Context(), regular); !errors.Is(err, tree.ErrVersionConflict) {
		t.Fatalf("overwrote collaboration edit: %v", err)
	}
	latest, err := d.revision.GetLatestRevision(doc.ID)
	if err != nil || latest.AuthorID != "editor" {
		t.Fatalf("latest revision: %+v, %v", latest, err)
	}
}

func TestCollaborationConcurrentSaveOnlyOneWins(t *testing.T) {
	d, update, doc := newCollaborationPage(t)
	results := make(chan error, 2)
	start := make(chan struct{})
	for _, editor := range []string{"alice", "bob"} {
		go func() {
			<-start
			_, err := update.SaveCollaborationPage(t.Context(), editor, doc.ID, doc.Version, editor)
			results <- err
		}()
	}
	close(start)
	first, second := <-results, <-results
	if first != nil {
		first, second = second, first
	}
	if first != nil || !errors.Is(second, pages.ErrCollaborationConflict) {
		t.Fatalf("expected one save and one conflict: %v, %v", first, second)
	}
	page, err := d.tree.GetPage(doc.ID)
	if err != nil || page.Metadata.LastAuthorID != page.Content {
		t.Fatalf("winner: %+v, %v", page, err)
	}
	if revs, err := d.revision.ListRevisions(doc.ID); err != nil || len(revs) != 2 {
		t.Fatalf("expected only one new revision: %v, %v", revs, err)
	}
}

func TestCollaborationRestoreInvalidatesOpenSessionAndAllowsResuming(t *testing.T) {
	d, update, doc := newCollaborationPage(t)
	first, err := update.SaveCollaborationPage(t.Context(), "alice", doc.ID, doc.Version, "# 初稿\n")
	if err != nil {
		t.Fatal(err)
	}
	target, err := d.revision.GetLatestRevision(doc.ID)
	if err != nil {
		t.Fatal(err)
	}
	second, err := update.SaveCollaborationPage(t.Context(), "bob", doc.ID, first.Version, "# 修订\n")
	if err != nil {
		t.Fatal(err)
	}
	latest, err := d.revision.GetLatestRevision(doc.ID)
	if err != nil {
		t.Fatal(err)
	}
	diff, err := d.revision.CompareRevisionSnapshots(doc.ID, target.ID, latest.ID)
	if err != nil || !diff.ContentChanged || diff.Base.Content != first.Content || diff.Target.Content != second.Content {
		t.Fatalf("revision comparison: %+v, %v", diff, err)
	}
	restore := revisions.NewRestoreRevisionUseCase(d.revision, d.tree, d.orchestrator(), slog.Default(), nil)
	_, err = restore.Execute(t.Context(), revisions.RestoreRevisionInput{
		UserID: "owner", PageID: doc.ID, RevisionID: target.ID,
		Baseline: revision.RestoreBaseline{
			Version: second.PageVersion, LatestRevisionID: latest.ID, AssetManifestHash: latest.AssetManifestHash,
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := update.SaveCollaborationPage(t.Context(), "bob", doc.ID, second.Version, "stale"); !errors.Is(err, pages.ErrCollaborationConflict) {
		t.Fatalf("stale editor overwrote restore: %v", err)
	}
	restored, err := update.ReadCollaborationPage(doc.ID)
	if err != nil || restored.Content != first.Content || restored.Version == first.Version {
		t.Fatalf("restored snapshot: %+v, %v", restored, err)
	}
	next, err := update.SaveCollaborationPage(t.Context(), "alice", doc.ID, restored.Version, restored.Content+"继续编辑")
	if err != nil || next.Content != first.Content+"继续编辑" {
		t.Fatalf("resumed editing: %+v, %v", next, err)
	}
}

func TestCollaborationRequiresPageAndActiveEditor(t *testing.T) {
	d, update, doc := newCollaborationPage(t)
	if _, err := update.ReadCollaborationPage("missing"); !errors.Is(err, tree.ErrPageNotFound) {
		t.Fatalf("missing page: %v", err)
	}
	if _, err := update.SaveCollaborationPage(t.Context(), " ", doc.ID, doc.Version, "bad"); err == nil {
		t.Fatal("anonymous save succeeded")
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err := update.SaveCollaborationPage(ctx, "editor", doc.ID, doc.Version, "bad"); !errors.Is(err, context.Canceled) {
		t.Fatalf("canceled save: %v", err)
	}
	if err := d.tree.ConvertNode("owner", doc.ID, tree.NodeKindSection, doc.PageVersion); err != nil {
		t.Fatal(err)
	}
	if _, err := update.ReadCollaborationPage(doc.ID); !errors.Is(err, pages.ErrCollaborationUnsupported) {
		t.Fatalf("read section: %v", err)
	}
	if _, err := update.SaveCollaborationPage(t.Context(), "editor", doc.ID, doc.Version, "bad"); !errors.Is(err, pages.ErrCollaborationUnsupported) {
		t.Fatalf("save section: %v", err)
	}
}

func TestCollaborationWarnsOnlyOnPUTWhenRevisionWriteFails(t *testing.T) {
	f := setupLive(t)
	// Block only the test page's content blob directory. Its live Markdown
	// file and the revision index stay available throughout the save.
	blobs := filepath.Join(f.storageDir, ".leafwiki", "blobs", "content", f.page.ID)
	if err := os.Rename(blobs, blobs+".saved"); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(blobs, []byte("blocked"), 0o600); err != nil {
		t.Fatal(err)
	}
	editor := liveHeaders(f.editor)
	body := f.writeBody(f.editor.User.ID, uuid.NewString())
	saved := f.request(t, editor, body, 200).Page
	if !saved.RevisionFailed || saved.Version == f.page.Version || saved.Content == f.page.Content {
		t.Fatalf("expected committed body and revision warning: %+v", saved)
	}
	f.request(t, editor, body, 409)
	fresh := f.request(t, editor, "", 200).Page
	if fresh.RevisionFailed || fresh.Content != saved.Content || fresh.Version != saved.Version {
		t.Fatalf("warning leaked to fresh snapshot or body was lost: %+v", fresh)
	}
	if history, err := f.revision.ListRevisions(f.page.ID); err != nil || len(history) != 1 {
		t.Fatalf("expected only the creation revision: %v, %v", history, err)
	}
	if err := os.Remove(blobs); err != nil {
		t.Fatal(err)
	}
	if err := os.Rename(blobs+".saved", blobs); err != nil {
		t.Fatal(err)
	}
	next, err := f.update.SaveCollaborationPage(t.Context(), f.editor.User.ID, fresh.ID, fresh.Version, fresh.Content+" continued")
	if err != nil || next.RevisionFailed {
		t.Fatalf("could not resume saving: %+v, %v", next, err)
	}
	latest, err := f.revision.GetLatestRevision(f.page.ID)
	if err != nil || latest.AuthorID != f.editor.User.ID {
		t.Fatalf("expected history to resume: %+v, %v", latest, err)
	}
}
