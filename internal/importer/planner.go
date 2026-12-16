package importer

import (
	"errors"
	"fmt"
	"log/slog"
	"os"
	"path"
	"path/filepath"
	"strings"

	"github.com/perber/wiki/internal/core/ignore"
	"github.com/perber/wiki/internal/core/markdown"
	"github.com/perber/wiki/internal/core/shared"
	"github.com/perber/wiki/internal/core/tree"
)

type PlanAction string

const (
	PlanActionCreate PlanAction = "create" // creates new node
	PlanActionUpdate PlanAction = "update" // updates existing node
	PlanActionSkip   PlanAction = "skip"   // skips existing node
)

// ImportMDFile represents a markdown file to be imported
type ImportMDFile struct {
	SourcePath string // relative path to the markdown file in the zip directory
}

// PlanItem represents a single item in the import plan
type PlanItem struct {
	SourcePath  string        `json:"source_path"`
	TargetPath  string        `json:"target_path"`
	Title       string        `json:"title"`
	DesiredSlug string        `json:"desired_slug"`
	Kind        tree.NodeKind `json:"kind"`
	Exists      bool          `json:"exists"`
	ExistingID  *string       `json:"existing_id"`

	Renamed   bool       `json:"renamed,omitempty"`
	Omitted   bool       `json:"omitted,omitempty"` // explicitly skipped by the user, including on resume
	Action    PlanAction `json:"action"`
	Conflicts []string   `json:"conflicts"`
	Notes     []string   `json:"notes"`
}

// PlanOptions represents options for creating an import plan
type PlanOptions struct {
	SourceBasePath string // base path in the import source
	TargetBasePath string // base path in the wiki where to import
}

// PlanIssue identifies an entry that never reached the execution plan.
// Only archive-relative names and stable reasons are safe to show in the UI.
type PlanIssue struct {
	SourcePath string `json:"source_path"`
	Reason     string `json:"reason"`
}

var errInvalidSourcePath = errors.New("invalid source path")

// PlanResult represents the result of the import plan
type PlanResult struct {
	ID         string      `json:"id"`
	TreeHash   string      `json:"tree_hash"` // hash of the state of the wiki tree before import
	Items      []PlanItem  `json:"items"`
	Errors     []string    `json:"errors"`
	PlanIssues []PlanIssue `json:"plan_issues,omitempty"`
}

// TargetBasePathError reports a target base path segment the tree would refuse
// to create, so every item of the plan would fail on execution.
type TargetBasePathError struct {
	Segment string // the offending segment as given
	Err     error  // the slug rule it breaks
}

func (e *TargetBasePathError) Error() string {
	return fmt.Sprintf("target base path segment %q cannot be created: %v", e.Segment, e.Err)
}

func (e *TargetBasePathError) Unwrap() error { return e.Err }

// Planner is responsible for creating an import plan
type Planner struct {
	log         *slog.Logger
	wiki        ImporterWiki
	slugger     *tree.SlugService
	storageDir  string
	ignoreCache *ignore.Cache
}

// NewPlanner creates a new Planner
func NewPlanner(wiki ImporterWiki, slugger *tree.SlugService, storageDir string) *Planner {
	return &Planner{
		log:        slog.Default().With("component", "Planner"),
		wiki:       wiki,
		slugger:    slugger,
		storageDir: storageDir,
	}
}

// SetIgnoreCache sets the ignore cache for filtering import targets.
func (p *Planner) SetIgnoreCache(ignoreCache *ignore.Cache) {
	p.ignoreCache = ignoreCache
}

// getIgnoreForDir returns the compiled ignore rules for the given directory.
func (p *Planner) getIgnoreForDir(dir string) *ignore.IgnoreFile {
	if p.ignoreCache == nil {
		return nil
	}
	return p.ignoreCache.Get(dir)
}

