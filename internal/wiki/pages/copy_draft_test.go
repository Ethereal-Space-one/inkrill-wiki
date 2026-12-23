package pages_test

import (
	"context"
	"errors"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/perber/wiki/internal/core/assets"
	"github.com/perber/wiki/internal/core/markdown"
	"github.com/perber/wiki/internal/core/tree"
	"github.com/perber/wiki/internal/test_utils"
	"github.com/perber/wiki/internal/wiki/pages"
)

func TestCopyDraftKeepsBothVersions(t *testing.T) {
	d := newTestDeps(t)
	ctx := context.Background()
	create := pages.NewCreatePageUseCase(d.tree, d.slug, d.orchestrator(), slog.Default(), nil)
	original, err := create.Execute(ctx, pages.CreatePageInput{UserID: "first", Title: "SOP", Slug: "sop", Kind: pageKind()})
	if err != nil {
		t.Fatal(err)
	}
	id := original.Page.ID
	server := "---\nstage:\n  level: 1\nlabels: [a, b]\n---\nserver revision"
	if err := d.tree.UpdateNode(tree.UpdateNodeInput{
		ID: id, UserID: "first", Title: "SOP", Slug: "sop", ExpectedVersion: original.Page.Version(),
		Content: &server, PreserveFrontmatter: true,
	}); err != nil {
		t.Fatal(err)
	}
	before, err := d.tree.GetPage(id)
	if err != nil {
		t.Fatal(err)
	}
	file, _, err := test_utils.CreateMultipartFile("image.png", []byte("image content"))
	if err != nil {
		t.Fatal(err)
	}
	defer test_utils.WrapCloseWithErrorCheck(file.Close, t)
	if _, err := d.assets.SaveAssetForPage(before.PageNode, file, "image.png", 1024); err != nil {
		t.Fatal(err)
	}
	level := "2"
	uc := pages.NewCopyPageUseCase(d.tree, d.slug, d.orchestrator(), d.assets, slog.Default())
	in := pages.CopyPageInput{
		UserID: "second", SourcePageID: id, Title: "Draft", Slug: "draft",
		Draft: &pages.CopyDraft{
			Version:            tree.VersionUnchecked,
			Content:            "local ![](/assets/" + id + "/image.png)",
			Tags:               []string{"example"},
			FrontmatterChanges: []markdown.FrontmatterChange{{Op: "set", Path: []string{"stage", "level"}, Type: "number", Value: &level}},
		},
	}
	if _, err := uc.Execute(ctx, in); !errors.Is(err, tree.ErrVersionConflict) {
		t.Fatalf("unchecked version: %v", err)
	}
	in.Draft.Version = before.Version()
	out, err := uc.Execute(ctx, in)
	if err != nil {
		t.Fatal(err)
	}
	copied := out.Page
	if copied.ID == id || copied.Content != "local ![](/assets/"+copied.ID+"/image.png)" || copied.Metadata.CreatorID != "second" {
		t.Fatalf("copy identity/body: %s", copied.RawContent)
	}
	assets, err := d.assets.ListAssetsForPage(copied.PageNode)
	if err != nil || len(assets) != 1 {
		t.Fatalf("assets: %v, %v", assets, err)
	}
	for _, want := range []string{"level: 2", "labels: [a, b]", "example", copied.ID} {
		if !strings.Contains(copied.RawContent, want) {
			t.Fatalf("missing %s in %s", want, copied.RawContent)
		}
	}
	after, err := d.tree.GetPage(id)
	if err != nil || after.RawContent != before.RawContent {
		t.Fatalf("source changed: %v", err)
	}
}

func draftCopyFixture(t *testing.T) (*testDeps, *pages.CopyPageUseCase, pages.CopyPageInput) {
	t.Helper()
	d := newTestDeps(t)
	create := pages.NewCreatePageUseCase(d.tree, d.slug, d.orchestrator(), slog.Default(), nil)
	original, err := create.Execute(t.Context(), pages.CreatePageInput{UserID: "author", Title: "SOP", Slug: "sop", Kind: pageKind()})
	if err != nil {
		t.Fatal(err)
	}
	id := original.Page.ID
	raw := "---\nexample: /assets/" + id + "/not-a-link.txt\n---\noriginal"
	if err := d.tree.UpdateNode(tree.UpdateNodeInput{ID: id, UserID: "author", Title: "SOP", Slug: "sop", ExpectedVersion: original.Page.Version(), Content: &raw, PreserveFrontmatter: true}); err != nil {
		t.Fatal(err)
	}
	page, err := d.tree.GetPage(id)
	if err != nil {
		t.Fatal(err)
	}
	dir := filepath.Join(d.assets.GetAssetsDir(), id)
	if err := os.Mkdir(dir, 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "image.png"), []byte("original image"), 0600); err != nil {
		t.Fatal(err)
	}
	uc := pages.NewCopyPageUseCase(d.tree, d.slug, d.orchestrator(), d.assets, slog.Default())
	return d, uc, pages.CopyPageInput{UserID: "editor", SourcePageID: id, Title: "Draft", Slug: "draft", Draft: &pages.CopyDraft{Version: page.Version(), Content: "![](/assets/" + id + "/image.png)"}}
}

