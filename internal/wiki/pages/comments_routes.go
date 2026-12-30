package pages

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"sort"

	"github.com/gin-gonic/gin"
	"github.com/perber/wiki/internal/comments"
	"github.com/perber/wiki/internal/core/tree"
	httpinternal "github.com/perber/wiki/internal/http"
	authmw "github.com/perber/wiki/internal/http/middleware/auth"
)

// Comments are private to local browser sessions, even on a public site.
// Neither public shares nor API keys grant access to this discussion space.
func (r *Routes) registerComments(group *gin.RouterGroup, ctx httpinternal.RouterContext) {
	h := &commentRoutes{collaborationRoutes: &collaborationRoutes{
		pages: r.updatePage, auth: r.authService, cookies: ctx.AuthCookies,
		gate: ctx.Opts.WriteGate, inline: ctx.Opts.EnableInlineEditing,
	}, store: r.comments}
	g := group.Group("", authmw.RequireCookieSession())
	threads := g.Group(pagesIdRoutePath + "/comments")
	threads.GET("", h.list)
	threads.POST("", authmw.RequireEditorOrAdmin(), h.create)
	threads.POST("/:threadId/replies", authmw.RequireEditorOrAdmin(), h.reply)
	threads.PUT("/:threadId/resolved", authmw.RequireEditorOrAdmin(), h.resolve)
	g.GET("/comment-members", authmw.RequireEditorOrAdmin(), h.members)
	g.GET("/comment-notifications", h.notifications)
	g.PUT("/comment-notifications/read", h.markRead)
}

type commentRoutes struct {
	*collaborationRoutes
	store *comments.Store
}

type CommentList struct {
	UserID  string            `json:"userId"`
	CanEdit bool              `json:"canEdit"`
	Threads []comments.Thread `json:"threads"`
}

type CommentReply struct {
	Revision  int      `json:"revision"`
	UserID    string   `json:"userId"`
	RequestID string   `json:"requestId"`
	Body      string   `json:"body"`
	Mentions  []string `json:"mentions"`
}

type CommentCreate struct {
	UserID    string          `json:"userId"`
	RequestID string          `json:"requestId"`
	Body      string          `json:"body"`
	Mentions  []string        `json:"mentions"`
	Anchor    comments.Anchor `json:"anchor"`
	Version   string          `json:"version"`
}

type CommentResolve struct {
	UserID   string `json:"userId"`
	Resolved *bool  `json:"resolved"`
	Revision int    `json:"revision"`
}

type CommentRead struct {
	UserID string   `json:"userId"`
	IDs    []string `json:"ids"`
}

type CommentFailure struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

var errCommentForbidden = errors.New("comment permission changed")

func commentError(c *gin.Context, err error) {
	status, reason, message := http.StatusServiceUnavailable, "unavailable", "Comments are temporarily unavailable."
	switch {
	case errors.Is(err, comments.ErrInvalid):
		status, reason, message = http.StatusBadRequest, "invalid", "Invalid comment request."
	case errors.Is(err, comments.ErrMember):
		status, reason, message = http.StatusBadRequest, "member", "Check the mentioned members."
	case errors.Is(err, comments.ErrResolved):
		status, reason, message = http.StatusConflict, "resolved", "This discussion has been resolved."
	case errors.Is(err, comments.ErrStale):
		status, reason, message = http.StatusConflict, "stale", "The selection or discussion has changed."
	case errors.Is(err, comments.ErrMissing), errors.Is(err, tree.ErrPageNotFound), errors.Is(err, ErrCollaborationUnsupported):
		status, reason, message = http.StatusNotFound, "missing", "Page or discussion not found."
	case errors.Is(err, errCommentForbidden):
		status, reason, message = http.StatusForbidden, "forbidden", "Your account or permissions have changed."
	}
	c.AbortWithStatusJSON(status, CommentFailure{Code: reason, Message: message})
}

func commentInput(c *gin.Context, v any) bool {
	d := json.NewDecoder(http.MaxBytesReader(c.Writer, c.Request.Body, 64<<10))
	d.DisallowUnknownFields()
	if d.Decode(v) != nil || d.Decode(new(any)) != io.EOF {
		commentError(c, comments.ErrInvalid)
		return false
	}
	return true
}

// Resolve only current tree entries, including renamed/moved pages. This
// avoids reading every Markdown file on each notification refresh.
func (h *commentRoutes) currentPages(ids []string) (map[string]comments.Page, error) {
	routes, err := h.pages.tree.RoutesByIDs(ids)
	if err != nil {
		return nil, err
	}
	found := make(map[string]comments.Page, len(routes))
	for _, r := range routes {
		if r.Kind == tree.NodeKindPage || (h.inline && r.Kind == tree.NodeKindSection) {
			found[r.ID] = comments.Page{Title: r.Title, Path: "/" + r.RoutePath}
		}
	}
	return found, nil
}

