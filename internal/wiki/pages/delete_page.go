package pages

import (
	"context"
	"log/slog"
	"time"

	"github.com/perber/wiki/internal/core/assets"
	"github.com/perber/wiki/internal/core/revision"
	"github.com/perber/wiki/internal/core/tree"
	"github.com/perber/wiki/internal/favorites"
	httpmetrics "github.com/perber/wiki/internal/http/metrics"
	"github.com/perber/wiki/internal/wiki/pagesave"
)

// DeletePageInput is the input for DeletePageUseCase.
type DeletePageInput struct {
	UserID       string
	ID           string
	Version      string
	Recursive    bool
	SubtreeToken string
}

// DeletePageUseCase removes a page (and optionally its subtree) including assets, links, and revisions.
type DeletePageUseCase struct {
	tree         *tree.TreeService
	revision     *revision.Service
	assets       *assets.AssetService
	favorites    *favorites.FavoritesStore
	orchestrator *pagesave.PageSaveOrchestrator
	log          *slog.Logger
	metrics      *httpmetrics.HTTPMetrics
}

// NewDeletePageUseCase constructs a DeletePageUseCase.
func NewDeletePageUseCase(
	t *tree.TreeService,
	r *revision.Service,
	a *assets.AssetService,
	f *favorites.FavoritesStore,
	o *pagesave.PageSaveOrchestrator,
	log *slog.Logger,
	metrics *httpmetrics.HTTPMetrics,
) *DeletePageUseCase {
	return &DeletePageUseCase{tree: t, revision: r, assets: a, favorites: f, orchestrator: o, log: log, metrics: metrics}
}

// Preview returns the affected counts and confirmation token for the current subtree.
func (uc *DeletePageUseCase) Preview(id string) (tree.DeletePreview, error) {
	lock := uc.tree.ContentLock()
	lock.Lock()
	defer lock.Unlock()
	return uc.tree.PreviewDeletion(id)
}

// Execute deletes the page, cleaning up links (via orchestrator), assets, and revision data.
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

	if in.Recursive || in.SubtreeToken != "" {
		if in.SubtreeToken == "" {
			return tree.ErrVersionRequired
		}
		preview, err := uc.tree.PreviewDeletion(in.ID)
		if err != nil {
			return err
		}
		if preview.Token != in.SubtreeToken {
			return tree.ErrVersionConflict
		}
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
	if err := uc.tree.DeleteNode(in.UserID, in.ID, in.Recursive, in.Version); err != nil {
		return err
	}
	uc.orchestrator.Run(pagesave.PageSaveEvent{
		Operation: pagesave.PageOperationDelete, UserID: in.UserID, Before: page, OldPath: oldPath, AffectedPages: affected,
	})
	for _, p := range affected {
		if err := uc.assets.DeleteAllAssetsForPage(p.PageNode); err != nil {
			uc.log.Warn("failed to delete assets for page", "pageID", p.ID, "error", err)
		}
		if err := uc.favorites.DeleteAllForPage(p.ID); err != nil {
			uc.log.Warn("failed to delete favorites for page", "pageID", p.ID, "error", err)
		}
	}
	return deleteRevisionData(uc.revision, ids)
}
