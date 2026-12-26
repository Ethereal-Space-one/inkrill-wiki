package pages

import (
	"context"
	"errors"
	"log/slog"
	"regexp"
	"strings"

	"github.com/perber/wiki/internal/core/assets"
	"github.com/perber/wiki/internal/core/markdown"
	sharederrors "github.com/perber/wiki/internal/core/shared/errors"
	"github.com/perber/wiki/internal/core/tree"
	"github.com/perber/wiki/internal/wiki/pagesave"
)

// CopyPageInput is the input for CopyPageUseCase.
type CopyPageInput struct {
	UserID             string
	SourcePageID       string
	TargetParentID     *string
	Title              string
	Slug               string
	Draft              *CopyDraft
	SyncHeadingVersion string
}

// CopyDraft applies a local body and sparse edits to the reviewed server
// version, retaining its read-only YAML and giving the copy its own identity.
type CopyDraft struct {
	Version            string
	Content            string
	Tags               []string
	FrontmatterChanges []markdown.FrontmatterChange
}

func (d *CopyDraft) prepare(page *tree.Page) (*markdown.MarkdownFile, error) {
	if d.Version == "" || d.Version != page.Version() {
		return nil, tree.ErrVersionConflict
	}
	file, err := markdown.NewMarkdownFileFromRaw("", page.RawContent)
	if err != nil {
		return nil, err
	}
	file.SetLeafWikiFrontmatter(page.ID, page.Title)

	if err := file.UpdateFrontmatter(d.Tags, d.FrontmatterChanges); err != nil {
		return nil, err
	}
	return file, nil
}

// CopyPageOutput is the output of CopyPageUseCase.
type CopyPageOutput struct {
	Page *tree.Page
}

// CopyPageUseCase duplicates a page and its assets under a new slug/title.
type CopyPageUseCase struct {
	tree         *tree.TreeService
	slug         *tree.SlugService
	assets       *assets.AssetService
	orchestrator *pagesave.PageSaveOrchestrator
	log          *slog.Logger
}

// NewCopyPageUseCase constructs a CopyPageUseCase.
func NewCopyPageUseCase(
	t *tree.TreeService,
	s *tree.SlugService,
	o *pagesave.PageSaveOrchestrator,
	a *assets.AssetService,
	log *slog.Logger,
) *CopyPageUseCase {
	return &CopyPageUseCase{tree: t, slug: s, assets: a, orchestrator: o, log: log}
}

// Only plain first-line headings can be opted in. Rewriting the Markdown
// document through a renderer would also change unrelated blocks and CRLF.
var plainHeadingTitle = regexp.MustCompile(`^[\p{L}\p{N}\p{M} .()（）·-]+$`)

func syncCopyHeading(page *tree.Page, in CopyPageInput) (string, error) {
	if page.Version() != in.SyncHeadingVersion {
		return "", tree.ErrVersionConflict
	}
	header := "# " + page.Title
	remainder, matched := strings.CutPrefix(page.Content, header)
	validTitle := func(title string) bool {
		return title == strings.TrimSpace(title) && plainHeadingTitle.MatchString(title)
	}
	if in.Draft != nil || page.Kind != tree.NodeKindPage || !validTitle(page.Title) || !validTitle(in.Title) ||
		!matched || (remainder != "" && !strings.HasPrefix(remainder, "\n") && !strings.HasPrefix(remainder, "\r\n")) {
		ve := sharederrors.NewValidationErrors()
		ve.Add("syncHeadingVersion", "Only a matching plain first heading can be updated on a saved page")
		return "", ve
	}
	return "# " + in.Title + remainder, nil
}

