package pages

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"strings"

	"github.com/perber/wiki/internal/core/markdown"
	"github.com/perber/wiki/internal/core/tree"
)

var (
	// ErrCollaborationConflict means the client must re-read the document
	// before writing. Never retry by substituting a newer version.
	ErrCollaborationConflict = errors.New("collaboration document changed")
	// Section introductions are editable only in the inline installation.
	ErrCollaborationUnsupported = errors.New("this node cannot be edited live")
	errCollaborationRestoring   = errors.New("a site restore interrupted collaboration")
)

// CollaborationPages binds a request or socket to the restore gate it entered
// under. Resolve generation under the content lock, never from the client.
type CollaborationPages struct {
	*UpdatePageUseCase
	generation     func() (string, error)
	restoreStarted <-chan struct{}
	allowSections  bool
}

func (uc *UpdatePageUseCase) CollaborationPages(generation func() (string, error), restoreStarted <-chan struct{}) *CollaborationPages {
	return &CollaborationPages{UpdatePageUseCase: uc, generation: generation, restoreStarted: restoreStarted}
}

func (uc *CollaborationPages) restoring() bool {
	select {
	case <-uc.restoreStarted:
		return true
	default:
		return false
	}
}

// CollaborationPage exposes only the editable body. Version identifies the
// exact collaboration baseline, PageVersion is the normal page API's version.
type CollaborationPage struct {
	ID string `json:"id"`
	// Generation scopes drafts to this site's current data. A site restore
	// invalidates it even when the restored file is identical.
	Generation     string `json:"generation"`
	Version        string `json:"version"`
	PageVersion    string `json:"pageVersion"`
	Content        string `json:"content"`
	Title          string `json:"title"`
	Slug           string `json:"slug"`
	Path           string `json:"path"`
	RevisionFailed bool   `json:"revisionFailed,omitempty"`
}

func (uc *CollaborationPages) collaborationPage(page *tree.Page, generation string) (CollaborationPage, error) {
	section := uc.allowSections && page.Kind == tree.NodeKindSection
	if page.ID == "root" || (page.Kind != tree.NodeKindPage && !section) {
		return CollaborationPage{}, ErrCollaborationUnsupported
	}
	path := page.CalculatePath()
	// A section owns its index.md, not the content of its descendants.
	// Keep a child edit from invalidating the introduction or its cursors,
	// and avoid hashing the entire subtree on every live refresh.
	node := *page.PageNode
	node.Children = nil
	// The tree version alone misses edits made on disk. Bind the bytes of
	// the entire file (including YAML) to the node metadata and ancestor path.
	h := sha256.New()
	_, _ = fmt.Fprintf(h, "%s %s %q ", generation, node.Hash(), path)
	_, _ = h.Write([]byte(page.RawContent))
	return CollaborationPage{
		ID: page.ID, Generation: generation, Version: hex.EncodeToString(h.Sum(nil)), PageVersion: page.Version(),
		Content: markdown.OriginalBody(page.RawContent), Title: page.Title, Slug: page.Slug, Path: path,
	}, nil
}

// ReadCollaborationPage returns a detached snapshot or the underlying page
// lookup error. The caller must authorize the account before reading.
func (uc *CollaborationPages) ReadCollaborationPage(id string) (CollaborationPage, error) {
	lock := uc.tree.ContentLock()
	lock.Lock()
	defer lock.Unlock()
	if uc.restoring() {
		return CollaborationPage{}, errCollaborationRestoring
	}
	generation, err := uc.generation()
	if err != nil {
		return CollaborationPage{}, err
	}
	page, err := uc.tree.GetPage(id)
	if err != nil {
		return CollaborationPage{}, err
	}
	return uc.collaborationPage(page, generation)
}

// SaveCollaborationPage accepts the authenticated editor ID from the server.
// Hold the same lock as normal edits, revisions and restores from the baseline
// read through history and indexing. An unchanged body creates no revision.
func (uc *CollaborationPages) SaveCollaborationPage(ctx context.Context, userID, id, version, content string) (CollaborationPage, error) {
	if strings.TrimSpace(userID) == "" {
		return CollaborationPage{}, errors.New("collaboration editor is required")
	}
	lock := uc.tree.ContentLock()
	lock.Lock()
	defer lock.Unlock()
	if err := ctx.Err(); err != nil {
		return CollaborationPage{}, err
	}
	if uc.restoring() {
		return CollaborationPage{}, errCollaborationRestoring
	}
	generation, err := uc.generation()
	if err != nil {
		return CollaborationPage{}, err
	}
	before, err := uc.tree.GetPage(id)
	if err != nil {
		return CollaborationPage{}, collaborationSaveError(err)
	}
	current, err := uc.collaborationPage(before, generation)
	if err != nil {
		return CollaborationPage{}, err
	}
	if version != current.Version {
		return CollaborationPage{}, ErrCollaborationConflict
	}
	if current.Content == content {
		return current, nil
	}

	// A history failure must not turn the committed save into a retry with a
	// stale version. Return the new baseline and warn only about this write.
	revisionFailed := false
	out, err := uc.updateLocked(UpdatePageInput{
		UserID: userID, ID: id, Version: current.PageVersion,
		Title: current.Title, Slug: current.Slug, Content: &content,
	}, before, func() { revisionFailed = true })
	if err != nil {
		return CollaborationPage{}, collaborationSaveError(err)
	}
	saved, err := uc.collaborationPage(out.Page, generation)
	saved.RevisionFailed = revisionFailed
	return saved, err
}

func collaborationSaveError(err error) error {
	if errors.Is(err, tree.ErrVersionConflict) || errors.Is(err, tree.ErrVersionRequired) ||
		errors.Is(err, tree.ErrDrift) || errors.Is(err, markdown.ErrFrontmatterParse) {
		return errors.Join(ErrCollaborationConflict, err)
	}
	return err
}
