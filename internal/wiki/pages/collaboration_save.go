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
	// ErrCollaborationUnsupported excludes sections, including section indexes.
	ErrCollaborationUnsupported = errors.New("collaboration requires a Markdown page")
)

// CollaborationPage exposes only the editable body. Version identifies the
// exact collaboration baseline, PageVersion is the normal page API's version.
type CollaborationPage struct {
	ID             string `json:"id"`
	Version        string `json:"version"`
	PageVersion    string `json:"pageVersion"`
	Content        string `json:"content"`
	Title          string `json:"title"`
	Slug           string `json:"slug"`
	Path           string `json:"path"`
	RevisionFailed bool   `json:"revisionFailed,omitempty"`
}

func collaborationPage(page *tree.Page) (CollaborationPage, error) {
	if page.Kind != tree.NodeKindPage {
		return CollaborationPage{}, ErrCollaborationUnsupported
	}
	path := page.CalculatePath()
	// The tree version alone misses edits made on disk. Bind the bytes of
	// the entire file (including YAML) to the node metadata and ancestor path.
	h := sha256.New()
	_, _ = fmt.Fprintf(h, "%s %q ", page.Hash(), path)
	_, _ = h.Write([]byte(page.RawContent))
	return CollaborationPage{
		ID: page.ID, Version: hex.EncodeToString(h.Sum(nil)), PageVersion: page.Version(),
		Content: page.Content, Title: page.Title, Slug: page.Slug, Path: path,
	}, nil
}

// ReadCollaborationPage returns a detached snapshot or the underlying page
// lookup error. The caller must authorize the account before reading.
func (uc *UpdatePageUseCase) ReadCollaborationPage(id string) (CollaborationPage, error) {
	lock := uc.tree.ContentLock()
	lock.Lock()
	defer lock.Unlock()
	page, err := uc.tree.GetPage(id)
	if err != nil {
		return CollaborationPage{}, err
	}
	return collaborationPage(page)
}

// SaveCollaborationPage accepts the authenticated editor ID from the server.
// Hold the same lock as normal edits, revisions and restores from the baseline
// read through history and indexing. An unchanged body creates no revision.
func (uc *UpdatePageUseCase) SaveCollaborationPage(ctx context.Context, userID, id, version, content string) (CollaborationPage, error) {
	if strings.TrimSpace(userID) == "" {
		return CollaborationPage{}, errors.New("collaboration editor is required")
	}
	lock := uc.tree.ContentLock()
	lock.Lock()
	defer lock.Unlock()
	if err := ctx.Err(); err != nil {
		return CollaborationPage{}, err
	}
	before, err := uc.tree.GetPage(id)
	if err != nil {
		return CollaborationPage{}, collaborationSaveError(err)
	}
	current, err := collaborationPage(before)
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
	saved, err := collaborationPage(out.Page)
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
