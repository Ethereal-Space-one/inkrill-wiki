package search

import (
	"context"
	"errors"

	"github.com/perber/wiki/internal/core/tree"
)

// A ready, unfiltered search passes nil to SQLite. A filter matching nothing
// must pass a non-nil empty slice to both queries, including the facet query.
func (uc *SearchUseCase) filteredPageIDs(ctx context.Context, in SearchInput) ([]string, error) {
	var ids []string
	if tags := normalizeTags(in.Tags); len(tags) > 0 {
		if uc.tags == nil {
			return []string{}, nil
		}
		matched, err := uc.tags.GetPageIDsByTags(tags)
		if err != nil {
			return nil, err
		}
		if len(matched) == 0 {
			return []string{}, nil
		}
		ids = matched
	}
	if len(in.Properties) > 0 {
		if uc.props == nil {
			return nil, ErrSearchUnavailable
		}
		matched, err := uc.props.GetPageIDsByProperties(ctx, in.Properties)
		if err != nil {
			return nil, err
		}
		ids = intersectIDs(ids, matched)
		if len(ids) == 0 {
			return ids, nil
		}
	}
	if in.Section != "" {
		if uc.tree == nil {
			return nil, ErrSearchUnavailable
		}
		routes, err := uc.tree.SubtreeRoutes(in.Section)
		if errors.Is(err, tree.ErrPageNotFound) {
			return []string{}, nil
		}
		if err != nil {
			return nil, err
		}
		if len(routes) == 0 || routes[0].Kind != tree.NodeKindSection {
			return []string{}, nil
		}
		matched := make([]string, len(routes))
		for i, r := range routes {
			matched[i] = r.ID
		}
		ids = intersectIDs(ids, matched)
	} else if uc.status != nil && !uc.status.IsReady() && uc.tree != nil {
		// A rebuild may have kept the previous text index. Limit both the
		// ranked hits and the facet counts to IDs still in the current tree.
		// Section searches already do this via SubtreeRoutes above.
		var live []string
		if err := uc.tree.WalkNodes(func(id string) error {
			live = append(live, id)
			return ctx.Err()
		}); err != nil {
			return nil, err
		}
		ids = intersectIDs(ids, live)
	}
	return ids, nil
}

func intersectIDs(ids, matched []string) []string {
	if len(matched) == 0 {
		return []string{}
	}
	if ids == nil {
		return matched
	}
	allowed := make(map[string]bool, len(matched))
	for _, id := range matched {
		allowed[id] = true
	}
	out := make([]string, 0, min(len(matched), len(ids)))
	for _, id := range ids {
		if allowed[id] {
			out = append(out, id)
		}
	}
	return out
}
