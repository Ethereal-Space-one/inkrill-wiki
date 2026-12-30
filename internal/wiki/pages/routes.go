package pages

import (
	"context"
	"net/http"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/perber/wiki/internal/comments"
	coreauth "github.com/perber/wiki/internal/core/auth"
	"github.com/perber/wiki/internal/core/markdown"
	sharederrors "github.com/perber/wiki/internal/core/shared/errors"
	"github.com/perber/wiki/internal/core/tree"
	httpinternal "github.com/perber/wiki/internal/http"
	"github.com/perber/wiki/internal/http/dto"
	authmw "github.com/perber/wiki/internal/http/middleware/auth"
)

const (
	pagesIdRoutePath         = "/pages/:id"
	errInvalidRequestUserMsg = "Invalid request"
	errInvalidRequestLogMsg  = "invalid request"
)

// Routes is the RouteRegistrar for the pages domain.
type Routes struct {
	comments           *comments.Store
	trashRetentionDays int
	revokeShares       func(context.Context, []string) error
	treeService        *tree.TreeService
	createPage         *CreatePageUseCase
	updatePage         *UpdatePageUseCase
	deletePage         *DeletePageUseCase
	movePage           *MovePageUseCase
	convertPage        *ConvertPageUseCase
	copyPage           *CopyPageUseCase
	queries            *PageQueries
	pageViewByID       *GetPageViewByIDUseCase
	pageViewByPath     *GetPageViewByPathUseCase
	sortPages          *SortPagesUseCase
	ensurePath         *EnsurePathUseCase
	suggestSlug        *SuggestSlugUseCase
	previewRefactor    *PreviewPageRefactorUseCase
	applyRefactor      *ApplyPageRefactorUseCase
	pinPage            *PinPageUseCase
	addFavorite        *AddFavoriteUseCase
	removeFavorite     *RemoveFavoriteUseCase
	listFavorites      *ListFavoritesUseCase
	userResolver       *coreauth.UserResolver
	authService        *coreauth.AuthService
}

// RoutesConfig holds the dependencies required to build a Routes instance.
type RoutesConfig struct {
	Comments           *comments.Store
	TrashRetentionDays int
	RevokeShares       func(context.Context, []string) error
	TreeService        *tree.TreeService
	CreatePage         *CreatePageUseCase
	UpdatePage         *UpdatePageUseCase
	DeletePage         *DeletePageUseCase
	MovePage           *MovePageUseCase
	ConvertPage        *ConvertPageUseCase
	CopyPage           *CopyPageUseCase
	Queries            *PageQueries
	PageViewByID       *GetPageViewByIDUseCase
	PageViewByPath     *GetPageViewByPathUseCase
	SortPages          *SortPagesUseCase
	EnsurePath         *EnsurePathUseCase
	SuggestSlug        *SuggestSlugUseCase
	PreviewRefactor    *PreviewPageRefactorUseCase
	ApplyRefactor      *ApplyPageRefactorUseCase
	PinPage            *PinPageUseCase
	AddFavorite        *AddFavoriteUseCase
	RemoveFavorite     *RemoveFavoriteUseCase
	ListFavorites      *ListFavoritesUseCase
	UserResolver       *coreauth.UserResolver
	AuthService        *coreauth.AuthService
}

// NewRoutes constructs the pages RouteRegistrar.
func NewRoutes(cfg RoutesConfig) *Routes {
	return &Routes{
		comments:           cfg.Comments,
		trashRetentionDays: cfg.TrashRetentionDays, revokeShares: cfg.RevokeShares,
		treeService:     cfg.TreeService,
		createPage:      cfg.CreatePage,
		updatePage:      cfg.UpdatePage,
		deletePage:      cfg.DeletePage,
		movePage:        cfg.MovePage,
		convertPage:     cfg.ConvertPage,
		copyPage:        cfg.CopyPage,
		queries:         cfg.Queries,
		pageViewByID:    cfg.PageViewByID,
		pageViewByPath:  cfg.PageViewByPath,
		sortPages:       cfg.SortPages,
		ensurePath:      cfg.EnsurePath,
		suggestSlug:     cfg.SuggestSlug,
		previewRefactor: cfg.PreviewRefactor,
		applyRefactor:   cfg.ApplyRefactor,
		pinPage:         cfg.PinPage,
		addFavorite:     cfg.AddFavorite,
		removeFavorite:  cfg.RemoveFavorite,
		listFavorites:   cfg.ListFavorites,
		userResolver:    cfg.UserResolver,
		authService:     cfg.AuthService,
	}
}

