package pages_test

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/perber/wiki/internal/comments"
	"github.com/perber/wiki/internal/core/auth"
	"github.com/perber/wiki/internal/core/tree"
	httpinternal "github.com/perber/wiki/internal/http"
	authmw "github.com/perber/wiki/internal/http/middleware/auth"
	"github.com/perber/wiki/internal/http/middleware/security"
	"github.com/perber/wiki/internal/wiki/pages"
)

func TestCommentRoutesRequireLocalInlineMode(t *testing.T) {
	for _, opts := range []httpinternal.RouterOptions{
		{EnableInlineEditing: true},
		{EnableCollaboration: true},
		{EnableCollaboration: true, EnableInlineEditing: true, AuthDisabled: true},
		{EnableCollaboration: true, EnableInlineEditing: true, HTTPRemoteUser: httpinternal.HTTPRemoteUserConfig{Enabled: true}},
	} {
		engine := gin.New()
		pages.NewRoutes(pages.RoutesConfig{Comments: &comments.Store{}}).RegisterRoutes(httpinternal.RouterContext{Engine: engine, Base: engine, Opts: opts})
		for _, r := range engine.Routes() {
			if strings.Contains(r.Path, "/comment") {
				t.Fatalf("registered route %s outside inline local login", r.Path)
			}
		}
	}
}

type commentFixture struct {
	*liveFixture
	url    string
	create pages.CommentCreate
}

func setupComments(t *testing.T) *commentFixture {
	t.Helper()
	f := setupLiveMode(t, true)
	db, err := comments.NewStore(f.storageDir)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := db.Close(); err != nil {
			t.Error(err)
		}
	})
	// Use the real bearer-key injector as well as cookie authentication.
	keys, err := auth.NewAPIKeyStore(f.storageDir)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := keys.Close(); err != nil {
			t.Error(err)
		}
	})
	engine := gin.New()
	engine.Use(authmw.InjectAPIKeyUser(authmw.APIKeyConfig{Service: auth.NewAPIKeyService(keys, f.AuthService)}))
	pages.NewRoutes(pages.RoutesConfig{Comments: db, UpdatePage: f.update.UpdatePageUseCase, AuthService: f.AuthService}).RegisterRoutes(httpinternal.RouterContext{
		Engine: engine, Base: engine.Group("/wiki"),
		AuthCookies: authmw.NewAuthCookies(true, time.Hour, 24*time.Hour),
		CSRFCookie:  security.NewCSRFCookie(true, time.Hour),
		Opts:        httpinternal.RouterOptions{EnableCollaboration: true, EnableInlineEditing: true, WriteGate: f.gate},
	})
	f.router = engine
	f.page, err = f.update.SaveCollaborationPage(t.Context(), f.editor.User.ID, f.page.ID, f.page.Version, "**墨溪**\n\n讨论")
	if err != nil {
		t.Fatal(err)
	}
	in := pages.CommentCreate{
		UserID: f.editor.User.ID, RequestID: uuid.NewString(), Body: "请 @viewer 确认", Mentions: []string{f.viewer.User.ID},
		Version: f.page.Version, Anchor: comments.Anchor{Quote: "墨溪\n讨论", Count: 1},
	}
	return &commentFixture{f, "/pages/" + f.page.ID + "/comments", in}
}

func (f *commentFixture) call(t *testing.T, headers http.Header, method, path string, body any, want int, result any) {
	t.Helper()
	data, err := json.Marshal(body)
	if err != nil {
		t.Fatal(err)
	}
	req := httptest.NewRequest(method, "/wiki/api"+path, bytes.NewReader(data))
	req.Header = headers.Clone()
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	f.router.ServeHTTP(rec, req)
	if rec.Code != want {
		t.Fatalf("%s %s got %d, want %d: %s", method, path, rec.Code, want, rec.Body.String())
	}
	if rec.Code == 200 {
		if rec.Header().Get("Cache-Control") != "no-store" || strings.Contains(rec.Body.String(), "@example.org") || strings.Contains(rec.Body.String(), `"email"`) {
			t.Fatalf("private data exposed or cached: %s", rec.Body.String())
		}
	}
	if result != nil {
		if err := json.Unmarshal(rec.Body.Bytes(), result); err != nil {
			t.Fatal(err)
		}
	}
}

