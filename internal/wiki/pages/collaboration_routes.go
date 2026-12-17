package pages

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"sync"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	coreauth "github.com/perber/wiki/internal/core/auth"
	"github.com/perber/wiki/internal/core/tree"
	authmw "github.com/perber/wiki/internal/http/middleware/auth"
	"github.com/perber/wiki/internal/restore"
)

// All durable writes use the normal HTTP write gate, CSRF, and editor guard.
// The upgraded connection only carries server snapshots and transient presence.
func (r *Routes) registerCollaboration(group *gin.RouterGroup, cookies *authmw.AuthCookies, gate *restore.WriteGate, inline bool) {
	h := &collaborationRoutes{
		pages: r.updatePage, auth: r.authService, cookies: cookies, gate: gate,
		inline: inline, rooms: make(map[collaborationRoomKey]*collaborationRoom),
	}
	g := group.Group(pagesIdRoutePath+"/collaboration", authmw.RequireCookieSession())
	g.GET("", h.get)
	g.PUT("", authmw.RequireEditorOrAdmin(), h.put)
	g.GET("/live", h.live)
}

type collaborationRoutes struct {
	pages   *UpdatePageUseCase
	auth    *coreauth.AuthService
	cookies *authmw.AuthCookies
	gate    *restore.WriteGate
	inline  bool
	mu      sync.Mutex
	rooms   map[collaborationRoomKey]*collaborationRoom
}

// The HTTP write gate does not cover GET or upgraded sockets. Capture its
// signal before validating credentials and retain it across any lock waits.
func (h *collaborationRoutes) enter(c *gin.Context) *CollaborationPages {
	pages := h.pages.CollaborationPages(h.auth.CollaborationGeneration, h.gate.RestoreStarted())
	pages.allowSections = h.inline
	if pages.restoring() {
		collaborationError(c, errCollaborationRestoring)
		return nil
	}
	return pages
}

type collaborationIdentity struct {
	UserID   string `json:"userId"`
	Username string `json:"username"`
	CanEdit  bool   `json:"canEdit"`
}

type CollaborationResponse struct {
	collaborationIdentity
	Page CollaborationPage `json:"page"`
}

type CollaborationFailure struct {
	Message string `json:"message"`
}

type CollaborationWrite struct {
	Version  string  `json:"version"`
	Content  *string `json:"content"`
	ClientID string  `json:"clientId"`
	UserID   string  `json:"userId"`
}

type browserSession struct {
	auth            *coreauth.AuthService
	access, refresh string
}

func (s browserSession) identity() (collaborationIdentity, error) {
	u, err := s.auth.ValidateBrowserSession(s.access, s.refresh)
	if err != nil {
		return collaborationIdentity{}, err
	}
	return collaborationIdentity{
		UserID: u.ID, Username: u.Username,
		CanEdit: u.HasRole(coreauth.RoleEditor) || u.HasRole(coreauth.RoleAdmin),
	}, nil
}

// Read both HttpOnly cookies, even when the general auth middleware succeeded.
// Never infer the user's identity from the URL, client ID, or an incoming frame.
func (h *collaborationRoutes) session(c *gin.Context) (browserSession, collaborationIdentity, bool) {
	c.Header("Cache-Control", "no-store")
	access, _ := h.cookies.ReadAccess(c)
	refresh, _ := h.cookies.ReadRefresh(c)
	s := browserSession{auth: h.auth, access: access, refresh: refresh}
	id, err := s.identity()
	caller := authmw.TryGetUser(c)
	if err != nil || caller == nil || id.UserID != caller.ID {
		c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"error": "Invalid browser session"})
		return browserSession{}, collaborationIdentity{}, false
	}
	return s, id, true
}

func collaborationError(c *gin.Context, err error) {
	switch {
	case errors.Is(err, errCollaborationRestoring):
		c.JSON(http.StatusServiceUnavailable, CollaborationFailure{"Collaboration paused during site restore."})
	case errors.Is(err, ErrCollaborationConflict):
		c.JSON(http.StatusConflict, CollaborationFailure{"Page changed. Reload before saving."})
	case errors.Is(err, ErrCollaborationUnsupported):
		c.JSON(http.StatusUnprocessableEntity, CollaborationFailure{"This page cannot be edited live."})
	case errors.Is(err, tree.ErrPageNotFound):
		c.JSON(http.StatusNotFound, CollaborationFailure{"Page not found."})
	default:
		respondWithPageError(c, err)
	}
}

// @Summary Read a Markdown collaboration snapshot
// @Description Requires local browser login and enabled collaboration. Returns the signed-in user's current permissions.
// @Tags pages
// @Produce json
// @Param id path string true "Page ID"
// @Success 200 {object} CollaborationResponse
// @Failure 404,422 {object} CollaborationFailure
// @Failure 503 {object} CollaborationFailure "Site restore in progress"
// @Router /pages/{id}/collaboration [get]
func (h *collaborationRoutes) get(c *gin.Context) {
	pages := h.enter(c)
	if pages == nil {
		return
	}
	_, id, ok := h.session(c)
	if !ok {
		return
	}
	page, err := pages.ReadCollaborationPage(c.Param("id"))
	if err != nil {
		collaborationError(c, err)
		return
	}
	c.JSON(http.StatusOK, CollaborationResponse{id, page})
}

func validClientID(id string) bool {
	return len(id) == 36 && uuid.Validate(id) == nil && id == strings.ToLower(id)
}

// @Summary Save a Markdown collaboration snapshot
// @Description Local browser editors only. The expected user ID guards against account switches. The version binds the site generation and expires across restores. Empty content clears the body.
// @Tags pages
// @Accept json
// @Produce json
// @Param id path string true "Page ID"
// @Param X-CSRF-Token header string true "CSRF cookie value"
// @Param input body CollaborationWrite true "Versioned page body"
// @Success 200 {object} CollaborationResponse
// @Failure 400,404,409,422 {object} CollaborationFailure
// @Failure 503 {object} object "Site restore in progress"
// @Router /pages/{id}/collaboration [put]
func (h *collaborationRoutes) put(c *gin.Context) {
	pages := h.enter(c)
	if pages == nil {
		return
	}
	var input CollaborationWrite
	dec := json.NewDecoder(http.MaxBytesReader(c.Writer, c.Request.Body, 16<<20))
	dec.DisallowUnknownFields()
	if dec.Decode(&input) != nil || dec.Decode(new(any)) != io.EOF || input.Content == nil ||
		input.Version == "" || !validClientID(input.ClientID) {
		c.JSON(http.StatusBadRequest, CollaborationFailure{errInvalidRequestUserMsg})
		return
	}

	room, release := h.acquire(c.Param("id"), pages.restoreStarted)
	defer release()
	room.mu.Lock()
	// Re-read the current user after decoding the request and waiting for any
	// preceding save. Never write as a different account after a tab switch.
	_, id, ok := h.session(c)
	if !ok {
		room.mu.Unlock()
		return
	}
	member := room.clients[input.ClientID]
	if !id.CanEdit || id.UserID != input.UserID || (member != nil && member.UserID != id.UserID) {
		room.mu.Unlock()
		c.AbortWithStatusJSON(http.StatusForbidden, gin.H{"error": "Editor session changed"})
		return
	}
	page, err := pages.SaveCollaborationPage(c.Request.Context(), id.UserID, room.id, input.Version, *input.Content)
	if err == nil {
		room.publish(page, input.ClientID, input.Version, id.Username)
	}
	room.mu.Unlock()
	if err != nil {
		collaborationError(c, err)
		return
	}
	c.JSON(http.StatusOK, CollaborationResponse{id, page})
}