// RegisterRoutes implements RouteRegistrar.
func (r *Routes) RegisterRoutes(ctx httpinternal.RouterContext) {
	opts := ctx.Opts

	// Read routes registered once, gated per request so they can flip between
	// authenticated-only and public without a restart (see APIReadGroup).
	readGroup := ctx.APIReadGroup(r.authService)
	readGroup.GET("/tree", r.handleGetTree)
	readGroup.GET(pagesIdRoutePath, r.handleGetPage)
	readGroup.GET("/pages/lookup", r.handleLookupPath)
	readGroup.GET("/pages/by-path", r.handleGetByPath)
	readGroup.GET("/pages/by-title", r.handleFindByTitle)
	readGroup.GET("/pages/permalink/:id", r.handleResolvePermalink)

	// Everything below needs a real authenticated user regardless of public
	// mode (writes, editor-gated reads, per-user favorites).
	authGroup := ctx.APIAuthGroup(r.authService)
	if opts.EnableCollaboration && !opts.AuthDisabled && !opts.HTTPRemoteUser.Enabled {
		r.registerCollaboration(authGroup, ctx.AuthCookies, opts.WriteGate, opts.EnableInlineEditing)
		if opts.EnableInlineEditing && r.comments != nil {
			r.registerComments(authGroup, ctx)
		}
	}
	trash := authGroup.Group("/trash", authmw.RequireAdmin(opts.AuthDisabled), authmw.RequireCookieSession())
	trash.GET("", r.handleListTrash)
	trash.POST("/:id/restore", r.handleRestoreTrash)
	trash.DELETE("/:id", r.handlePurgeTrash)

	authGroup.GET("/pages/slug-suggestion", authmw.RequireEditorOrAdmin(), r.handleSuggestSlug)
	authGroup.POST("/pages", authmw.RequireEditorOrAdmin(), r.handleCreate)
	authGroup.PUT(pagesIdRoutePath, authmw.RequireEditorOrAdmin(), r.handleUpdate)
	authGroup.GET("/pages/:id/delete-preview", authmw.RequireEditorOrAdmin(), r.handleDeletePreview)
	authGroup.DELETE(pagesIdRoutePath, authmw.RequireEditorOrAdmin(), r.handleDelete)
	authGroup.PUT("/pages/:id/move", authmw.RequireEditorOrAdmin(), r.handleMove)
	authGroup.PUT("/pages/:id/sort", authmw.RequireEditorOrAdmin(), r.handleSort)
	authGroup.PUT("/pages/:id/pin", authmw.RequireEditorOrAdmin(), r.handlePin)
	// Favorites are a personal bookmark, not an editorial action — any
	// authenticated user (already enforced by authGroup) may set their own.
	authGroup.PUT("/pages/:id/favorite", r.handleAddFavorite)
	authGroup.DELETE("/pages/:id/favorite", r.handleRemoveFavorite)
	authGroup.GET("/favorites", r.handleListFavorites)
	authGroup.POST("/pages/ensure", authmw.RequireEditorOrAdmin(), r.handleEnsurePath)
	authGroup.POST("/pages/convert/:id", authmw.RequireEditorOrAdmin(), r.handleConvert)
	authGroup.POST("/pages/copy/:id", authmw.RequireEditorOrAdmin(), r.handleCopy)
	if opts.EnableLinkRefactor {
		authGroup.POST("/pages/:id/refactor/preview", authmw.RequireEditorOrAdmin(), r.handleRefactorPreview)
		authGroup.POST("/pages/:id/refactor/apply", authmw.RequireEditorOrAdmin(), r.handleRefactorApply)
	}
}

// ─── Handlers ───────────────────────────────────────────────────────────────

func (r *Routes) handleGetTree(c *gin.Context) {
	root := r.treeService.GetTree()
	depthStr := strings.TrimSpace(c.Query("depth"))
	if depthStr == "" {
		c.JSON(http.StatusOK, dto.ToAPINode(root, "", r.userResolver))
		return
	}
	depth, err := strconv.Atoi(depthStr)
	if err != nil {
		depth = -1
	}
	c.JSON(http.StatusOK, dto.ToAPINodeWithDepth(root, "", r.userResolver, depth))
}

