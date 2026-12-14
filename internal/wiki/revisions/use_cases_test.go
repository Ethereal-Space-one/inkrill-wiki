package revisions_test

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/perber/wiki/internal/core/assets"
	"github.com/perber/wiki/internal/core/markdown"
	"github.com/perber/wiki/internal/core/revision"
	"github.com/perber/wiki/internal/core/tree"
	"github.com/perber/wiki/internal/links"
	wikipages "github.com/perber/wiki/internal/wiki/pages"
	"github.com/perber/wiki/internal/wiki/pagesave"
	wikirevisions "github.com/perber/wiki/internal/wiki/revisions"
)

type testDeps struct {
	storageDir string
	tree       *tree.TreeService
	slug       *tree.SlugService
	revision   *revision.Service
	links      *links.LinkService
	assets     *assets.AssetService
}

func newTestDeps(t *testing.T) *testDeps {
	t.Helper()
	storageDir := t.TempDir()

	slugService := tree.NewSlugService(nil)
	treeService := tree.NewTreeService(storageDir, slugService)
	if err := treeService.LoadTree(); err != nil {
		t.Fatalf("failed to load tree: %v", err)
	}

	assetService := assets.NewAssetService(storageDir, slugService)

	linksStore, err := links.NewLinksStore(storageDir)
	if err != nil {
		t.Fatalf("failed to create links store: %v", err)
	}
	linkService := links.NewLinkService(storageDir, treeService, linksStore)
	t.Cleanup(func() {
		if err := linkService.Close(); err != nil {
			t.Errorf("failed to close link service: %v", err)
		}
	})

	revService := revision.NewService(storageDir, treeService, nil, revision.ServiceOptions{})

	return &testDeps{
		storageDir: storageDir,
		tree:       treeService,
		slug:       slugService,
		revision:   revService,
		links:      linkService,
		assets:     assetService,
	}
}

func newTestOrchestrator(d *testDeps) *pagesave.PageSaveOrchestrator {
	return pagesave.NewPageSaveOrchestrator(nil,
		pagesave.NewLinkIndexSideEffect(d.links, nil, nil),
		pagesave.NewRevisionSideEffect(d.revision, nil, nil),
	)
}

func pageKind() *tree.NodeKind {
	k := tree.NodeKindPage
	return &k
}

func sectionKind() *tree.NodeKind {
	k := tree.NodeKindSection
	return &k
}

func currentRestoreBaseline(t *testing.T, d *testDeps, id string) revision.RestoreBaseline {
	t.Helper()
	page, err := d.tree.GetPage(id)
	if err != nil {
		t.Fatal(err)
	}
	latest, err := d.revision.GetLatestRevision(id)
	if err != nil || latest == nil {
		t.Fatalf("missing latest revision: %v", err)
	}
	return revision.RestoreBaseline{Version: page.Version(), LatestRevisionID: latest.ID, AssetManifestHash: latest.AssetManifestHash}
}

