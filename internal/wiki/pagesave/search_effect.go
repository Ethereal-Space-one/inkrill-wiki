package pagesave

import (
	"context"
	"errors"
	"log/slog"
	"strings"

	"github.com/perber/wiki/internal/core/tree"
	httpmetrics "github.com/perber/wiki/internal/http/metrics"
	"github.com/perber/wiki/internal/search"
)

// SearchIndexSideEffect updates the search index after every page mutation.
type SearchIndexSideEffect struct {
	index   *search.SQLiteIndex
	tree    *tree.TreeService // only used by IndexAllPages for the initial walk
	log     *slog.Logger
	metrics *httpmetrics.HTTPMetrics
}

func NewSearchIndexSideEffect(index *search.SQLiteIndex, treeService *tree.TreeService, log *slog.Logger, metrics *httpmetrics.HTTPMetrics) *SearchIndexSideEffect {
	if log == nil {
		log = slog.Default()
	}
	return &SearchIndexSideEffect{index: index, tree: treeService, log: log, metrics: metrics}
}

func (e *SearchIndexSideEffect) Name() string {
	return "search"
}

func (e *SearchIndexSideEffect) Apply(event PageSaveEvent) {
	if e.index == nil {
		return
	}

	switch event.Operation {
	case PageOperationCreate, PageOperationUpdate, PageOperationRestore:
		if event.After != nil {
			if err := e.writeToIndex(event.After); err != nil {
				e.metrics.IncPageSaveSideEffectFailure(string(event.Operation), e.Name())
			}
		}

	case PageOperationMove:
		inputs := make([]search.IndexPageInput, 0, len(event.AffectedPages))
		for _, page := range event.AffectedPages {
			inputs = append(inputs, buildIndexInput(page))
		}
		failures, err := e.index.IndexPages(inputs)
		if err != nil {
			e.log.Warn("failed to batch-update search index for moved subtree", "pageCount", len(inputs), "error", err)
			e.metrics.IncPageSaveSideEffectFailure(string(event.Operation), e.Name())
		}
		for _, f := range failures {
			e.log.Warn("failed to update search index for page", "pageID", f.PageID, "error", f.Err)
			e.metrics.IncPageSaveSideEffectFailure(string(event.Operation), e.Name())
		}

	case PageOperationDelete:
		ids := make([]string, 0, len(event.AffectedPages))
		for _, page := range event.AffectedPages {
			ids = append(ids, page.ID)
		}
		if err := e.index.RemovePages(ids); err != nil {
			e.log.Warn("failed to batch-remove deleted subtree from search index", "pageCount", len(ids), "error", err)
			e.metrics.IncPageSaveSideEffectFailure(string(event.Operation), e.Name())
		}
	}
}

// buildIndexInput computes the (path, filePath) pair IndexPage/IndexPages
// need for page, mirroring writeToIndex's single-page logic.
func buildIndexInput(page *tree.Page) search.IndexPageInput {
	path := strings.TrimPrefix(page.CalculatePath(), "/")
	filePath := path
	if filePath != "" {
		filePath += ".md"
	}
	return search.IndexPageInput{
		Path: path, FilePath: filePath, PageID: page.ID, Title: page.Title, Kind: page.Kind, Raw: page.RawContent,
	}
}

// IndexAllPages replaces the search index from one complete tree snapshot.
// Call this once at startup; runtime updates are handled via Apply.
func (e *SearchIndexSideEffect) IndexAllPages() error {
	return e.IndexAllPagesContext(context.Background())
}

func (e *SearchIndexSideEffect) IndexAllPagesContext(ctx context.Context) error {
	return e.Rebuild(ctx, search.NewIndexingStatus(), FilterIndexFailures{})
}

// FilterIndexFailures carries problems from the preceding tag/property pass.
// Count a page once even if both filters and full-text indexing failed.
type FilterIndexFailures struct {
	Pages   map[string]bool
	Aborted bool
}

// SearchSnapshot holds detached text and metadata for one scan. Reading each
// file once keeps tag and property filters in sync with full-text results
// even if a file on disk changes between passes.
type SearchSnapshot struct {
	Inputs     []search.IndexPageInput
	Unreadable int
	Filters    FilterIndexFailures
}

func ReadSearchSnapshot(ctx context.Context, svc *tree.TreeService, log *slog.Logger) (SearchSnapshot, error) {
	if err := ctx.Err(); err != nil {
		return SearchSnapshot{}, err
	}
	var ids []string
	if err := svc.WalkNodes(func(id string) error {
		ids = append(ids, id)
		return ctx.Err()
	}); err != nil {
		return SearchSnapshot{}, err
	}
	pages, errs := svc.GetPages(ids)
	snapshot := SearchSnapshot{Inputs: make([]search.IndexPageInput, 0, len(pages)), Unreadable: svc.UnreadablePages()}
	for i, page := range pages {
		if err := ctx.Err(); err != nil {
			return SearchSnapshot{}, err
		}
		if errs[i] != nil {
			log.Warn("skipping page during search bootstrap", "pageID", ids[i], "error", errs[i])
			snapshot.Unreadable++
			continue
		}
		snapshot.Inputs = append(snapshot.Inputs, buildIndexInput(page))
	}
	return snapshot, nil
}

// Rebuild is the standalone path for callers without a shared snapshot.
func (e *SearchIndexSideEffect) Rebuild(ctx context.Context, status *search.IndexingStatus, filters FilterIndexFailures) error {
	if e.index == nil {
		return nil
	}
	snapshot, err := ReadSearchSnapshot(ctx, e.tree, e.log)
	if err != nil {
		return err
	}
	snapshot.Filters = filters
	return e.Publish(ctx, status, snapshot)
}

// Publish completes a status started before the filesystem scan. The caller
// defers status.AbortIfActive under the content lock for interrupted runs.
// A partial scan counts all readable pages but never replaces a usable
// index. On first boot without an index, offer the readable subset and the
// same retryable failure status as on subsequent scans.
func (e *SearchIndexSideEffect) Publish(ctx context.Context, status *search.IndexingStatus, snapshot SearchSnapshot) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if snapshot.Filters.Aborted {
		return errors.New("search filter rebuild aborted")
	}
	for range snapshot.Unreadable {
		status.Fail()
	}
	for _, page := range snapshot.Inputs {
		if snapshot.Filters.Pages[page.PageID] {
			status.Fail()
		} else {
			status.Success()
		}
	}
	result := status.Snapshot()
	keepPrevious := false
	if result.Failed > 0 {
		var err error
		keepPrevious, err = e.index.HasPages(ctx)
		if err != nil {
			return err
		}
	}
	if !keepPrevious {
		if err := e.index.Rebuild(ctx, snapshot.Inputs); err != nil {
			return err
		}
	}
	status.Finish()
	if result.Failed > 0 {
		return &search.PartialIndexError{Indexed: result.Indexed, Failed: result.Failed}
	}
	return nil
}

func (e *SearchIndexSideEffect) writeToIndex(page *tree.Page) error {
	input := buildIndexInput(page)
	err := e.index.IndexPage(input.Path, input.FilePath, input.PageID, input.Title, input.Kind, input.Raw)
	if err != nil {
		e.log.Warn("failed to update search index for page", "pageID", page.ID, "error", err)
	}
	return err
}