// handleGetPage reads a page by stable ID.
//
//	@Summary	Get a page by ID
//	@Description	Returns legacy string properties. Editors and administrators also receive structured YAML property descriptors.
//	@Tags		pages
//	@Produce	json
//	@Param		id path string true "Page ID"
//	@Success	200 {object} dto.Page
//	@Failure	404 {object} pages.PageErrorResponse
//	@Router		/pages/{id} [get]
func (r *Routes) handleGetPage(c *gin.Context) {
	view, err := r.pageViewByID.Execute(c.Request.Context(), GetPageViewByIDInput{
		ID:                 strings.TrimSpace(c.Param("id")),
		IncludeFrontmatter: canEditPageMetadata(c),
	})
	if err != nil {
		respondWithPageError(c, err)
		return
	}
	r.respondPageView(c, view, -1)
}

// handleGetByPath reads a page by its wiki path.
//
//	@Summary	Get a page by path
//	@Description	Returns legacy string properties. Editors and administrators also receive structured YAML property descriptors.
//	@Tags		pages
//	@Produce	json
//	@Param		path query string true "Wiki path"
//	@Success	200 {object} dto.Page
//	@Failure	400 {object} pages.PageErrorResponse
//	@Failure	404 {object} pages.PageErrorResponse
//	@Router		/pages/by-path [get]
func (r *Routes) handleGetByPath(c *gin.Context) {
	view, err := r.pageViewByPath.Execute(c.Request.Context(), GetPageViewByPathInput{
		RoutePath:          strings.TrimSpace(c.Query("path")),
		IncludeFrontmatter: canEditPageMetadata(c),
	})
	if err != nil {
		respondWithPageError(c, err)
		return
	}
	depth := 0
	if view.Page.Kind == tree.NodeKindSection {
		depth = 1
	}
	r.respondPageView(c, view, depth)
}

func (r *Routes) handleFindByTitle(c *gin.Context) {
	title := strings.TrimSpace(c.Query("title"))
	if title == "" {
		respondWithPageStatusError(c, http.StatusBadRequest, ErrCodePageMissingTitle, "Missing title query parameter", "missing title")
		return
	}
	out := r.queries.FindByTitle(title)
	c.JSON(http.StatusOK, out)
}

func (r *Routes) handleLookupPath(c *gin.Context) {
	path := strings.TrimSpace(c.Query("path"))
	lookup, err := r.queries.LookupPath(path)
	if err != nil {
		respondWithPageError(c, err)
		return
	}
	c.JSON(http.StatusOK, lookup)
}

func (r *Routes) handleResolvePermalink(c *gin.Context) {
	id := strings.TrimSpace(c.Param("id"))
	if id == "" {
		respondWithPageStatusError(c, http.StatusBadRequest, ErrCodePageMissingID, "Page ID is required", "page id is required")
		return
	}
	target, err := r.queries.ResolvePermalink(id)
	if err != nil {
		respondWithPageError(c, err)
		return
	}
	c.JSON(http.StatusOK, target)
}

func (r *Routes) handleSuggestSlug(c *gin.Context) {
	title := strings.TrimSpace(c.Query("title"))
	if title == "" {
		respondWithPageStatusError(c, http.StatusBadRequest, ErrCodePageMissingTitle, "Title query param is required", "title query param is required")
		return
	}
	out, err := r.suggestSlug.Execute(c.Request.Context(), SuggestSlugInput{
		ParentID:  strings.TrimSpace(c.Query("parentId")),
		CurrentID: strings.TrimSpace(c.Query("currentId")),
		Title:     title,
	})
	if err != nil {
		respondWithPageError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"slug": out.Slug})
}

