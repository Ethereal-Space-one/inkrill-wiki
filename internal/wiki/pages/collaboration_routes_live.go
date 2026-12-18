package pages

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/coder/websocket"
	"github.com/gin-gonic/gin"
	"github.com/perber/wiki/internal/http/middleware/utils"
)

const (
	collaborationPoll                      = 2 * time.Second
	sessionEnded      websocket.StatusCode = 4401
	identityChanged   websocket.StatusCode = 4403
	pageUnavailable   websocket.StatusCode = 4404
)

type collaborationRoom struct {
	id   string
	refs int // protected by collaborationRoutes.mu

	// Serialize snapshots, successful PUTs and external-change detection for
	// this page. Never hold the room mutex while writing to a socket.
	mu              sync.Mutex
	clients         map[string]*liveClient
	version         string
	lastRead        time.Time
	presencePending bool
}

// Old connections can still be draining while restored users sign in. Keep
// both membership and queued messages isolated even for identical page IDs.
type collaborationRoomKey struct {
	id             string
	restoreStarted <-chan struct{}
}

// PUT may race the last client leaving. Keep exactly one room for that page
// until all outstanding requests and sockets have finished.
func (h *collaborationRoutes) acquire(id string, restoreStarted <-chan struct{}) (*collaborationRoom, func()) {
	h.mu.Lock()
	defer h.mu.Unlock()
	key := collaborationRoomKey{id, restoreStarted}
	room := h.rooms[key]
	if room == nil {
		room = &collaborationRoom{id: id, clients: make(map[string]*liveClient)}
		h.rooms[key] = room
	}
	room.refs++
	return room, func() {
		h.mu.Lock()
		defer h.mu.Unlock()
		room.refs--
		if room.refs == 0 {
			delete(h.rooms, key)
		}
	}
}

type liveMember struct {
	collaborationIdentity
	ClientID string `json:"clientId"`
	Anchor   *int32 `json:"anchor,omitempty"`
	Head     *int32 `json:"head,omitempty"`
	Version  string `json:"version,omitempty"`
}

type liveClient struct {
	liveMember
	messages chan liveFrame
	stop     chan websocket.StatusCode
}

func (cl *liveClient) disconnect(code websocket.StatusCode) {
	select {
	case cl.stop <- code:
	default:
	}
}

type liveFrame struct {
	data []byte
	page bool
}

func (cl *liveClient) send(frame liveFrame) {
	select {
	case cl.messages <- frame:
	default:
		// A lagging client must re-fetch a snapshot instead of missing edits.
		cl.disconnect(websocket.StatusTryAgainLater)
	}
}

type pageEvent struct {
	Type            string            `json:"type"`
	Page            CollaborationPage `json:"page"`
	ClientID        string            `json:"clientId"`
	PreviousVersion string            `json:"previousVersion,omitempty"`
	Username        string            `json:"username,omitempty"`
}

func (r *collaborationRoom) broadcast(event any) {
	// These event types contain only strings, integers, booleans and slices.
	data, _ := json.Marshal(event)
	_, page := event.(pageEvent)
	for _, cl := range r.clients {
		cl.send(liveFrame{data, page})
	}
}

func (r *collaborationRoom) publish(page CollaborationPage, clientID, previous, username string) {
	r.lastRead = time.Now()
	if len(r.clients) == 0 {
		return
	}
	if r.version != page.Version {
		r.version = page.Version
		for _, cl := range r.clients {
			cl.Anchor, cl.Head, cl.Version = nil, nil, ""
		}
		r.notifyPresence()
	}
	// A history warning belongs to the writer's HTTP result, not the document.
	page.RevisionFailed = false
	r.broadcast(pageEvent{Type: "page", Page: page, ClientID: clientID, PreviousVersion: previous, Username: username})
}

// Coalesce cursor bursts across all tabs. Each client sees ordered page and
// presence frames from the same bounded queue.
func (r *collaborationRoom) notifyPresence() {
	if r.presencePending || len(r.clients) == 0 {
		return
	}
	r.presencePending = true
	time.AfterFunc(75*time.Millisecond, func() {
		r.mu.Lock()
		defer r.mu.Unlock()
		r.presencePending = false
		members := make([]liveMember, 0, len(r.clients))
		for _, cl := range r.clients {
			members = append(members, cl.liveMember)
		}
		sort.Slice(members, func(i, j int) bool { return members[i].ClientID < members[j].ClientID })
		r.broadcast(gin.H{"type": "presence", "members": members})
	})
}

func (r *collaborationRoom) join(pages *CollaborationPages, cl *liveClient) websocket.StatusCode {
	r.mu.Lock()
	defer r.mu.Unlock()
	page, err := pages.ReadCollaborationPage(r.id)
	if pages.restoring() {
		return sessionEnded
	}
	if err != nil {
		return pageUnavailable
	}
	if old := r.clients[cl.ClientID]; old != nil {
		if cl.UserID != old.UserID {
			return identityChanged
		}
		old.disconnect(websocket.StatusGoingAway)
	}
	r.clients[cl.ClientID] = cl
	if r.version != page.Version {
		r.publish(page, "", "", "")
	} else {
		data, _ := json.Marshal(pageEvent{Type: "page", Page: page})
		cl.send(liveFrame{data, true})
	}
	r.notifyPresence()
	return 0
}

func (r *collaborationRoom) leave(cl *liveClient) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.clients[cl.ClientID] == cl {
		delete(r.clients, cl.ClientID)
		r.notifyPresence()
	}
}