func (h *commentRoutes) requirePage(id string) error {
	pages, err := h.currentPages([]string{id})
	if err != nil {
		return err
	}
	if _, ok := pages[id]; !ok {
		return comments.ErrMissing
	}
	return nil
}

func commentResult(c *gin.Context, pages *CollaborationPages, result any, err error) {
	if pages.restoring() {
		err = errCollaborationRestoring
	}
	if err != nil {
		commentError(c, err)
		return
	}
	c.JSON(http.StatusOK, result)
}

// @Summary List discussions on a live page
// @Description Requires local browser login, collaboration and inline editing. Viewers can read discussions. Editors and administrators can post and change their status.
// @Tags comments
// @Produce json
// @Param id path string true "Page ID"
// @Success 200 {object} CommentList
// @Failure 401,403 {object} object
// @Failure 404,503 {object} CommentFailure
// @Router /pages/{id}/comments [get]
func (h *commentRoutes) list(c *gin.Context) {
	pages := h.enter(c)
	if pages == nil {
		return
	}
	_, user, ok := h.session(c)
	if !ok {
		return
	}
	if err := h.requirePage(c.Param("id")); err != nil {
		commentError(c, err)
		return
	}
	threads, err := h.store.List(c.Request.Context(), c.Param("id"))
	commentResult(c, pages, CommentList{UserID: user.UserID, CanEdit: user.CanEdit, Threads: threads}, err)
}

// Query the current identity store on every use. An offline invite or a
// deleted account is not a valid recipient. Never expose email or login data.
func (h *commentRoutes) directory() (map[string]comments.Member, error) {
	users, err := h.auth.UserService().GetUsers()
	if err != nil {
		return nil, err
	}
	members := make(map[string]comments.Member, len(users))
	for _, u := range users {
		if !u.MustSetPassword {
			members[u.ID] = comments.Member{ID: u.ID, Username: u.Username}
		}
	}
	return members, nil
}

// @Summary List available mention targets
// @Description Active usernames and IDs only. Local browser editors and administrators.
// @Tags comments
// @Produce json
// @Success 200 {array} comments.Member
// @Failure 401,403,503 {object} object
// @Router /comment-members [get]
func (h *commentRoutes) members(c *gin.Context) {
	pages := h.enter(c)
	if pages == nil {
		return
	}
	_, user, ok := h.session(c)
	if !ok {
		return
	}
	if !user.CanEdit {
		commentError(c, errCommentForbidden)
		return
	}
	members, err := h.directory()
	result := make([]comments.Member, 0, len(members))
	for _, member := range members {
		result = append(result, member)
	}
	sort.Slice(result, func(i, j int) bool { return result[i].Username < result[j].Username })
	commentResult(c, pages, result, err)
}

// @Summary Start a discussion at a text selection
// @Description Uses the saved collaboration version and a lowercase request UUID. Limits in UTF-16 units: 1000 for rendered quote, 64 per context and 2000 for comment text. Select up to 50 active members named in the text.
// @Tags comments
// @Accept json
// @Produce json
// @Param id path string true "Page ID"
// @Param X-CSRF-Token header string true "CSRF cookie value"
// @Param input body CommentCreate true "Comment and anchor"
// @Success 200 {object} comments.Thread
// @Failure 401,403 {object} object
// @Failure 400,404,409,503 {object} CommentFailure
// @Router /pages/{id}/comments [post]
func (h *commentRoutes) create(c *gin.Context) {
	var in CommentCreate
	if !commentInput(c, &in) {
		return
	}
	h.mutate(c, comments.Mutation{UserID: in.UserID, RequestID: in.RequestID, Body: in.Body, Mentions: in.Mentions, Version: in.Version, Anchor: &in.Anchor})
}

// @Summary Reply to an open discussion
// @Description Editors and administrators. Supply the last reviewed thread revision. Maximum 2000 UTF-16 units and 50 explicit mentions. Reuse a lowercase request UUID only for an exact retry.
// @Tags comments
// @Accept json
// @Produce json
// @Param id path string true "Page ID"
// @Param threadId path string true "Discussion ID"
// @Param X-CSRF-Token header string true "CSRF cookie value"
// @Param input body CommentReply true "Reply"
// @Success 200 {object} comments.Thread
// @Failure 401,403 {object} object
// @Failure 400,404,409,503 {object} CommentFailure
// @Router /pages/{id}/comments/{threadId}/replies [post]
func (h *commentRoutes) reply(c *gin.Context) {
	var in CommentReply
	if !commentInput(c, &in) {
		return
	}
	h.mutate(c, comments.Mutation{UserID: in.UserID, RequestID: in.RequestID, Body: in.Body, Mentions: in.Mentions, Revision: in.Revision, ThreadID: c.Param("threadId")})
}