func (r *Routes) handleCreate(c *gin.Context) {
	var req struct {
		ParentID *string `json:"parentId"`
		Title    string  `json:"title" binding:"required"`
		Slug     string  `json:"slug" binding:"required"`
		Kind     *string `json:"kind"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		respondWithPageStatusError(c, http.StatusBadRequest, ErrCodePageInvalidRequest, errInvalidRequestUserMsg, errInvalidRequestLogMsg)
		return
	}
	user := authmw.MustGetUser(c)
	if user == nil {
		return
	}
	kind := kindFromString(req.Kind)
	out, err := r.createPage.Execute(c.Request.Context(), CreatePageInput{
		UserID: user.ID, ParentID: req.ParentID, Title: req.Title, Slug: req.Slug, Kind: &kind,
	})
	if err != nil {
		respondWithPageError(c, err)
		return
	}
	r.respondCreation(c, http.StatusCreated, out.Page, out.CreatedVersion)
}

// UpdatePageRequest is the versioned request for saving a page. Use either
// Properties for a legacy string-property replacement, or FrontmatterChanges
// to change individual typed properties without replacing other YAML fields.
type UpdatePageRequest struct {
	Version            string                  `json:"version" binding:"required"`
	Title              string                  `json:"title" binding:"required"`
	Slug               string                  `json:"slug" binding:"required"`
	Content            *string                 `json:"content,omitempty"`
	Tags               []string                `json:"tags,omitempty"`
	Properties         map[string]string       `json:"properties,omitempty"`
	FrontmatterChanges []dto.FrontmatterChange `json:"frontmatterChanges,omitempty"`
}

// handleUpdate saves metadata and optionally page content using optimistic concurrency.
//
//	@Summary	Save a page
//	@Description	An editor or administrator may submit sparse scalar changes using segmented YAML keys, or use the legacy string property map. Supply the page's current version. Changes, body, and tags can be submitted together. Complex YAML nodes are read-only.
//	@Tags		pages
//	@Accept		json
//	@Produce	json
//	@Security	BearerAuth
//	@Param		id path string true "Page ID"
//	@Param		request body pages.UpdatePageRequest true "Versioned page update"
//	@Success	200 {object} dto.Page
//	@Failure	400 {object} object "Invalid request or field validation errors"
//	@Failure	401 {object} dto.LegacyError
//	@Failure	403 {object} dto.LegacyError
//	@Failure	404 {object} pages.PageErrorResponse
//	@Failure	409 {object} pages.PageErrorResponse "Page version conflict"
//	@Router		/pages/{id} [put]
func (r *Routes) handleUpdate(c *gin.Context) {
	id := strings.TrimSpace(c.Param("id"))
	var req UpdatePageRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		respondWithPageStatusError(c, http.StatusBadRequest, ErrCodePageInvalidRequest, errInvalidRequestUserMsg, errInvalidRequestLogMsg)
		return
	}
	if req.Properties != nil && req.FrontmatterChanges != nil {
		respondWithPageStatusError(c, http.StatusBadRequest, ErrCodePageInvalidRequest,
			"Use either properties or frontmatterChanges", "use either properties or frontmatterChanges")
		return
	}
	if err := validatePageMetadataInput(req.Tags, req.Properties); err != nil {
		respondWithPageError(c, err)
		return
	}
	user := authmw.MustGetUser(c)
	if user == nil {
		return
	}

	// Normalize tags to lowercase so the on-disk file is always consistent with
	// what the search index stores. Preserve nil so callers can distinguish
	// "no tags field" (nil → preserve existing) from "empty tags" (non-nil).
	normalizedTags := req.Tags
	if req.Tags != nil {
		normalizedTags = normalizeTagInputs(req.Tags)
	}

	changes := make([]markdown.FrontmatterChange, len(req.FrontmatterChanges))
	for i, change := range req.FrontmatterChanges {
		changes[i] = markdown.FrontmatterChange(change)
	}
	kind := tree.NodeKindPage
	out, err := r.updatePage.Execute(c.Request.Context(), UpdatePageInput{
		UserID: user.ID, ID: id, Version: req.Version, Title: req.Title, Slug: req.Slug,
		Content: req.Content, Kind: &kind,
		Tags: normalizedTags, Properties: req.Properties, FrontmatterChanges: changes,
	})
	if err != nil {
		respondWithPageError(c, err)
		return
	}
	r.respondPage(c, http.StatusOK, out.Page)
}

// DeletePreviewResponse describes the pages and assets included in a deletion.
type DeletePreviewResponse struct {
	Token     string         `json:"token"`
	Pages     int            `json:"pages"`
	Assets    int            `json:"assets"`
	Backlinks []dto.Backlink `json:"backlinks"`
}

// DeletePageResponse acknowledges a successful page deletion.
type DeletePageResponse struct {
	Message string `json:"message"`
}

// handleDeletePreview handles GET /api/pages/{id}/delete-preview.
//
//	@Summary	Preview a page or subtree deletion
//	@Description	Returns the number of affected pages (including the selected page), attachment count and an opaque token covering the page tree, stored documents and attachments. Backlinks list each referring page outside the selection once, with one matching target ID. Show the counts and references when asking for confirmation. Use the token as subtreeToken in DELETE /pages/{id}. This response is never cached.
//	@Description	Requires an editor or administrator with a session cookie, API key or trusted proxy identity. Public access does not open it.
//	@Tags		pages
//	@Produce	json
//	@Security	BearerAuth
//	@Param		id path string true "Page ID"
//	@Success	200 {object} pages.DeletePreviewResponse
//	@Failure	400 {object} pages.PageErrorResponse "Invalid deletion scope"
//	@Failure	401 {object} dto.LegacyError "Authentication failed"
//	@Failure	403 {object} dto.LegacyError "Editor or administrator role required"
//	@Failure	404 {object} pages.PageErrorResponse "Unknown page or root page"
//	@Failure	429 {object} dto.LegacyError "API-key attempts throttled"
//	@Failure	500 {object} object "Preview failed (PageErrorResponse) or authentication middleware failed (LegacyError)"
//	@Failure	503 {object} dto.LegacyError "API-key store unavailable during a live restore"
//	@Router		/pages/{id}/delete-preview [get]
func (r *Routes) handleDeletePreview(c *gin.Context) {
	preview, err := r.deletePage.Preview(strings.TrimSpace(c.Param("id")))
	if err != nil {
		respondWithPageError(c, err)
		return
	}
	c.Header("Cache-Control", "no-store")
	c.JSON(http.StatusOK, preview)
}

// handleDelete handles DELETE /api/pages/{id}.
//
//	@Summary	Move a page or subtree to the trash
//	@Description	Use the page version and the token from GET /pages/{id}/delete-preview that the user reviewed. A page with children requires recursive=true and a subtreeToken. A token supplied for a single page is also checked. After a conflict, reload the page and deletion preview and ask again before retrying.
//	@Description	Requires an editor or administrator. Public access does not open it. Cookie sessions require a matching X-CSRF-Token header.
//	@Tags		pages
//	@Produce	json
//	@Security	BearerAuth
//	@Param		id path string true "Page ID"
//	@Param		version query string true "Current page version"
//	@Param		recursive query boolean false "Include descendants" default(false)
//	@Param		subtreeToken query string false "Preview token, required for recursive deletion"
//	@Success	200 {object} pages.DeletePageResponse
//	@Failure	400 {object} pages.PageErrorResponse "Invalid scope, nonrecursive deletion with children, or missing version or required token"
//	@Failure	401 {object} dto.LegacyError "Authentication failed"
//	@Failure	403 {object} dto.LegacyError "Insufficient role or missing or invalid CSRF token"
//	@Failure	404 {object} pages.PageErrorResponse "Unknown page"
//	@Failure	409 {object} pages.PageErrorResponse "The page version or subtree token has changed (page_version_conflict)"
//	@Failure	429 {object} dto.LegacyError "API-key attempts throttled"
//	@Failure	500 {object} object "Deletion failed (PageErrorResponse) or authentication middleware failed (LegacyError)"
//	@Failure	503 {object} object "Writes blocked during a live restore (ErrorResponse) or API-key store unavailable (LegacyError)"
//	@Router		/pages/{id} [delete]
func (r *Routes) handleDelete(c *gin.Context) {
	id := strings.TrimSpace(c.Param("id"))
	recursive := c.DefaultQuery("recursive", "false") == "true"
	version := c.Query("version")
	user := authmw.MustGetUser(c)
	if user == nil {
		return
	}
	if err := r.deletePage.Execute(c.Request.Context(), DeletePageInput{
		UserID: user.ID, Username: user.Username, ID: id, Version: version, Recursive: recursive, SubtreeToken: c.Query("subtreeToken"),
	}); err != nil {
		respondWithPageError(c, err)
		return
	}
	c.JSON(http.StatusOK, DeletePageResponse{Message: "Page deleted"})
}

func (r *Routes) handleMove(c *gin.Context) {
	id := strings.TrimSpace(c.Param("id"))
	var req struct {
		Version  string `json:"version" binding:"required"`
		ParentID string `json:"parentId"`
		Position *int   `json:"position"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		respondWithPageStatusError(c, http.StatusBadRequest, ErrCodePageInvalidPayload, "Invalid payload", "invalid payload")
		return
	}
	user := authmw.MustGetUser(c)
	if user == nil {
		return
	}
	if err := r.movePage.Execute(c.Request.Context(), MovePageInput{
		UserID: user.ID, ID: id, Version: req.Version, ParentID: req.ParentID, Position: req.Position,
	}); err != nil {
		respondWithPageError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"message": "Page moved"})
}