func TestDraftCopyAssetDestinations(t *testing.T) {
	d, uc, in := draftCopyFixture(t)
	dir := filepath.Join(d.assets.GetAssetsDir(), in.SourcePageID)
	if err := os.WriteFile(filepath.Join(dir, "video #1.mp4"), []byte("video"), 0600); err != nil {
		t.Fatal(err)
	}
	prefix := "/assets/" + in.SourcePageID + "/"
	literals := "plain " + prefix + "missing\n\n`![](" + prefix + "missing)`\n\n```md\n![](" + prefix + "missing)\n```\n\n" +
		"    [link](" + prefix + "missing)\n\n" +
		"[other](/assets/another/missing) and [external](https://example.org" + prefix + "missing)\n\n" +
		"<!-- <img src=\"" + prefix + "missing\"> -->\n\n"
	body := func(id string) string {
		dest := "/assets/" + id + "/"
		return literals + "[" + prefix + "label](" + dest + "image.png?x=2#test \"" + prefix + "title\")\n\n" +
			"![image][ref] ![twice][ref]\n\n[ref]: <" + dest + "image.png>\n\n" +
			"<video controls title=\"" + prefix + "missing\" src=\"" + dest + "video%20%231.mp4\"></video>\n\n" +
			"![relative](assets/" + id + "/image.png)"
	}
	in.Draft.Content = body(in.SourcePageID)
	out, err := uc.Execute(t.Context(), in)
	if err != nil {
		t.Fatal(err)
	}
	if out.Page.Content != body(out.Page.ID) || !strings.Contains(out.Page.RawContent, "example: "+prefix+"not-a-link.txt") {
		t.Fatalf("unexpected rewrite: %s", out.Page.RawContent)
	}
}

func TestCopyPageAssetDestinationsSurviveTrashingSource(t *testing.T) {
	d, uc, in := draftCopyFixture(t)
	id := in.SourcePageID
	original := "/assets/" + id + "/image.png"
	// Reuse the exact same destination in prose, examples, metadata on a
	// link, and a remote URL. Only the local destinations should change.
	examples := "plain " + original + " and `![example](" + original + ")`\n\n" +
		"```md\n![example](" + original + ")\n" + original + "\n```\n\n" +
		"    [example](" + original + ")\n\n" +
		"[external](https://example.org" + original + ") [other](/assets/another/image.png)\n\n" +
		"<!-- <img src=\"" + original + "\"> -->\n\n"
	body := func(pageID string) string {
		base := "assets/" + pageID + "/"
		return examples +
			"![relative](" + base + "image.png?size=600#top) ![absolute](/" + base + "image.png)\n\n" +
			"[" + original + "](/" + base + "image.png#part \"" + original + "\")\n\n" +
			"![one][ref] [two][ref]\n\n[ref]: <" + base + "image.png?x=2#here>\n\n" +
			"<img title=\"" + original + "\" src=\"/" + base + "image.png\">"
	}
	content := body(id)
	if err := d.tree.UpdateNode(tree.UpdateNodeInput{
		ID: id, UserID: "author", Title: "SOP", Slug: "sop", ExpectedVersion: in.Draft.Version, Content: &content,
	}); err != nil {
		t.Fatal(err)
	}
	in.Draft = nil
	out, err := uc.Execute(t.Context(), in)
	if err != nil {
		t.Fatal(err)
	}
	source, err := d.tree.GetPage(id)
	if err != nil || source.Content != content {
		t.Fatalf("source changed during copy: %v", err)
	}
	trash := pages.NewDeletePageUseCase(d.tree, d.revision, d.links, d.favorites, d.orchestrator(), slog.Default(), nil)
	if err := trash.Execute(t.Context(), pages.DeletePageInput{ID: id, UserID: "author", Version: source.Version()}); err != nil {
		t.Fatal(err)
	}
	copied, err := d.tree.GetPage(out.Page.ID)
	if err != nil {
		t.Fatal(err)
	}
	if want := body(copied.ID); copied.Content != want {
		t.Fatalf("unexpected copy after trashing source:\n%s\nwant:\n%s", copied.Content, want)
	}
	data, err := os.ReadFile(filepath.Join(d.assets.GetAssetsDir(), copied.ID, "image.png"))
	if err != nil || string(data) != "original image" {
		t.Fatalf("copied attachment after trashing source: %q, %v", data, err)
	}
}