// CreatePlan creates an import plan based on the provided entries and options
func (p *Planner) CreatePlan(entries []ImportMDFile, options PlanOptions) (*PlanResult, error) {
	// Generate a unique ID for the new page
	id, err := shared.GenerateUniqueID()
	if err != nil {
		return nil, fmt.Errorf("could not generate unique ID: %w", err)
	}
	// Normalize the base once: validation, the root check and every wiki path
	// below use this one value.
	options.TargetBasePath = normalizeTargetBasePath(options.TargetBasePath)
	if err := p.validateTargetBasePath(options.TargetBasePath); err != nil {
		return nil, err
	}
	result := &PlanResult{
		ID:       id,
		Items:    []PlanItem{},
		Errors:   []string{},
		TreeHash: p.wiki.TreeHash(),
	}
	for _, entry := range entries {
		resEntry, err := p.analyzeEntry(entry, options)
		if err != nil {
			p.log.Warn("could not import resource", "source_path", entry.SourcePath, "error", err)
			issue := PlanIssue{SourcePath: entry.SourcePath, Reason: "unavailable"}
			if errors.Is(err, errInvalidSourcePath) {
				issue.Reason = "invalid_path"
			}
			result.PlanIssues = append(result.PlanIssues, issue)
			// Keep the legacy string array without exposing server-side errors.
			result.Errors = append(result.Errors, issue.SourcePath+": "+issue.Reason)
			continue
		}

		// Skip entries targeting ignored paths
		targetRel := filepath.ToSlash(resEntry.TargetPath)
		isDir := resEntry.Kind == tree.NodeKindSection
		dir := filepath.Join(p.storageDir, "root", filepath.Dir(targetRel))
		if ig := p.getIgnoreForDir(dir); ig != nil {
			if ig.Matches(targetRel, isDir) {
				p.log.Debug("skipping import entry matching .leafwikiignore", "target", targetRel, "source", entry.SourcePath)
				continue
			}
		}

		result.Items = append(result.Items, *resEntry)
	}
	// Validate after filtering ignored files. A section index and a normal
	// document can resolve to the same destination, even in an empty wiki.
	conflicts := conflictingTargets(result.Items)
	for i := range result.Items {
		item := &result.Items[i]
		if conflicts[item.TargetPath] {
			item.Action = PlanActionSkip
			item.Conflicts = []string{"duplicate_target"}
		}
	}
	return result, nil
}

var ErrTargetConflict = errors.New("multiple files map to the same page")

// TargetPath is the canonical route generated by analyzeEntry. Recompute
// collisions at execution too, including for plans persisted by older builds.
func conflictingTargets(items []PlanItem) map[string]bool {
	seen := make(map[string]bool, len(items))
	conflicts := make(map[string]bool)
	for _, item := range items {
		if item.Omitted && item.Action == PlanActionSkip {
			continue
		}
		if seen[item.TargetPath] {
			conflicts[item.TargetPath] = true
		}
		seen[item.TargetPath] = true
	}
	return conflicts
}

// normalizeTargetBasePath cleans a target base path into slash-separated
// segments without dot segments. It cannot climb above the root, so "." or
// "a/.." mean the root ("") and "../x" means "x".
func normalizeTargetBasePath(targetBasePath string) string {
	return strings.Trim(path.Clean("/"+strings.Trim(strings.TrimSpace(targetBasePath), "/")), "/")
}

// validateTargetBasePath returns a *TargetBasePathError when the tree would
// refuse to create the normalized target base path, so the executor's
// EnsurePath would fail every item. The tree decides (PathLookup.CanCreate)
// and names the segment it refuses; existing segments never block, so a
// top-level section that predates a reservation stays a valid base.
func (p *Planner) validateTargetBasePath(base string) error {
	if base == "" {
		return nil
	}
	lookup, err := p.wiki.LookupPagePath(base)
	if err != nil {
		return fmt.Errorf("lookup target base path: %w", err)
	}
	if lookup.Exists || lookup.CanCreate {
		return nil
	}
	if lookup.Blocked == nil {
		return &TargetBasePathError{Segment: base, Err: errors.New("path cannot be created")}
	}
	return &TargetBasePathError{Segment: lookup.Blocked.Slug, Err: lookup.Blocked.Err}
}