func (r *Routes) handleSort(c *gin.Context) {
	parentID := strings.TrimSpace(c.Param("id"))
	var req struct {
		OrderedIDs []string `json:"orderedIds"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		respondWithPageStatusError(c, http.StatusBadRequest, ErrCodePageInvalidRequest, errInvalidRequestUserMsg, errInvalidRequestLogMsg)
		return
	}
	if err := r.sortPages.Execute(c.Request.Context(), SortPagesInput{
		ParentID: parentID, OrderedIDs: req.OrderedIDs,
	}); err != nil {
		respondWithPageError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"message": "Pages sorted successfully"})
}

func (r *Routes) handlePin(c *gin.Context) {
	id := strings.TrimSpace(c.Param("id"))
	var req struct {
		Version string `json:"version" binding:"required"`
		Pinned  bool   `json:"pinned"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		respondWithPageStatusError(c, http.StatusBadRequest, ErrCodePageInvalidRequest, errInvalidRequestUserMsg, errInvalidRequestLogMsg)
		return
	}
	out, err := r.pinPage.Execute(c.Request.Context(), PinPageInput{
		ID:      id,
		Version: req.Version,
		Pinned:  req.Pinned,
	})
	if err != nil {
		respondWithPageError(c, err)
		return
	}
	r.respondPage(c, http.StatusOK, out.Page)
}

