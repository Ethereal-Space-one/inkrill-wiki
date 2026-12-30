package pages

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	coreauth "github.com/perber/wiki/internal/core/auth"
	"github.com/perber/wiki/internal/core/tree"
	authmw "github.com/perber/wiki/internal/http/middleware/auth"
	"github.com/perber/wiki/internal/wiki/pagesave"
)

type TrashItem struct {
	ID                   string    `json:"id"`
	PageID               string    `json:"pageId"`
	ParentID             string    `json:"parentId"`
	Slug                 string    `json:"slug"`
	Title                string    `json:"title"`
	Path                 string    `json:"path"`
	DeletedAt            time.Time `json:"deletedAt"`
	DeletedBy            string    `json:"deletedBy"`
	DeletedByName        string    `json:"deletedByName,omitempty"`
	DeletedByCurrentName string    `json:"deletedByCurrentName,omitempty"`
	DeletedByMissing     bool      `json:"deletedByMissing,omitempty"`
	Pages                int       `json:"pages"`
	Assets               int       `json:"assets"`
}

type TrashListResponse struct {
	Items         []TrashItem `json:"items"`
	RetentionDays int         `json:"retentionDays"`
}
type TrashRestoreRequest struct {
	ParentID string `json:"parentId,omitempty"`
	Slug     string `json:"slug,omitempty"`
}
type TrashRestoreResponse struct {
	ID   string `json:"id"`
	Path string `json:"path"`
}
type TrashPurgeRequest struct {
	ConfirmID string `json:"confirmId" binding:"required"`
}

// Old entries contain only an ID. Resolve the current username by that ID,
// never by the snapshot name, which may now belong to a different account.
func (r *Routes) trashItem(entry tree.TrashEntry) TrashItem {
	item := TrashItem{
		ID: entry.ID, PageID: entry.PageID, ParentID: entry.ParentID,
		Slug: entry.Slug, Title: entry.Title, Path: entry.Path,
		DeletedAt: entry.DeletedAt, DeletedBy: entry.DeletedBy, DeletedByName: entry.DeletedByName,
		Pages: entry.Pages, Assets: entry.Assets,
	}
	if r.userResolver == nil || entry.DeletedBy == "" || entry.DeletedBy == "public-editor" || entry.DeletedBy == "system" {
		return item
	}
	label, err := r.userResolver.ResolveUserLabel(entry.DeletedBy)
	switch {
	case label != nil:
		item.DeletedByCurrentName = label.Username
	case err == nil || errors.Is(err, coreauth.ErrUserNotFound):
		// The resolver represents a cached missing account as (nil, nil).
		// A transient lookup failure must not be reported as account removal.
		item.DeletedByMissing = true
	}
	return item
}

// handleListTrash lists deleted trees, newest first.
//
// @Summary List trash
// @Description Returns deleted subtrees newest first, including page and attachment counts and the configured retention period. Requires an administrator session with authentication enabled. API keys cannot access the trash.
// @Tags trash
// @Produce json
// @Success 200 {object} pages.TrashListResponse
// @Failure 401 {object} dto.LegacyError "Authentication failed"
// @Failure 403 {object} dto.LegacyError "Administrator session required"
// @Failure 429 {object} dto.LegacyError "API-key attempts throttled"
// @Failure 500 {object} object "Listing failed (PageErrorResponse) or authentication middleware failed (LegacyError)"
// @Failure 503 {object} dto.LegacyError "API-key store unavailable during a live restore"
// @Router /trash [get]
func (r *Routes) handleListTrash(c *gin.Context) {
	lock := r.treeService.ContentLock()
	lock.Lock()
	items, err := r.treeService.ListTrash()
	lock.Unlock()
	if err != nil {
		r.trashError(c, err)
		return
	}
	out := TrashListResponse{Items: make([]TrashItem, 0, len(items)), RetentionDays: r.trashRetentionDays}
	for _, item := range items {
		out.Items = append(out.Items, r.trashItem(item))
	}
	c.Header("Cache-Control", "no-store")
	c.JSON(http.StatusOK, out)
}

// handleRestoreTrash restores the complete entry without replacing live data.
//
// @Summary Restore a deleted subtree
// @Description Restore the entry in its original location or provide a new parent and slug. Existing pages are never replaced. This revokes old links issued directly for the restored pages. Links on ancestor pages can still include descendants.
// @Description Requires an administrator session with authentication enabled. API keys cannot access the trash. Cookie sessions require a matching X-CSRF-Token header.
// @Tags trash
// @Accept json
// @Produce json
// @Param id path string true "Trash entry ID"
// @Param request body pages.TrashRestoreRequest true "Optional destination parent ID (root for top level) and slug. Empty object uses original location."
// @Success 200 {object} pages.TrashRestoreResponse
// @Failure 400 {object} pages.PageErrorResponse "Invalid destination or request body"
// @Failure 401 {object} dto.LegacyError "Authentication failed"
// @Failure 403 {object} dto.LegacyError "Administrator session required or invalid CSRF token"
// @Failure 404 {object} pages.PageErrorResponse "Trash entry not found"
// @Failure 409 {object} pages.PageErrorResponse "Destination or page ID in use, or missing parent"
// @Failure 429 {object} dto.LegacyError "API-key attempts throttled"
// @Failure 500 {object} object "Restore failed (PageErrorResponse) or authentication middleware failed (LegacyError)"
// @Failure 503 {object} object "Writes blocked during a live restore (ErrorResponse) or API-key store unavailable (LegacyError)"
// @Router /trash/{id}/restore [post]
func (r *Routes) handleRestoreTrash(c *gin.Context) {
	var req TrashRestoreRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		r.trashError(c, tree.ErrInvalidOperation)
		return
	}
	user := authmw.MustGetUser(c)
	if user == nil {
		return
	}
	result, err := r.RestoreTrash(c.Request.Context(), user.ID, c.Param("id"), tree.TrashTarget{ParentID: req.ParentID, Slug: req.Slug})
	if err != nil {
		r.trashError(c, err)
		return
	}
	c.JSON(http.StatusOK, result)
}