// @Summary Resolve or reopen a discussion
// @Description Editors and administrators. A concurrent reply or status change invalidates the expected thread revision.
// @Tags comments
// @Accept json
// @Produce json
// @Param id path string true "Page ID"
// @Param threadId path string true "Discussion ID"
// @Param X-CSRF-Token header string true "CSRF cookie value"
// @Param input body CommentResolve true "Target status and expected revision"
// @Success 200 {object} comments.Thread
// @Failure 401,403 {object} object
// @Failure 400,404,409,503 {object} CommentFailure
// @Router /pages/{id}/comments/{threadId}/resolved [put]
func (h *commentRoutes) resolve(c *gin.Context) {
	var in CommentResolve
	if !commentInput(c, &in) {
		return
	}
	if in.Resolved == nil {
		commentError(c, comments.ErrInvalid)
		return
	}
	h.mutate(c, comments.Mutation{UserID: in.UserID, ThreadID: c.Param("threadId"), Resolved: in.Resolved, Revision: in.Revision})
}

func (h *commentRoutes) mutate(c *gin.Context, m comments.Mutation) {
	pages := h.enter(c)
	if pages == nil {
		return
	}
	session, user, ok := h.session(c)
	if !ok {
		return
	}
	if !user.CanEdit || user.UserID != m.UserID {
		commentError(c, errCommentForbidden)
		return
	}
	m.PageID = c.Param("id")
	thread, err := h.apply(c.Request.Context(), pages, session, m)
	commentResult(c, pages, thread, err)
}

func (h *commentRoutes) apply(ctx context.Context, pages *CollaborationPages, session browserSession, m comments.Mutation) (comments.Thread, error) {
	// Keep page validation and posting together with respect to edits,
	// trash, purge and restore. Do not hold this lock during network I/O.
	lock := pages.tree.ContentLock()
	lock.Lock()
	defer lock.Unlock()
	if pages.restoring() {
		return comments.Thread{}, errCollaborationRestoring
	}
	if m.Anchor != nil {
		page, err := pages.tree.GetPage(m.PageID)
		if err != nil {
			return comments.Thread{}, err
		}
		generation, err := pages.generation()
		if err != nil {
			return comments.Thread{}, err
		}
		snapshot, err := pages.collaborationPage(page, generation)
		if err != nil {
			return comments.Thread{}, err
		}
		if m.Version == "" {
			return comments.Thread{}, comments.ErrInvalid
		}
		if m.Version != snapshot.Version {
			return comments.Thread{}, comments.ErrStale
		}
	} else if err := h.requirePage(m.PageID); err != nil {
		return comments.Thread{}, err
	}
	return h.store.Apply(ctx, m, func() (map[string]comments.Member, error) {
		if pages.restoring() {
			return nil, errCollaborationRestoring
		}
		// The connection may have waited for another save or a user change.
		user, err := session.identity()
		if err != nil || !user.CanEdit || user.UserID != m.UserID {
			return nil, errCommentForbidden
		}
		return h.directory()
	})
}

// @Summary Get the signed-in member's discussion inbox
// @Description Unread first, up to 100 items. Notices on deleted pages are hidden.
// @Tags comments
// @Produce json
// @Success 200 {object} comments.Inbox
// @Failure 401,403,503 {object} object
// @Router /comment-notifications [get]
func (h *commentRoutes) notifications(c *gin.Context) {
	h.inbox(c, nil)
}

// @Summary Mark selected notices in the current member's inbox read
// @Description Supply 1 to 100 notification IDs. Only the currently visible unread notices for this browser session are marked read.
// @Tags comments
// @Accept json
// @Produce json
// @Param X-CSRF-Token header string true "CSRF cookie value"
// @Param input body CommentRead true "Notice IDs"
// @Success 200 {object} comments.Inbox
// @Failure 401,403 {object} object
// @Failure 400,503 {object} CommentFailure
// @Router /comment-notifications/read [put]
func (h *commentRoutes) markRead(c *gin.Context) {
	var in CommentRead
	if !commentInput(c, &in) {
		return
	}
	h.inbox(c, &in)
}

func (h *commentRoutes) inbox(c *gin.Context, in *CommentRead) {
	pages := h.enter(c)
	if pages == nil {
		return
	}
	_, user, ok := h.session(c)
	if !ok {
		return
	}
	if in != nil && in.UserID != user.UserID {
		commentError(c, errCommentForbidden)
		return
	}
	ctx := c.Request.Context()
	result, err := h.store.Inbox(ctx, user.UserID, h.currentPages)
	if err == nil && in != nil {
		ids, checkErr := result.Listed(in.IDs)
		if checkErr != nil {
			commentError(c, checkErr)
			return
		}
		if len(ids) > 0 {
			if err = h.store.MarkRead(ctx, user.UserID, ids); err == nil {
				result, err = h.store.Inbox(ctx, user.UserID, h.currentPages)
			}
		}
	}
	commentResult(c, pages, result, err)
}