// Only one disk read per room per interval, regardless of the number of tabs.
// This also catches restores, regular editor saves and direct file changes.
func (r *collaborationRoom) refresh(pages *CollaborationPages) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if time.Since(r.lastRead) < collaborationPoll {
		return
	}
	r.lastRead = time.Now()
	page, err := pages.ReadCollaborationPage(r.id)
	if pages.restoring() {
		return
	}
	if err != nil {
		for _, cl := range r.clients {
			cl.disconnect(pageUnavailable)
		}
		return
	}
	if page.Version != r.version {
		r.publish(page, "", "", "")
	}
}

func (r *collaborationRoom) readCursors(conn *websocket.Conn, cl *liveClient) {
	defer cl.disconnect(websocket.StatusNormalClosure)
	conn.SetReadLimit(1024)
	for {
		kind, data, err := conn.Read(context.Background())
		if err != nil {
			return
		}
		if kind != websocket.MessageText || !cl.CanEdit {
			continue
		}
		// ProseMirror positions include node boundaries. Validate nonnegative
		// integers and the baseline here. The editor checks its actual node size.
		var frame struct {
			Type    string `json:"type"`
			Anchor  *int32 `json:"anchor"`
			Head    *int32 `json:"head"`
			Version string `json:"version"`
		}
		dec := json.NewDecoder(bytes.NewReader(data))
		dec.DisallowUnknownFields()
		if dec.Decode(&frame) != nil || dec.Decode(new(any)) != io.EOF || frame.Type != "cursor" ||
			frame.Anchor == nil || frame.Head == nil || *frame.Anchor < 0 || *frame.Head < 0 {
			continue
		}
		r.mu.Lock()
		if r.clients[cl.ClientID] == cl && frame.Version == r.version {
			cl.Anchor, cl.Head, cl.Version = frame.Anchor, frame.Head, frame.Version
			r.notifyPresence()
		}
		r.mu.Unlock()
	}
}

func (cl *liveClient) validate(session browserSession) websocket.StatusCode {
	id, err := session.identity()
	if err != nil {
		return sessionEnded
	}
	if id != cl.collaborationIdentity {
		return identityChanged
	}
	return 0
}

func (r *collaborationRoom) stream(conn *websocket.Conn, cl *liveClient, session browserSession, pages *CollaborationPages) websocket.StatusCode {
	go r.readCursors(conn, cl)
	tick := time.NewTicker(collaborationPoll / 2)
	defer tick.Stop()
	ping := time.NewTicker(25 * time.Second)
	defer ping.Stop()
	for {
		select {
		case <-pages.restoreStarted:
			return sessionEnded
		case code := <-cl.stop:
			return code
		case <-tick.C:
			if code := cl.validate(session); code != 0 {
				return code
			}
			r.refresh(pages)
		case <-ping.C:
			ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			err := conn.Ping(ctx)
			cancel()
			if err != nil {
				return websocket.StatusGoingAway
			}
		case msg := <-cl.messages:
			if msg.page {
				if code := cl.validate(session); code != 0 {
					return code
				}
			}
			select {
			case <-pages.restoreStarted:
				return sessionEnded
			case code := <-cl.stop:
				return code
			default:
			}
			ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			err := conn.Write(ctx, websocket.MessageText, msg.data)
			cancel()
			if err != nil {
				return websocket.StatusGoingAway
			}
		}
	}
}

// @Summary Subscribe to live page snapshots and presence
// @Description Same-origin WebSocket for authenticated browser sessions. Editors may submit cursor offsets only. Use PUT for writes. Save events include the authenticated username. A site restore closes existing connections with 4401.
// @Tags pages
// @Param id path string true "Page ID"
// @Param clientId query string true "Per-tab UUID"
// @Success 101 "WebSocket upgrade"
// @Failure 503 {object} CollaborationFailure "Site restore in progress"
// @Router /pages/{id}/collaboration/live [get]
func (h *collaborationRoutes) live(c *gin.Context) {
	pages := h.enter(c)
	if pages == nil {
		return
	}
	session, id, ok := h.session(c)
	if !ok {
		return
	}
	clientID := c.Query("clientId")
	if !validClientID(clientID) {
		c.AbortWithStatusJSON(http.StatusBadRequest, gin.H{"error": "Invalid client ID"})
		return
	}
	// Also require a browser Origin and match the scheme behind TLS proxies.
	// websocket.Accept verifies the host and port independently.
	scheme := "http://"
	if secure, _ := utils.RequireSecure(c, true); secure {
		scheme = "https://"
	}
	if !strings.EqualFold(c.GetHeader("Origin"), scheme+c.Request.Host) {
		c.AbortWithStatusJSON(http.StatusForbidden, gin.H{"error": "Same origin required"})
		return
	}
	conn, err := websocket.Accept(c.Writer, c.Request, nil)
	if err != nil {
		return
	}
	defer func() { _ = conn.CloseNow() }()
	room, release := h.acquire(c.Param("id"), pages.restoreStarted)
	defer release()
	cl := &liveClient{
		liveMember: liveMember{collaborationIdentity: id, ClientID: clientID},
		messages:   make(chan liveFrame, 16), stop: make(chan websocket.StatusCode, 1),
	}
	code := room.join(pages, cl)
	if code == 0 {
		code = room.stream(conn, cl, session, pages)
		room.leave(cl)
	}
	_ = conn.Close(code, "")
}