// RestoreTrash reuses the revision restore effects to repopulate all derived
// indexes without inventing a new revision or changing original timestamps.
func (r *Routes) RestoreTrash(ctx context.Context, userID, id string, target tree.TrashTarget) (TrashRestoreResponse, error) {
	lock := r.treeService.ContentLock()
	lock.Lock()
	defer lock.Unlock()
	var result TrashRestoreResponse
	ids, err := r.treeService.RestoreTrash(id, target, func(ids []string) error { return r.revokeShares(ctx, ids) })
	if err != nil {
		return result, err
	}
	uc := r.deletePage
	if uc.revision != nil {
		uc.revision.ResetCaches()
	}
	// The restored path remains available even if rebuilding an auxiliary
	// index encounters a later I/O error.
	result.ID = ids[0]
	if restored, err := r.treeService.ResolvePermalinkTarget(result.ID); err == nil {
		result.Path = strings.TrimPrefix(restored.Path, "/")
	}
	pages, errs := r.treeService.GetPages(ids)
	for i, page := range pages {
		if errs[i] != nil {
			uc.log.Warn("trash restore indexing failed", "pageID", ids[i], "error", errs[i])
			continue
		}
		uc.orchestrator.Run(pagesave.PageSaveEvent{Operation: pagesave.PageOperationRestore, UserID: userID, After: page})
	}
	uc.log.Info("restored trash entry", "entry", id, "userID", userID, "pages", len(ids))
	return result, nil
}

// handlePurgeTrash permanently removes a selected entry.
//
// @Summary Permanently delete one trash entry
// @Description Removes the entry and its subtree. Supply the trash entry ID in both the URL and the confirmId field. A successful deletion cannot be undone from trash.
// @Description Requires an administrator session with authentication enabled. API keys cannot access the trash. Cookie sessions require a matching X-CSRF-Token header.
// @Tags trash
// @Accept json
// @Param id path string true "Trash entry ID"
// @Param request body pages.TrashPurgeRequest true "Confirm the same trash entry ID"
// @Success 204 "Deleted"
// @Failure 400 {object} pages.PageErrorResponse "Missing or mismatched confirmation"
// @Failure 401 {object} dto.LegacyError "Authentication failed"
// @Failure 403 {object} dto.LegacyError "Administrator session required or invalid CSRF token"
// @Failure 404 {object} pages.PageErrorResponse "Trash entry not found"
// @Failure 429 {object} dto.LegacyError "API-key attempts throttled"
// @Failure 500 {object} object "Removal failed (PageErrorResponse) or authentication middleware failed (LegacyError)"
// @Failure 503 {object} object "Writes blocked during a live restore (ErrorResponse) or API-key store unavailable (LegacyError)"
// @Router /trash/{id} [delete]
func (r *Routes) handlePurgeTrash(c *gin.Context) {
	var req TrashPurgeRequest
	if err := c.ShouldBindJSON(&req); err != nil || req.ConfirmID != c.Param("id") {
		r.trashError(c, tree.ErrInvalidOperation)
		return
	}
	user := authmw.MustGetUser(c)
	if user == nil {
		return
	}
	lock := r.treeService.ContentLock()
	lock.Lock()
	ids, err := r.treeService.PurgeTrashPages(req.ConfirmID)
	if err == nil && r.comments != nil {
		if clearErr := r.comments.DeletePages(ids); clearErr != nil {
			r.deletePage.log.Warn("failed to purge page comments", "error", clearErr)
		}
	}
	lock.Unlock()
	if err != nil {
		r.trashError(c, err)
		return
	}
	r.deletePage.log.Info("purged trash entry", "entry", req.ConfirmID, "userID", user.ID)
	c.Status(http.StatusNoContent)
}

func (r *Routes) trashError(c *gin.Context, err error) {
	status, code, msg := http.StatusInternalServerError, "trash_failed", "Trash operation failed"
	switch {
	case errors.Is(err, tree.ErrTrashNotFound):
		status, code, msg = http.StatusNotFound, "trash_not_found", "Trash entry not found"
	case errors.Is(err, tree.ErrPageAlreadyExists):
		status, code, msg = http.StatusConflict, "trash_conflict", "Page ID or destination already in use"
	case errors.Is(err, tree.ErrParentNotFound):
		status, code, msg = http.StatusConflict, "trash_missing_parent", "Original folder no longer exists"
	case errors.Is(err, tree.ErrInvalidOperation):
		status, code, msg = http.StatusBadRequest, "trash_invalid_target", "Invalid destination or confirmation"
	default:
		r.deletePage.log.Error("trash operation failed", "error", err)
	}
	respondWithPageStatusError(c, status, code, msg, msg)
}
