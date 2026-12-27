package pages

import (
	"context"
	"log/slog"
	"time"

	"github.com/perber/wiki/internal/core/revision"
	"github.com/perber/wiki/internal/core/tree"
	"github.com/perber/wiki/internal/favorites"
	"github.com/perber/wiki/internal/http/dto"
	httpmetrics "github.com/perber/wiki/internal/http/metrics"
	"github.com/perber/wiki/internal/links"
	"github.com/perber/wiki/internal/wiki/pagesave"
)

// DeletePageInput is the input for DeletePageUseCase.
type DeletePageInput struct {
	UserID       string
	Username     string
	ID           string
	Version      string
	Recursive    bool
	SubtreeToken string
}

// DeletePageUseCase moves a page or subtree to the trash.
type DeletePageUseCase struct {
	tree         *tree.TreeService
	revision     *revision.Service
	links        *links.LinkService
	favorites    *favorites.FavoritesStore
	orchestrator *pagesave.PageSaveOrchestrator
	log          *slog.Logger
	metrics      *httpmetrics.HTTPMetrics
}

// NewDeletePageUseCase constructs a DeletePageUseCase.
func NewDeletePageUseCase(
	t *tree.TreeService,
	r *revision.Service,
	l *links.LinkService,
	f *favorites.FavoritesStore,
	o *pagesave.PageSaveOrchestrator,
	log *slog.Logger,
	metrics *httpmetrics.HTTPMetrics,
) *DeletePageUseCase {
	return &DeletePageUseCase{tree: t, revision: r, links: l, favorites: f, orchestrator: o, log: log, metrics: metrics}
}

// Preview returns external references, affected counts and the confirmation token for the current subtree.
func (uc *DeletePageUseCase) Preview(id string) (DeletePreviewResponse, error) {
	lock := uc.tree.ContentLock()
	lock.Lock()
	defer lock.Unlock()
	scope, err := uc.tree.PreviewDeletion(id)
	if err != nil {
		return DeletePreviewResponse{}, err
	}
	refs, err := uc.links.SubtreeBacklinks(id)
	if err != nil {
		return DeletePreviewResponse{}, err
	}
	return DeletePreviewResponse{Token: scope.Token, Pages: scope.Pages, Assets: scope.Assets, Backlinks: dto.ToBacklinks(refs)}, nil
}

// Execute archives the complete page before removing live indexes and favorites.
func (uc *DeletePageUseCase) Execute(_ context.Context, in DeletePageInput) (err error) {
	lock := uc.tree.ContentLock()
	lock.Lock()
	defer lock.Unlock()
	started := time.Now()
	defer func() {
		uc.metrics.ObservePageSaveWorkflow(string(pagesave.PageOperationDelete), err, started)
	}()

	if in.ID == "root" || in.ID == "" {
		return newPageRootOperationError("delete")
	}

	in.Version = sanitizeClientVersion(in.Version)

	page, err := uc.tree.GetPage(in.ID)
	if err != nil {
		return err
	}

	if in.Recursive && in.SubtreeToken == "" {
		return tree.ErrVersionRequired
	}
	preview, err := uc.tree.PreviewDeletion(in.ID)
	if err != nil {
		return err
	}
	if in.SubtreeToken != "" && preview.Token != in.SubtreeToken {
		return tree.ErrVersionConflict
	}
	ids := collectSubtreeIDs(page.PageNode)
	if len(ids) > 1 && !in.Recursive {
		return tree.ErrPageHasChildren
	}
	affected, errs := uc.tree.GetPages(ids)
	for _, readErr := range errs {
		if readErr != nil {
			return readErr
		}
	}
	oldPath := page.CalculatePath()
	actor := tree.TrashActor{ID: in.UserID, Username: in.Username}
	if err := uc.tree.TrashNode(actor, in.ID, in.Version, in.Recursive, preview); err != nil {
		return err
	}
	uc.orchestrator.Run(pagesave.PageSaveEvent{
		Operation: pagesave.PageOperationDelete, UserID: in.UserID, Before: page, OldPath: oldPath, AffectedPages: affected,
	})
	for _, p := range affected {
		if err := uc.favorites.DeleteAllForPage(p.ID); err != nil {
			uc.log.Warn("failed to delete favorites for page", "pageID", p.ID, "error", err)
		}
	}
	if uc.revision != nil {
		uc.revision.ResetCaches()
	}
	return nil
}
