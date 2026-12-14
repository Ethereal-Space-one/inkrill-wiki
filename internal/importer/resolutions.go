package importer

import (
	"path"
	"path/filepath"
	"slices"
	"strings"

	"github.com/perber/wiki/internal/core/tree"
)

type ConflictResolution struct {
	SourcePath string `json:"source_path"`
	Skip       bool   `json:"skip,omitempty"`
	Slug       string `json:"slug,omitempty"`
}

type ExecutionChoices struct {
	PlanID      string               `json:"plan_id"`
	Resolutions []ConflictResolution `json:"resolutions"`
}

// resolveConflicts builds a new snapshot. Do not publish partial decisions if
// any target is invalid or if a newer plan replaced the one being reviewed.
func (p *Planner) resolveConflicts(plan *PlanResult, choices ExecutionChoices) (*PlanResult, error) {
	if choices.PlanID != plan.ID || plan.ID == "" {
		return nil, ErrTargetConflict
	}
	edits := make(map[string]ConflictResolution, len(choices.Resolutions))
	for _, edit := range choices.Resolutions {
		if _, duplicate := edits[edit.SourcePath]; duplicate || edit.Skip == (edit.Slug != "") {
			return nil, ErrTargetConflict
		}
		edits[edit.SourcePath] = edit
	}
	conflicts := conflictingTargets(plan.Items)
	next := *plan
	next.Items = slices.Clone(plan.Items)
	for i := range next.Items {
		item := &next.Items[i]
		if !conflicts[item.TargetPath] {
			continue
		}
		edit := edits[item.SourcePath]
		delete(edits, item.SourcePath)
		item.Conflicts = nil
		if edit.Skip {
			item.Omitted = true
			item.Action = PlanActionSkip
			continue
		}
		if edit.Slug != "" {
			// Moving a section would also relocate its descendants. Only allow a
			// leaf rename. Section paths can be changed in the source archive.
			slug := strings.ToLower(strings.TrimSpace(edit.Slug))
			if item.Kind != tree.NodeKindPage || p.slugger.IsValidSlug(slug) != nil {
				return nil, ErrTargetConflict
			}
			item.Renamed = slug != item.DesiredSlug
			item.TargetPath = path.Join(path.Dir(item.TargetPath), slug)
			item.DesiredSlug = slug
			item.Exists = false
			item.ExistingID = nil
			dir := filepath.Join(p.storageDir, "root", filepath.Dir(item.TargetPath))
			if ig := p.getIgnoreForDir(dir); ig != nil && ig.Matches(item.TargetPath, false) {
				return nil, ErrTargetConflict
			}
		}
		lookup, err := p.wiki.LookupPagePath(item.TargetPath)
		if err != nil || lookup == nil || lookup.Exists != item.Exists || (!lookup.Exists && !lookup.CanCreate) {
			return nil, ErrTargetConflict
		}
		if item.Exists {
			item.Action = PlanActionSkip
		} else {
			item.Action = PlanActionCreate
		}
	}
	if len(edits) > 0 || len(conflictingTargets(next.Items)) > 0 || plan.TreeHash != p.wiki.TreeHash() {
		return nil, ErrTargetConflict
	}
	return &next, nil
}