func TestCopyPageKeepsWorkingWithBrokenReferences(t *testing.T) {
	d, uc, in := draftCopyFixture(t)
	id := in.SourcePageID
	invalid := "[invalid](/assets/" + id + "/bad%2Fpath)\n\n"
	body := func(pageID string) string {
		base := "assets/" + pageID + "/"
		return invalid + "[missing](/" + base + "missing.pdf) ![valid](" + base + "image.png)"
	}
	content := body(id)
	if err := d.tree.UpdateNode(tree.UpdateNodeInput{
		ID: id, UserID: "author", Title: "SOP", Slug: "sop", ExpectedVersion: in.Draft.Version, Content: &content,
	}); err != nil {
		t.Fatal(err)
	}
	in.Draft = nil
	out, err := uc.Execute(t.Context(), in)
	if err != nil {
		t.Fatal(err)
	}
	if want := body(out.Page.ID); out.Page.Content != want {
		t.Fatalf("unexpected copy:\n%s\nwant:\n%s", out.Page.Content, want)
	}
}

func TestDraftCopyRejectsMissingOrMovedAssets(t *testing.T) {
	d, uc, in := draftCopyFixture(t)
	page, err := d.tree.GetPage(in.SourcePageID)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := d.assets.RenameAsset(page.PageNode, "image.png", "new.png"); err != nil {
		t.Fatal(err)
	}
	prefix := "/assets/" + in.SourcePageID + "/"
	for _, body := range []string{in.Draft.Content, "[file](" + prefix + "missing.pdf)", "<audio controls src=\"" + prefix + "missing.mp3\"></audio>", "![](" + prefix + "..%2Fother%2Fimage.png)", "![](" + prefix + "%2e%2e)"} {
		in.Draft.Content = body
		if _, err := uc.Execute(t.Context(), in); !errors.Is(err, assets.ErrAssetNotFound) {
			t.Fatalf("body %q: %v", body, err)
		}
	}
	if err := d.assets.DeleteAsset(page.PageNode, "new.png"); err != nil {
		t.Fatal(err)
	}
	in.Draft.Content = "![](" + prefix + "new.png)"
	if _, err := uc.Execute(t.Context(), in); !errors.Is(err, assets.ErrAssetNotFound) {
		t.Fatalf("deleted attachment: %v", err)
	}
	// Failed copies leave no node reserving the attempted slug.
	in.Draft.Content = "no asset needed"
	if _, err := uc.Execute(t.Context(), in); err != nil {
		t.Fatal(err)
	}
	after, err := d.tree.GetPage(page.ID)
	if err != nil || after.RawContent != page.RawContent {
		t.Fatalf("source changed: %v", err)
	}
}

func TestDraftCopyCleansPartialFolderAndNeverFollowsSymlinks(t *testing.T) {
	d, uc, in := draftCopyFixture(t)
	source := filepath.Join(d.assets.GetAssetsDir(), in.SourcePageID)
	unrelated := filepath.Join(d.assets.GetAssetsDir(), "unrelated")
	if err := os.Mkdir(unrelated, 0755); err != nil {
		t.Fatal(err)
	}
	keep := filepath.Join(unrelated, "keep")
	if err := os.WriteFile(keep, []byte("unrelated"), 0600); err != nil {
		t.Fatal(err)
	}
	// Directory order puts a real attachment before the unreferenced link.
	link := filepath.Join(source, "z-link")
	if err := os.Symlink(keep, link); err != nil {
		t.Skipf("symlinks unavailable: %v", err)
	}
	if _, err := uc.Execute(t.Context(), in); !errors.Is(err, assets.ErrAssetNotFound) {
		t.Fatalf("unreferenced symlink: %v", err)
	}
	entries, err := os.ReadDir(d.assets.GetAssetsDir())
	if err != nil || len(entries) != 2 {
		t.Fatalf("partial copy left behind: %v, %v", entries, err)
	}
	if err := os.Remove(link); err != nil {
		t.Fatal(err)
	}
	page, err := d.tree.GetPage(in.SourcePageID)
	if err != nil {
		t.Fatal(err)
	}
	if created, err := d.assets.CopyDraftAssets(page.PageNode, &tree.PageNode{ID: "unrelated"}, nil); created || !errors.Is(err, os.ErrExist) {
		t.Fatalf("pre-existing directory: created=%v, err=%v", created, err)
	}
	if b, err := os.ReadFile(keep); err != nil || string(b) != "unrelated" {
		t.Fatalf("unrelated file was modified: %q %v", b, err)
	}
	if _, err := uc.Execute(t.Context(), in); err != nil {
		t.Fatalf("retry after cleanup: %v", err)
	}
}