func (r *Routes) handleAddFavorite(c *gin.Context) {
	id := strings.TrimSpace(c.Param("id"))
	user := authmw.MustGetUser(c)
	if user == nil {
		return
	}
	if err := r.addFavorite.Execute(c.Request.Context(), AddFavoriteInput{
		UserID: user.ID, PageID: id,
	}); err != nil {
		respondWithPageError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"message": "Page favorited"})
}

func (r *Routes) handleRemoveFavorite(c *gin.Context) {
	id := strings.TrimSpace(c.Param("id"))
	user := authmw.MustGetUser(c)
	if user == nil {
		return
	}
	if err := r.removeFavorite.Execute(c.Request.Context(), RemoveFavoriteInput{
		UserID: user.ID, PageID: id,
	}); err != nil {
		respondWithPageError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"message": "Page unfavorited"})
}

func (r *Routes) handleListFavorites(c *gin.Context) {
	user := authmw.MustGetUser(c)
	if user == nil {
		return
	}
	out, err := r.listFavorites.Execute(c.Request.Context(), ListFavoritesInput{UserID: user.ID})
	if err != nil {
		respondWithPageError(c, err)
		return
	}
	apiPages := make([]*dto.Page, 0, len(out.Pages))
	for _, p := range out.Pages {
		apiPage := dto.ToAPIPage(p, r.userResolver)
		r.enrichPageMetadata(c, apiPage)
		apiPages = append(apiPages, apiPage)
	}
	c.JSON(http.StatusOK, gin.H{"pages": apiPages})
}

func (r *Routes) handleEnsurePath(c *gin.Context) {
	var req struct {
		Path  string  `json:"path" binding:"required"`
		Title string  `json:"title" binding:"required"`
		Kind  *string `json:"kind"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		respondWithPageStatusError(c, http.StatusBadRequest, ErrCodePageInvalidRequest, errInvalidRequestUserMsg, errInvalidRequestLogMsg)
		return
	}
	user := authmw.MustGetUser(c)
	if user == nil {
		return
	}
	kind := kindFromString(req.Kind)
	out, err := r.ensurePath.Execute(c.Request.Context(), EnsurePathInput{
		UserID: user.ID, TargetPath: req.Path, TargetTitle: req.Title, Kind: &kind,
	})
	if err != nil {
		respondWithPageError(c, err)
		return
	}
	r.respondCreation(c, http.StatusOK, out.Page, out.CreatedVersion)
}

func (r *Routes) handleConvert(c *gin.Context) {
	id := strings.TrimSpace(c.Param("id"))
	var req struct {
		Kind    string `json:"targetKind" binding:"required"`
		Version string `json:"version" binding:"required"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		respondWithPageStatusError(c, http.StatusBadRequest, ErrCodePageInvalidRequest, errInvalidRequestUserMsg, errInvalidRequestLogMsg)
		return
	}
	if req.Kind != "page" && req.Kind != "section" {
		respondWithPageStatusError(c, http.StatusBadRequest, ErrCodePageInvalidTargetKind, "Invalid targetKind", "invalid target kind")
		return
	}
	user := authmw.MustGetUser(c)
	if user == nil {
		return
	}
	if err := r.convertPage.Execute(c.Request.Context(), ConvertPageInput{
		UserID: user.ID, ID: id, Version: req.Version, TargetKind: tree.NodeKind(req.Kind),
	}); err != nil {
		respondWithPageError(c, err)
		return
	}
	c.Status(http.StatusNoContent)
}

type CopyDraftRequest struct {
	Version            string                  `json:"version" binding:"required"`
	Content            *string                 `json:"content" binding:"required"`
	Tags               []string                `json:"tags,omitempty"`
	FrontmatterChanges []dto.FrontmatterChange `json:"frontmatterChanges,omitempty"`
}