func TestCommentLocalSessionAndRoles(t *testing.T) {
	f := setupComments(t)
	ed, viewer := liveHeaders(f.editor), liveHeaders(f.viewer)
	key := http.Header{"Authorization": {"Bearer " + f.apiKey}}
	for _, path := range []string{f.url, "/comment-members", "/comment-notifications"} {
		f.call(t, liveHeaders(nil), "GET", path, nil, 401, nil)
		f.call(t, key, "GET", path, nil, 403, nil)
	}
	noCSRF := ed.Clone()
	noCSRF.Del("X-CSRF-Token")
	f.call(t, noCSRF, "POST", f.url, f.create, 403, nil)
	f.call(t, key, "POST", f.url, f.create, 403, nil)
	f.call(t, viewer, "POST", f.url, f.create, 403, nil)
	f.call(t, viewer, "GET", "/comment-members", nil, 403, nil)
	f.call(t, viewer, "POST", f.url+"/any/replies", nil, 403, nil)
	f.call(t, viewer, "PUT", f.url+"/any/resolved", nil, 403, nil)
	wrong := f.create
	wrong.UserID = f.viewer.User.ID
	f.call(t, ed, "POST", f.url, wrong, 403, nil)
	if _, err := f.UserService().InviteUser("pending", "pending@example.org", auth.RoleViewer); err != nil {
		t.Fatal(err)
	}
	var members []comments.Member
	f.call(t, ed, "GET", "/comment-members", nil, 200, &members)
	if len(members) != 2 || members[0].ID != f.editor.User.ID || members[1].ID != f.viewer.User.ID {
		t.Fatalf("directory: %+v", members)
	}
	u := f.editor.User
	if _, err := f.UserService().UpdateUser(u.ID, u.Username, u.Email, "", auth.RoleViewer); err != nil {
		t.Fatal(err)
	}
	f.call(t, ed, "POST", f.url, f.create, 403, nil)
	var list pages.CommentList
	f.call(t, ed, "GET", f.url, nil, 200, &list)
	if list.CanEdit || len(list.Threads) != 0 {
		t.Fatalf("demoted author: %+v", list)
	}
	if _, err := f.UserService().UpdateUser(u.ID, u.Username, u.Email, "", auth.RoleAdmin); err != nil {
		t.Fatal(err)
	}
	f.call(t, ed, "POST", f.url, f.create, 200, nil)
	f.call(t, ed, "GET", f.url, nil, 200, &list)
	if !list.CanEdit || len(list.Threads) != 1 {
		t.Fatalf("administrator: %+v", list)
	}
}

func TestCommentDiscussionAndInbox(t *testing.T) {
	f := setupComments(t)
	ed, viewer := liveHeaders(f.editor), liveHeaders(f.viewer)
	var failure pages.CommentFailure
	post := f.create
	post.Body = "无提及"
	f.call(t, ed, "POST", f.url, post, 400, &failure)
	if failure.Code != "member" {
		t.Fatalf("unexpected code: %s", failure.Code)
	}
	f.call(t, ed, "POST", f.url, map[string]string{"author": "forged"}, 400, nil)
	var thread comments.Thread
	f.call(t, ed, "POST", f.url, f.create, 200, &thread)
	f.call(t, ed, "POST", f.url, f.create, 200, &thread)
	if thread.ID == "" || thread.Revision != 1 || len(thread.Messages) != 1 || thread.Messages[0].Author.ID != f.editor.User.ID {
		t.Fatalf("post: %+v", thread)
	}
	var list pages.CommentList
	f.call(t, viewer, "GET", f.url, nil, 200, &list)
	if list.CanEdit || list.UserID != f.viewer.User.ID || len(list.Threads) != 1 || list.Threads[0].Anchor != f.create.Anchor {
		t.Fatalf("reader: %+v", list)
	}
	if after, err := f.update.ReadCollaborationPage(f.page.ID); err != nil || after != f.page {
		t.Fatalf("comment changed Markdown: %+v %v", after, err)
	}

	var in comments.Inbox
	f.call(t, viewer, "GET", "/comment-notifications", nil, 200, &in)
	if in.UserID != f.viewer.User.ID || in.Unread != 1 || len(in.Items) != 1 || in.Items[0].Title != f.page.Title || in.Items[0].Path != f.page.Path || in.Items[0].Kind != "mention" {
		t.Fatalf("inbox: %+v", in)
	}
	read := pages.CommentRead{UserID: f.viewer.User.ID, IDs: []string{in.Items[0].ID}}
	f.call(t, ed, "PUT", "/comment-notifications/read", read, 403, nil)
	f.call(t, viewer, "PUT", "/comment-notifications/read", read, 200, &in)
	if in.Unread != 0 || !in.Items[0].Read {
		t.Fatalf("unread: %+v", in)
	}

	base := f.url + "/" + thread.ID
	reply := pages.CommentReply{UserID: f.editor.User.ID, Revision: thread.Revision, RequestID: uuid.NewString(), Body: "回复"}
	status := pages.CommentResolve{UserID: f.editor.User.ID, Resolved: new(true), Revision: 1}
	missingRevision := reply
	missingRevision.Revision = 0
	f.call(t, ed, "POST", base+"/replies", missingRevision, 400, &failure)
	f.call(t, ed, "POST", base+"/replies", reply, 200, &thread)
	f.call(t, ed, "PUT", base+"/resolved", status, 409, &failure)
	if failure.Code != "stale" {
		t.Fatalf("unexpected code: %s", failure.Code)
	}
	status.Revision = thread.Revision
	f.call(t, ed, "PUT", base+"/resolved", status, 200, &thread)
	if !thread.Resolved {
		t.Fatal("resolution not saved")
	}
	reply.RequestID = uuid.NewString()
	f.call(t, ed, "POST", base+"/replies", reply, 409, &failure)
	if failure.Code != "resolved" {
		t.Fatalf("unexpected code: %s", failure.Code)
	}
	status.Resolved = new(false)
	status.Revision = thread.Revision
	f.call(t, ed, "PUT", base+"/resolved", status, 200, &thread)
	f.call(t, ed, "POST", base+"/replies", reply, 409, &failure)
	if failure.Code != "stale" {
		t.Fatalf("old reply bypassed a resolve-reopen cycle: %s", failure.Code)
	}
	if thread.Resolved || thread.Revision != 4 || len(thread.Messages) != 2 {
		t.Fatalf("reopen: %+v", thread)
	}
	f.call(t, viewer, "GET", "/comment-notifications", nil, 200, &in)
	if in.Unread != 3 || in.Items[0].Kind != "reopened" {
		t.Fatalf("missing status notices: %+v", in)
	}
}