// analyzeEntry analyzes a entry (directory or file) to be imported
func (p *Planner) analyzeEntry(mdFile ImportMDFile, options PlanOptions) (*PlanItem, error) {
	// FS path for reading
	sourcePath := filepath.Join(options.SourceBasePath, filepath.FromSlash(mdFile.SourcePath))

	// Validate if sourcePath exists and is a file
	info, err := os.Stat(sourcePath)
	if err != nil {
		return nil, err
	}
	if info.IsDir() {
		return nil, errors.New("source path is a directory, expected a file: " + mdFile.SourcePath)
	}

	// normalize source path (zip-ish)
	rel := filepath.ToSlash(strings.TrimSpace(mdFile.SourcePath))
	rel = strings.TrimPrefix(rel, "/")

	filenameLower := strings.ToLower(path.Base(rel))
	sourceDir := path.Dir(rel)
	if sourceDir == "." {
		sourceDir = ""
	}

	// compute wiki path (route)
	// CreatePlan has normalized the base. Without one the first source segment
	// lands directly under the root, where route names (settings, api, ...) are
	// reserved.
	targetBase := options.TargetBasePath
	atRoot := targetBase == ""

	// Normalize import path segments into valid route slugs before we look anything up in the wiki.
	normalizedSourceDir, err := p.slugger.NormalizePathToValidSlugs(sourceDir, atRoot)
	if err != nil {
		return nil, fmt.Errorf("%w: %w", errInvalidSourcePath, err)
	}
	normalizedSourceDir = strings.Trim(normalizedSourceDir, "/")

	kind := tree.NodeKindPage
	var wikiPath string

	if filenameLower == "index.md" {
		kind = tree.NodeKindSection
		wikiPath = strings.Trim(path.Join(targetBase, normalizedSourceDir), "/")
	} else {
		// File names map to page slugs, so we normalize the basename but preserve the extension.
		normalizedFilename, err := p.slugger.NormalizeFilenameToValidSlug(filenameLower, atRoot && normalizedSourceDir == "") // e.g. "my-page.md"
		if err != nil {
			return nil, fmt.Errorf("%w: %w", errInvalidSourcePath, err)
		}
		baseSlug := strings.TrimSuffix(normalizedFilename, path.Ext(normalizedFilename))
		wikiPath = strings.Trim(path.Join(targetBase, normalizedSourceDir, baseSlug), "/")
	}

	// lookup existing
	result, err := p.wiki.LookupPagePath(wikiPath)
	if err != nil {
		return nil, err
	}

	var notes []string
	md, err := markdown.LoadMarkdownFile(sourcePath)
	if err != nil {
		notes = append(notes, fmt.Sprintf("Failed to load markdown file for title extraction: %v", err))
	}

	// Determine fallback title
	title := path.Base(wikiPath) // fallback to last segment of wiki path
	if wikiPath == "" {
		// For root-level index.md or empty paths, use filename without extension
		title = strings.TrimSuffix(filenameLower, path.Ext(filenameLower))
		if title == "" {
			title = "root"
		}
	}

	if md != nil {
		var titleErr error
		title, titleErr = md.GetTitle()
		if titleErr != nil {
			notes = append(notes, fmt.Sprintf("Failed to extract title from file: %v", titleErr))
			title = "unknown" // ensure title is set
		}
	}

	if !result.Exists {
		// slug = last segment
		slug := ""
		if wikiPath != "" {
			segs := strings.Split(wikiPath, "/")
			slug = segs[len(segs)-1]
		}

		return &PlanItem{
			SourcePath:  mdFile.SourcePath,
			TargetPath:  wikiPath,
			Title:       title,
			DesiredSlug: slug,
			Kind:        kind,
			Exists:      false,
			Action:      PlanActionCreate,
			Notes:       notes,
		}, nil
	}

	if len(result.Segments) == 0 {
		return nil, errors.New("invalid lookup result with zero segments for existing path")
	}

	last := result.Segments[len(result.Segments)-1]
	return &PlanItem{
		SourcePath:  mdFile.SourcePath,
		TargetPath:  wikiPath,
		Title:       title,
		DesiredSlug: last.Slug,
		Exists:      true,
		ExistingID:  last.ID,
		Kind:        kind,
		Action:      PlanActionSkip,
		Notes:       notes,
	}, nil
}