type CopyPageRequest struct {
	SyncHeadingVersion string            `json:"syncHeadingVersion,omitempty"`
	ParentID           *string           `json:"targetParentId"`
	Title              string            `json:"title" binding:"required"`
	Slug               string            `json:"slug" binding:"required"`
	Draft              *CopyDraftRequest `json:"draft,omitempty"`
}

// handleCopy copies a page and its assets, optionally saving a local draft.
//
//	@Summary	Copy a page or save a draft as a new page
//	@Description	For a draft, supply the reviewed source version, the local body, and optional tags and typed property changes. Only the new page is written. For saved pages, syncHeadingVersion optionally updates a matching plain first heading in the copy using the reviewed version. Omit both fields for an unchanged copy.
//	@Tags		pages
//	@Accept		json
//	@Produce	json
//	@Security	BearerAuth
//	@Param		id path string true "Source page ID"
//	@Param		request body pages.CopyPageRequest true "Destination and optional local edits"
//	@Success	201 {object} dto.Page
//	@Failure	400 {object} object "Invalid request or field validation errors"
//	@Failure	401 {object} dto.LegacyError
//	@Failure	403 {object} dto.LegacyError
//	@Failure	404 {object} pages.PageErrorResponse
//	@Failure	409 {object} pages.PageErrorResponse "Source changed since review"
//	@Router		/pages/copy/{id} [post]
func (r *Routes) handleCopy(c *gin.Context) {
	sourceID := strings.TrimSpace(c.Param("id"))
	var req CopyPageRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		respondWithPageStatusError(c, http.StatusBadRequest, ErrCodePageInvalidRequest, errInvalidRequestUserMsg, errInvalidRequestLogMsg)
		return
	}
	user := authmw.MustGetUser(c)
	if user == nil {
		return
	}
	var draft *CopyDraft
	if d := req.Draft; d != nil {
		if err := validatePageMetadataInput(d.Tags, nil); err != nil {
			respondWithPageError(c, err)
			return
		}
		draft = &CopyDraft{Version: d.Version, Content: *d.Content}
		if d.Tags != nil {
			draft.Tags = normalizeTagInputs(d.Tags)
		}
		for _, change := range d.FrontmatterChanges {
			draft.FrontmatterChanges = append(draft.FrontmatterChanges, markdown.FrontmatterChange(change))
		}
	}
	out, err := r.copyPage.Execute(c.Request.Context(), CopyPageInput{
		Draft:              draft,
		SyncHeadingVersion: req.SyncHeadingVersion,
		UserID:             user.ID, SourcePageID: sourceID, TargetParentID: req.ParentID,
		Title: req.Title, Slug: req.Slug,
	})
	if err != nil {
		respondWithPageError(c, err)
		return
	}
	r.respondPage(c, http.StatusCreated, out.Page)
}

func (r *Routes) handleRefactorPreview(c *gin.Context) {
	id := strings.TrimSpace(c.Param("id"))
	var req struct {
		Kind        string  `json:"kind" binding:"required"`
		Title       string  `json:"title"`
		Slug        string  `json:"slug"`
		Content     *string `json:"content"`
		NewParentID *string `json:"parentId"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		respondWithPageStatusError(c, http.StatusBadRequest, ErrCodePageInvalidRequest, errInvalidRequestUserMsg, errInvalidRequestLogMsg)
		return
	}
	out, err := r.previewRefactor.Execute(c.Request.Context(), RefactorPreviewInput{
		PageID: id, Kind: req.Kind, Title: req.Title, Slug: req.Slug,
		Content: req.Content, NewParentID: req.NewParentID,
	})
	if err != nil {
		respondWithPageError(c, err)
		return
	}
	c.JSON(http.StatusOK, out)
}

func (r *Routes) handleRefactorApply(c *gin.Context) {
	id := strings.TrimSpace(c.Param("id"))
	var req struct {
		Version      string  `json:"version" binding:"required"`
		Kind         string  `json:"kind" binding:"required"`
		Title        string  `json:"title"`
		Slug         string  `json:"slug"`
		Content      *string `json:"content"`
		NewParentID  *string `json:"parentId"`
		RewriteLinks bool    `json:"rewriteLinks"`
		Position     *int    `json:"position"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		respondWithPageStatusError(c, http.StatusBadRequest, ErrCodePageInvalidRequest, errInvalidRequestUserMsg, errInvalidRequestLogMsg)
		return
	}
	user := authmw.MustGetUser(c)
	if user == nil {
		return
	}
	page, err := r.applyRefactor.Execute(c.Request.Context(), RefactorApplyInput{
		Version: req.Version,
		UserID:  user.ID,
		RefactorPreviewInput: RefactorPreviewInput{
			PageID: id, Kind: req.Kind, Title: req.Title, Slug: req.Slug,
			Content: req.Content, NewParentID: req.NewParentID,
		},
		RewriteLinks: req.RewriteLinks,
		Position:     req.Position,
	})
	if err != nil {
		respondWithPageError(c, err)
		return
	}
	r.respondPage(c, http.StatusOK, page)
}