func TestCommentStaleSelectionAndRestore(t *testing.T) {
	f := setupComments(t)
	ed := liveHeaders(f.editor)
	after, err := f.update.SaveCollaborationPage(t.Context(), f.editor.User.ID, f.page.ID, f.page.Version, f.page.Content+" 已修改")
	if err != nil {
		t.Fatal(err)
	}
	f.call(t, ed, "POST", f.url, f.create, 409, nil)
	f.create.Version = after.Version
	f.gate.Engage()
	f.call(t, ed, "POST", f.url, f.create, 503, nil)
	resume, err := f.PauseSessionsForRestore()
	if err != nil {
		t.Fatal(err)
	}
	resume()
	f.gate.Disengage()
	f.call(t, ed, "POST", f.url, f.create, 401, nil)
	renewed, err := f.IssueSessionForUser(f.editor.User.ID)
	if err != nil {
		t.Fatal(err)
	}
	f.call(t, liveHeaders(renewed), "POST", f.url, f.create, 409, nil)
	var list pages.CommentList
	f.call(t, liveHeaders(renewed), "GET", f.url, nil, 200, &list)
	if len(list.Threads) != 0 {
		t.Fatal("stale comments persisted")
	}
}

func TestCommentTrashAndRestore(t *testing.T) {
	f := setupComments(t)
	ed, viewer := liveHeaders(f.editor), liveHeaders(f.viewer)
	var thread comments.Thread
	f.call(t, ed, "POST", f.url, f.create, 200, &thread)
	reply := pages.CommentReply{UserID: f.editor.User.ID, Revision: thread.Revision, RequestID: uuid.NewString(), Body: "回复"}
	other, err := f.tree.CreateNode(f.editor.User.ID, nil, "其他页", "other", pageKind())
	if err != nil {
		t.Fatal(err)
	}
	f.call(t, ed, "POST", "/pages/"+*other+"/comments/"+thread.ID+"/replies", reply, 404, nil)

	preview, err := f.tree.PreviewDeletion(f.page.ID)
	if err != nil {
		t.Fatal(err)
	}
	lock := f.tree.ContentLock()
	lock.Lock()
	err = f.tree.TrashNode(tree.TrashActor{ID: f.editor.User.ID, Username: f.editor.User.Username}, f.page.ID, f.page.PageVersion, false, preview)
	lock.Unlock()
	if err != nil {
		t.Fatal(err)
	}
	f.call(t, ed, "GET", f.url, nil, 404, nil)
	f.call(t, ed, "POST", f.url, f.create, 404, nil)
	f.call(t, ed, "POST", f.url+"/"+thread.ID+"/replies", reply, 404, nil)
	var in comments.Inbox
	f.call(t, viewer, "GET", "/comment-notifications", nil, 200, &in)
	if len(in.Items) != 0 || in.Unread != 0 {
		t.Fatalf("recycled notices visible: %+v", in)
	}
	// A stale browser action must not clear the hidden notice.
	f.call(t, viewer, "PUT", "/comment-notifications/read", pages.CommentRead{UserID: f.viewer.User.ID, IDs: []string{thread.Messages[0].ID}}, 200, nil)
	trash, err := f.tree.ListTrash()
	if err != nil || len(trash) != 1 {
		t.Fatalf("trash: %+v %v", trash, err)
	}
	lock.Lock()
	_, err = f.tree.RestoreTrash(trash[0].ID, tree.TrashTarget{Slug: "moved"}, func([]string) error { return nil })
	lock.Unlock()
	if err != nil {
		t.Fatal(err)
	}
	f.call(t, viewer, "GET", "/comment-notifications", nil, 200, &in)
	if in.Unread != 1 || in.Items[0].Path != "/moved" || in.Items[0].ThreadID != thread.ID {
		t.Fatalf("restored notices: %+v", in)
	}
	f.call(t, ed, "POST", f.url+"/"+thread.ID+"/replies", reply, 200, &thread)
	if len(thread.Messages) != 2 {
		t.Fatalf("restored discussion: %+v", thread)
	}
}