// Execute copies the source page to a new node with duplicated assets.
func (uc *CopyPageUseCase) Execute(_ context.Context, in CopyPageInput) (*CopyPageOutput, error) {
	lock := uc.tree.ContentLock()
	lock.Lock()
	defer lock.Unlock()
	ve := sharederrors.NewValidationErrors()
	if in.Title == "" {
		ve.Add("title", "Title must not be empty")
	}
	if err := uc.slug.IsValidSlug(in.Slug); err != nil {
		ve.Add("slug", err.Error())
	}
	if ve.HasErrors() {
		return nil, ve
	}

	page, err := uc.tree.GetPage(in.SourcePageID)
	if err != nil {
		return nil, err
	}

	if err := checkSlugChange(uc.slug, "slug", parentNode(uc.tree, in.TargetParentID), nil, in.Slug); err != nil {
		return nil, err
	}

	var draft *markdown.MarkdownFile
	body := page.Content
	if in.SyncHeadingVersion != "" {
		body, err = syncCopyHeading(page, in)
		if err != nil {
			return nil, err
		}
	} else if in.Draft != nil {
		draft, err = in.Draft.prepare(page)
		if err != nil {
			return nil, err
		}
		body = in.Draft.Content
	}
	links := findCopyAssets(body, page.ID)
	if draft != nil && links.invalid {
		return nil, draftCopyError(assets.ErrAssetNotFound)
	}

	kind := tree.NodeKindPage
	copyID, err := uc.tree.CreateNode(in.UserID, in.TargetParentID, in.Title, in.Slug, &kind)
	if err != nil {
		return nil, err
	}
	var createdAssets, complete bool
	var copyPage *tree.Page
	defer func() {
		if complete {
			return
		}
		if createdAssets {
			if err := uc.assets.DeleteAllAssetsForPage(copyPage.PageNode); err != nil {
				uc.log.Warn("failed to clean up copied assets", "id", *copyID, "error", err)
			}
		}
		if err := uc.tree.DeleteNode(in.UserID, *copyID, false, tree.VersionUnchecked); err != nil {
			uc.log.Warn("failed to clean up copied page", "id", *copyID, "error", err)
		}
	}()

	copyPage, err = uc.tree.GetPage(*copyID)
	if err != nil {
		return nil, err
	}

	updatedContent := links.rewrite(body, page.ID, copyPage.ID)
	if draft != nil {
		draft.SetContent(updatedContent)
		updatedContent, err = draft.Render()
		if err != nil {
			return nil, err
		}
		createdAssets, err = uc.assets.CopyDraftAssets(page.PageNode, copyPage.PageNode, links.names)
		if err != nil {
			return nil, draftCopyError(err)
		}
	} else {
		if err := uc.assets.CopyAllAssets(page.PageNode, copyPage.PageNode); err != nil {
			return nil, err
		}
		createdAssets = true
	}
	if err := uc.tree.UpdateNode(tree.UpdateNodeInput{
		UserID:              in.UserID,
		ID:                  copyPage.ID,
		Title:               copyPage.Title,
		Slug:                copyPage.Slug,
		Content:             &updatedContent,
		PreserveFrontmatter: in.Draft != nil,
		ExpectedVersion:     tree.VersionUnchecked,
	}); err != nil {
		return nil, err
	}

	// Re-fetch after content update so After reflects the final state.
	fresh, err := uc.tree.GetPage(copyPage.ID)
	if err != nil {
		return nil, err
	}

	complete = true
	copyPage = fresh
	uc.orchestrator.Run(pagesave.PageSaveEvent{
		Operation: pagesave.PageOperationCreate,
		UserID:    in.UserID,
		After:     copyPage,
		Summary:   "page copied",
	})

	return &CopyPageOutput{Page: copyPage}, nil
}

func draftCopyError(err error) error {
	if errors.Is(err, assets.ErrAssetNotFound) {
		return sharederrors.NewLocalizedError(ErrCodePageInvalidRequest, "A draft attachment is missing or unavailable", "a draft attachment is missing or unavailable", err)
	}
	return sharederrors.NewLocalizedError(ErrCodePageInternalError, "Failed to copy attachments", "failed to copy attachments", err)
}