func TestRestoreRevisionUseCase_RestoresAssetsAndStructure(t *testing.T) {
	deps := newTestDeps(t)
	createUC := wikipages.NewCreatePageUseCase(deps.tree, deps.slug, newTestOrchestrator(deps), nil, nil)
	updateUC := wikipages.NewUpdatePageUseCase(deps.tree, deps.slug, newTestOrchestrator(deps), nil, nil)
	moveUC := wikipages.NewMovePageUseCase(deps.tree, newTestOrchestrator(deps), nil, nil)
	restoreUC := wikirevisions.NewRestoreRevisionUseCase(deps.revision, deps.tree, newTestOrchestrator(deps), nil, nil)

	docs, err := createUC.Execute(context.Background(), wikipages.CreatePageInput{
		UserID: "system", Title: "Docs", Slug: "docs", Kind: sectionKind(),
	})
	if err != nil {
		t.Fatalf("CreatePage(docs) failed: %v", err)
	}
	archive, err := createUC.Execute(context.Background(), wikipages.CreatePageInput{
		UserID: "system", Title: "Archive", Slug: "archive", Kind: sectionKind(),
	})
	if err != nil {
		t.Fatalf("CreatePage(archive) failed: %v", err)
	}
	page, err := createUC.Execute(context.Background(), wikipages.CreatePageInput{
		UserID: "system", ParentID: &docs.Page.ID, Title: "Original", Slug: "original", Kind: pageKind(),
	})
	if err != nil {
		t.Fatalf("CreatePage(page) failed: %v", err)
	}

	originalContent := "first version"
	pageOut, err := updateUC.Execute(context.Background(), wikipages.UpdatePageInput{
		UserID: "system", ID: page.Page.ID, Version: page.Page.Version(), Title: "Original", Slug: "original", Content: &originalContent, Kind: pageKind(),
	})
	if err != nil {
		t.Fatalf("UpdatePage(original) failed: %v", err)
	}

	assetDir := filepath.Join(deps.assets.GetAssetsDir(), pageOut.Page.ID)
	if err := os.MkdirAll(assetDir, 0o755); err != nil {
		t.Fatalf("MkdirAll(assetDir) failed: %v", err)
	}
	if err := os.WriteFile(filepath.Join(assetDir, "old.txt"), []byte("old-asset"), 0o644); err != nil {
		t.Fatalf("WriteFile(old asset) failed: %v", err)
	}
	if _, _, err := deps.revision.RecordAssetChange(pageOut.Page.ID, "system", ""); err != nil {
		t.Fatalf("RecordAssetChange failed: %v", err)
	}

	originalRevision, err := deps.revision.GetLatestRevision(pageOut.Page.ID)
	if err != nil || originalRevision == nil {
		t.Fatalf("GetLatestRevision(original) failed: %#v %v", originalRevision, err)
	}

	changedContent := "second version"
	pageOut, err = updateUC.Execute(context.Background(), wikipages.UpdatePageInput{
		UserID: "system", ID: pageOut.Page.ID, Version: pageOut.Page.Version(), Title: "Changed", Slug: "changed", Content: &changedContent, Kind: pageKind(),
	})
	if err != nil {
		t.Fatalf("UpdatePage(changed) failed: %v", err)
	}
	if err := moveUC.Execute(context.Background(), wikipages.MovePageInput{
		UserID: "system", ID: pageOut.Page.ID, Version: pageOut.Page.Version(), ParentID: archive.Page.ID,
	}); err != nil {
		t.Fatalf("MovePage failed: %v", err)
	}
	if err := os.Remove(filepath.Join(assetDir, "old.txt")); err != nil {
		t.Fatalf("Remove(old asset) failed: %v", err)
	}
	if err := os.WriteFile(filepath.Join(assetDir, "new.txt"), []byte("new-asset"), 0o644); err != nil {
		t.Fatalf("WriteFile(new asset) failed: %v", err)
	}
	if _, _, err := deps.revision.RecordAssetChange(pageOut.Page.ID, "system", ""); err != nil {
		t.Fatalf("RecordAssetChange failed: %v", err)
	}

	restored, err := restoreUC.Execute(context.Background(), wikirevisions.RestoreRevisionInput{
		UserID: "system", PageID: pageOut.Page.ID, RevisionID: originalRevision.ID, Baseline: currentRestoreBaseline(t, deps, pageOut.Page.ID),
	})
	if err != nil {
		t.Fatalf("RestoreRevision failed: %v", err)
	}
	if restored.Page.Title != "Original" || restored.Page.Slug != "changed" {
		t.Fatalf("restored identity = (%q,%q)", restored.Page.Title, restored.Page.Slug)
	}
	if restored.Page.CalculatePath() != "/archive/changed" {
		t.Fatalf("restored path = %q", restored.Page.CalculatePath())
	}
	if restored.Page.Content != originalContent {
		t.Fatalf("restored content = %q", restored.Page.Content)
	}

	oldAsset, err := os.ReadFile(filepath.Join(assetDir, "old.txt"))
	if err != nil {
		t.Fatalf("ReadFile(old asset) failed: %v", err)
	}
	if string(oldAsset) != "old-asset" {
		t.Fatalf("old asset = %q", string(oldAsset))
	}
	if _, err := os.Stat(filepath.Join(assetDir, "new.txt")); !os.IsNotExist(err) {
		t.Fatalf("expected new asset to be removed, got %v", err)
	}
}