func (r *Routes) respondCreation(c *gin.Context, status int, page *tree.Page, createdVersion string) {
	apiPage := dto.ToAPIPage(page, r.userResolver)
	r.enrichPageMetadata(c, apiPage)
	c.JSON(status, struct {
		*dto.Page
		CreatedVersion string `json:"createdVersion,omitempty"`
	}{apiPage, createdVersion})
}

func (r *Routes) respondPage(c *gin.Context, status int, page *tree.Page) {
	apiPage := dto.ToAPIPage(page, r.userResolver)
	r.enrichPageMetadata(c, apiPage)
	c.JSON(status, apiPage)
}

// respondPageView writes a page view as returned by the read endpoints;
// depth limits how many child levels are included (negative: all).
func (r *Routes) respondPageView(c *gin.Context, view *PageView, depth int) {
	apiPage := dto.ToAPIPageWithDepth(view.Page, r.userResolver, depth)
	if user := authmw.TryGetUser(c); user != nil && user.HasRole(coreauth.RoleAdmin) && isOriginalWelcome(view.Page) {
		apiPage.WelcomeTemplate = WelcomeMarkdown
	}
	apiPage.Tags = view.Tags
	apiPage.Properties = view.Properties
	apiPage.FrontmatterFields = dto.ToAPIFrontmatterFields(view.FrontmatterFields)
	c.JSON(http.StatusOK, apiPage)
}

func (r *Routes) enrichPageMetadata(c *gin.Context, page *dto.Page) {
	if page == nil {
		return
	}
	tags, properties, fields := readPageMetadata(r.treeService, page.ID, canEditPageMetadata(c))
	page.Tags, page.Properties = tags, properties
	page.FrontmatterFields = dto.ToAPIFrontmatterFields(fields)
}

func canEditPageMetadata(c *gin.Context) bool {
	user := authmw.TryGetUser(c)
	return user != nil && (user.HasRole(coreauth.RoleAdmin) || user.HasRole(coreauth.RoleEditor))
}

func normalizeTagInputs(tags []string) []string {
	seen := make(map[string]struct{}, len(tags))
	result := make([]string, 0, len(tags))

	for _, tag := range tags {
		normalized := strings.ToLower(strings.TrimSpace(tag))
		if normalized == "" {
			continue
		}
		if _, exists := seen[normalized]; exists {
			continue
		}
		seen[normalized] = struct{}{}
		result = append(result, normalized)
	}

	return result
}

func validatePageMetadataInput(tags []string, properties map[string]string) error {
	ve := sharederrors.NewValidationErrors()
	seenTags := map[string]struct{}{}

	for index, tag := range tags {
		trimmed := strings.TrimSpace(tag)
		field := "tags[" + strconv.Itoa(index) + "]"
		if trimmed == "" {
			ve.Add(field, "Tag must not be empty")
			continue
		}
		if trimmed != tag {
			ve.Add(field, "Tag must not contain leading or trailing whitespace")
			continue
		}
		key := strings.ToLower(trimmed)
		if _, exists := seenTags[key]; exists {
			ve.Add(field, "Tag must be unique")
			continue
		}
		seenTags[key] = struct{}{}
	}

	for rawKey := range properties {
		key := strings.TrimSpace(rawKey)
		field := "properties." + rawKey
		switch {
		case key == "":
			ve.Add(field, "Property key must not be empty")
		case key != rawKey:
			ve.Add(field, "Property key must not contain leading or trailing whitespace")
		case markdown.IsSystemKey(key):
			ve.Add(field, "Property key is reserved")
		}
	}

	if ve.HasErrors() {
		return ve
	}

	return nil
}

// ─── Helpers ────────────────────────────────────────────────────────────────

// kindFromString converts an optional string pointer to a NodeKind.
// Defaults to NodeKindPage when nil or unrecognized.
func kindFromString(s *string) tree.NodeKind {
	if s != nil && *s == string(tree.NodeKindSection) {
		return tree.NodeKindSection
	}
	return tree.NodeKindPage
}