func TestMetadataOnlySaveCreatesRestorableRevision(t *testing.T) {
	deps := newTestDeps(t)
	ctx := context.Background()
	orchestrator := newTestOrchestrator(deps)
	create := wikipages.NewCreatePageUseCase(deps.tree, deps.slug, orchestrator, nil, nil)
	update := wikipages.NewUpdatePageUseCase(deps.tree, deps.slug, orchestrator, nil, nil)
	restore := wikirevisions.NewRestoreRevisionUseCase(deps.revision, deps.tree, orchestrator, nil, nil)

	out, err := create.Execute(ctx, wikipages.CreatePageInput{
		UserID: "author", Title: "History", Slug: "history", Kind: pageKind(),
	})
	if err != nil {
		t.Fatal(err)
	}
	page := out.Page
	body := "# Body\n"
	save, err := update.Execute(ctx, wikipages.UpdatePageInput{
		UserID: "author", ID: page.ID, Version: page.Version(), Title: page.Title, Slug: page.Slug, Content: &body,
	})
	if err != nil {
		t.Fatal(err)
	}
	baseline, err := deps.revision.GetLatestRevision(page.ID)
	if err != nil || baseline == nil || !baseline.HasCapturedFrontmatter() {
		t.Fatalf("expected an explicit, empty frontmatter baseline: %#v, %v", baseline, err)
	}

	input := wikipages.UpdatePageInput{
		UserID: "author", ID: page.ID, Version: save.Page.Version(), Title: page.Title, Slug: page.Slug,
		Tags: []string{"handbook"}, Properties: map[string]string{"owner": "team"},
	}
	withMetadata, err := update.Execute(ctx, input)
	if err != nil {
		t.Fatal(err)
	}
	metadata, err := deps.revision.GetLatestRevision(page.ID)
	if err != nil || metadata == nil || metadata.ID == baseline.ID || metadata.ExtraFrontmatter["owner"] != "team" || metadata.ExtraFrontmatter["tags"] == nil {
		t.Fatalf("expected a metadata revision: %#v, %v", metadata, err)
	}
	if withMetadata.Page.Content != body || metadata.ContentHash != baseline.ContentHash {
		t.Fatal("metadata-only save changed the body")
	}
	input.Version = withMetadata.Page.Version()
	unchanged, err := update.Execute(ctx, input)
	if err != nil {
		t.Fatal(err)
	}
	latest, err := deps.revision.GetLatestRevision(page.ID)
	if err != nil || latest == nil || latest.ID != metadata.ID {
		t.Fatalf("unchanged metadata generated a new revision: %#v, %v", latest, err)
	}

	raw, err := markdown.BuildMarkdownWithExtraFrontmatter(
		map[string]interface{}{"custom": map[string]interface{}{"priority": 7}}, body,
	)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := update.Execute(ctx, wikipages.UpdatePageInput{
		UserID: "author", ID: page.ID, Version: unchanged.Page.Version(), Title: page.Title, Slug: page.Slug,
		Content: &raw, PreserveFrontmatter: true,
	}); err != nil {
		t.Fatal(err)
	}
	custom, err := deps.revision.GetLatestRevision(page.ID)
	if err != nil || custom == nil || custom.ID == metadata.ID || custom.ExtraFrontmatter["custom"] == nil || custom.ContentHash != baseline.ContentHash {
		t.Fatalf("expected a custom-frontmatter-only revision: %#v, %v", custom, err)
	}

	testRestore := func(revisionID string) *tree.Page {
		t.Helper()
		out, err := restore.Execute(ctx, wikirevisions.RestoreRevisionInput{
			UserID: "restorer", PageID: page.ID, RevisionID: revisionID, Baseline: currentRestoreBaseline(t, deps, page.ID),
		})
		if err != nil {
			t.Fatal(err)
		}
		if out.Page.Content != body {
			t.Fatalf("restore changed body: %q", out.Page.Content)
		}
		return out.Page
	}
	if got := testRestore(baseline.ID); got.RawContent == "" || strings.Contains(got.RawContent, "owner:") || strings.Contains(got.RawContent, "tags:") {
		t.Fatalf("restore to clean frontmatter left later metadata: %q", got.RawContent)
	}
	if got := testRestore(metadata.ID); !strings.Contains(got.RawContent, "owner: team") || !strings.Contains(got.RawContent, "- handbook") {
		t.Fatalf("metadata snapshot did not restore: %q", got.RawContent)
	}
}
