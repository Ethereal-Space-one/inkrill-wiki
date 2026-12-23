package pages_test

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/perber/wiki/internal/core/auth"
	"github.com/perber/wiki/internal/core/markdown"
	"github.com/perber/wiki/internal/core/revision"
	"github.com/perber/wiki/internal/core/tree"
	httpinternal "github.com/perber/wiki/internal/http"
	authmw "github.com/perber/wiki/internal/http/middleware/auth"
	"github.com/perber/wiki/internal/http/middleware/security"
	"github.com/perber/wiki/internal/restore"
	"github.com/perber/wiki/internal/wiki/pages"
)

type liveFixture struct {
	*testDeps
	*auth.AuthService
	router         http.Handler
	page           pages.CollaborationPage
	url            string
	update         *pages.CollaborationPages
	editor, viewer *auth.AuthToken
	apiKey         string
	gate           *restore.WriteGate
}

func setupLive(t *testing.T) *liveFixture {
	t.Helper()
	return setupLiveMode(t, false)
}

func setupLiveMode(t *testing.T, inline bool) *liveFixture {
	t.Helper()
	deps, update, page := newCollaborationPage(t)
	users, err := auth.NewUserStore(deps.storageDir)
	if err != nil {
		t.Fatal(err)
	}
	store, err := auth.NewSessionStore(deps.storageDir)
	if err != nil {
		t.Fatal(err)
	}
	sessions := auth.NewSessionManager(store, strings.Repeat("x", 32), time.Hour, 24*time.Hour)
	service := auth.NewAuthService(auth.NewUserService(users), sessions, nil)
	t.Cleanup(func() {
		if err := service.Close(); err != nil {
			t.Error(err)
		}
	})
	issue := func(role string) *auth.AuthToken {
		u, err := service.UserService().CreateUser(role, role+"@example.org", "test-only", role)
		if err != nil {
			t.Fatal(err)
		}
		token, err := sessions.IssueSession(u)
		if err != nil {
			t.Fatal(err)
		}
		return token
	}
	editor, viewer := issue(auth.RoleEditor), issue(auth.RoleViewer)
	keys, err := auth.NewAPIKeyStore(deps.storageDir)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := keys.Close(); err != nil {
			t.Error(err)
		}
	})
	api := auth.NewAPIKeyService(keys, service)
	_, key, err := api.CreateAPIKey(auth.CreateAPIKeyParams{Name: "test", UserID: editor.User.ID, CreatedBy: editor.User.ID, Role: auth.RoleEditor})
	if err != nil {
		t.Fatal(err)
	}
	engine := gin.New()
	engine.Use(authmw.InjectAPIKeyUser(authmw.APIKeyConfig{Service: api}))
	gate := restore.NewWriteGate()
	update = update.CollaborationPages(service.CollaborationGeneration, gate.RestoreStarted())
	page, err = update.ReadCollaborationPage(page.ID)
	if err != nil {
		t.Fatal(err)
	}
	routes := pages.NewRoutes(pages.RoutesConfig{UpdatePage: update.UpdatePageUseCase, AuthService: service})
	routes.RegisterRoutes(httpinternal.RouterContext{
		Engine: engine, Base: engine.Group("/wiki"),
		AuthCookies: authmw.NewAuthCookies(true, time.Hour, 24*time.Hour),
		CSRFCookie:  security.NewCSRFCookie(true, time.Hour),
		Opts:        httpinternal.RouterOptions{EnableCollaboration: true, EnableInlineEditing: inline, WriteGate: gate},
	})
	return &liveFixture{deps, service, engine, page, "/wiki/api/pages/" + page.ID + "/collaboration", update, editor, viewer, key, gate}
}

func liveHeaders(token *auth.AuthToken) http.Header {
	h := http.Header{}
	if token != nil {
		h.Set("Cookie", "leafwiki_at="+token.Token+"; leafwiki_rt="+token.RefreshToken+"; leafwiki_csrf=test")
		h.Set("X-CSRF-Token", "test")
	}
	return h
}

func (f *liveFixture) request(t *testing.T, headers http.Header, body string, want int) pages.CollaborationResponse {
	t.Helper()
	method := http.MethodGet
	if body != "" {
		method = http.MethodPut
	}
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(method, f.url, strings.NewReader(body))
	req.Header = headers.Clone()
	req.Header.Set("Content-Type", "application/json")
	f.router.ServeHTTP(rec, req)
	if rec.Code != want {
		t.Fatalf("%s status %d, want %d: %s", method, rec.Code, want, rec.Body.String())
	}
	var out pages.CollaborationResponse
	if want == 200 {
		if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
			t.Fatal(err)
		}
	}
	return out
}

func (f *liveFixture) writeBody(userID, tab string) string {
	return fmt.Sprintf(`{"content":"👋墨溪","version":%q,"userId":%q,"clientId":%q}`, f.page.Version, userID, tab)
}

func TestCollaborationRequiresLocalLoginMode(t *testing.T) {
	for _, opts := range []httpinternal.RouterOptions{
		{},
		{EnableCollaboration: true, AuthDisabled: true},
		{EnableCollaboration: true, HTTPRemoteUser: httpinternal.HTTPRemoteUserConfig{Enabled: true}},
	} {
		engine := gin.New()
		pages.NewRoutes(pages.RoutesConfig{}).RegisterRoutes(httpinternal.RouterContext{Engine: engine, Base: engine, Opts: opts})
		for _, route := range engine.Routes() {
			if strings.Contains(route.Path, "/collaboration") {
				t.Errorf("unexpected route %s in disabled or non-local mode", route.Path)
			}
		}
	}
}

func TestCollaborationSectionRequiresInlineMode(t *testing.T) {
	f := setupLive(t)
	if err := f.tree.ConvertNode("owner", f.page.ID, tree.NodeKindSection, f.page.PageVersion); err != nil {
		t.Fatal(err)
	}
	f.request(t, liveHeaders(f.editor), "", http.StatusUnprocessableEntity)
	f.request(t, liveHeaders(f.editor), f.writeBody(f.editor.User.ID, uuid.NewString()), http.StatusUnprocessableEntity)
}

func TestCollaborationSectionGuardsAndLiveRead(t *testing.T) {
	f := setupLiveMode(t, true)
	tab := uuid.NewString()
	headers := liveHeaders(f.editor)
	old := f.writeBody(f.editor.User.ID, tab)
	if err := f.tree.ConvertNode("owner", f.page.ID, tree.NodeKindSection, f.page.PageVersion); err != nil {
		t.Fatal(err)
	}
	// A conversion retains the ID and path. The old page token cannot write
	// the section index even when its body and frontmatter are unchanged.
	f.request(t, headers, old, http.StatusConflict)
	read := f.request(t, liveHeaders(f.viewer), "", http.StatusOK)
	if read.CanEdit || read.Page.Version == f.page.Version || read.Page.Content != f.page.Content {
		t.Fatalf("viewer snapshot after conversion: %+v", read)
	}
	f.page = read.Page
	body := f.writeBody(f.editor.User.ID, tab)
	f.request(t, liveHeaders(f.viewer), f.writeBody(f.viewer.User.ID, tab), http.StatusForbidden)
	f.request(t, liveHeaders(nil), body, http.StatusUnauthorized)
	noCSRF := headers.Clone()
	noCSRF.Del("X-CSRF-Token")
	f.request(t, noCSRF, body, http.StatusForbidden)
	server := httptest.NewServer(f.router)
	t.Cleanup(server.Close)
	viewer := f.connect(t, server.URL, f.viewer, uuid.NewString())
	saved := f.request(t, headers, body, http.StatusOK)
	event := readLiveEvent(t, viewer, "page")
	if !saved.CanEdit || event.Page != saved.Page || event.PreviousVersion != f.page.Version {
		t.Fatalf("section broadcast: %+v, saved: %+v", event, saved)
	}
	f.request(t, headers, body, http.StatusConflict)
	f.url = "/wiki/api/pages/root/collaboration"
	f.request(t, headers, "", http.StatusUnprocessableEntity)
	f.request(t, headers, body, http.StatusUnprocessableEntity)
}

func TestCollaborationSectionPreservesChildrenMetadataAndHistory(t *testing.T) {
	f := setupLiveMode(t, true)
	create := pages.NewCreatePageUseCase(f.tree, f.slug, f.orchestrator(), slog.Default(), nil)
	section, err := create.Execute(t.Context(), pages.CreatePageInput{
		UserID: "owner", Title: "Guides", Slug: "guides", Kind: sectionKind(),
	})
	if err != nil {
		t.Fatal(err)
	}
	id := section.Page.ID
	f.url = "/wiki/api/pages/" + id + "/collaboration"
	headers := liveHeaders(f.editor)
	f.page = f.request(t, headers, "", http.StatusOK).Page
	if f.page.ID != id || f.page.Path != "/guides" || f.page.Content != "" {
		t.Fatalf("new section: %+v", f.page)
	}
	// A change only to the YAML on disk must invalidate the old baseline.
	dir := filepath.Join(f.storageDir, "root", "guides")
	index := filepath.Join(dir, "index.md")
	raw, err := f.tree.ReadPageRaw(id)
	if err != nil {
		t.Fatal(err)
	}
	raw = strings.Replace(raw, "---\n", "---\ntags: [guides]\nextra:\n  priority: 2\n  notes: [one, two]\n", 1)
	meta, _, _, err := markdown.ParseFrontmatter(raw)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(index, []byte(raw), 0o644); err != nil {
		t.Fatal(err)
	}
	f.request(t, headers, f.writeBody(f.editor.User.ID, uuid.NewString()), http.StatusConflict)
	f.page = f.request(t, headers, "", http.StatusOK).Page
	child, err := create.Execute(t.Context(), pages.CreatePageInput{
		UserID: "owner", Title: "Install", Slug: "install", ParentID: &id, Kind: pageKind(),
	})
	if err != nil {
		t.Fatal(err)
	}
	if got := f.request(t, headers, "", http.StatusOK).Page; got != f.page {
		t.Fatalf("creating a child invalidated the introduction: %+v", got)
	}
	orderFile := filepath.Join(dir, ".order.json")
	order, err := os.ReadFile(orderFile)
	if err != nil {
		t.Fatal(err)
	}
	saved := f.request(t, headers, f.writeBody(f.editor.User.ID, uuid.NewString()), http.StatusOK).Page
	if saved.Content != "👋墨溪" || saved.Version == f.page.Version {
		t.Fatalf("unexpected saved section: %+v", saved)
	}
	page, err := f.tree.GetPage(id)
	if err != nil || page.Kind != tree.NodeKindSection || len(page.Children) != 1 || page.Children[0].ID != child.Page.ID {
		t.Fatalf("section tree changed: %+v, %v", page, err)
	}
	stored, body, _, err := markdown.ParseFrontmatter(page.RawContent)
	if err != nil || body != saved.Content || !reflect.DeepEqual(stored.ExtraFields, meta.ExtraFields) ||
		stored.LeafWikiID != id || stored.LeafWikiTitle != "Guides" || stored.LeafWikiLastAuthorID != f.editor.User.ID {
		t.Fatalf("unexpected section index: %s, %v", page.RawContent, err)
	}
	if after, err := os.ReadFile(orderFile); err != nil || string(after) != string(order) {
		t.Fatalf("changed section order: %q, %v", after, err)
	}
	if after, err := f.tree.ReadPageRaw(child.Page.ID); err != nil || after != child.Page.RawContent {
		t.Fatalf("changed child contents: %q, %v", after, err)
	}
	// Revisions decode integer-valued YAML fields from JSON as int64.
	wantMeta := map[string]any{
		"tags":  []any{"guides"},
		"extra": map[string]any{"priority": int64(2), "notes": []any{"one", "two"}},
	}
	latest, err := f.revision.GetLatestRevision(id)
	if err != nil || latest.Type != revision.RevisionTypeContentUpdate || latest.AuthorID != f.editor.User.ID ||
		latest.Kind != string(tree.NodeKindSection) || !reflect.DeepEqual(latest.ExtraFrontmatter, wantMeta) {
		t.Fatalf("section history: %+v, %v", latest, err)
	}
	snapshot, err := f.revision.GetRevisionSnapshot(id, latest.ID)
	if err != nil || snapshot.Content != saved.Content {
		t.Fatalf("section history body: %+v, %v", snapshot, err)
	}
}

func TestCollaborationHTTPGuards(t *testing.T) {
	f := setupLive(t)
	tab := uuid.NewString()
	editor, viewer := liveHeaders(f.editor), liveHeaders(f.viewer)
	body := f.writeBody(f.editor.User.ID, tab)
	f.request(t, http.Header{}, "", 401)
	bearer := http.Header{"Authorization": {"Bearer " + f.apiKey}}
	f.request(t, bearer, "", 403)
	f.request(t, bearer, body, 403)
	noCSRF := editor.Clone()
	noCSRF.Del("X-CSRF-Token")
	f.request(t, noCSRF, body, 403)
	f.request(t, viewer, f.writeBody(f.viewer.User.ID, tab), 403)
	f.request(t, editor, f.writeBody(f.viewer.User.ID, tab), 403)
	f.request(t, editor, strings.Replace(body, `"content":"👋墨溪",`, "", 1), 400)
	f.request(t, editor, body+body, 400)
	mismatch := *f.viewer
	mismatch.RefreshToken = f.editor.RefreshToken
	f.request(t, liveHeaders(&mismatch), "", 401)
	read := f.request(t, viewer, "", 200)
	if read.CanEdit || read.UserID != f.viewer.User.ID || read.Page != f.page {
		t.Fatalf("viewer snapshot: %+v", read)
	}
	saved := f.request(t, editor, body, 200)
	if !saved.CanEdit || saved.UserID != f.editor.User.ID || saved.Page.Content != "👋墨溪" || saved.Page.Version == f.page.Version {
		t.Fatalf("editor snapshot: %+v", saved)
	}
	f.request(t, editor, body, 409)
	if err := f.RevokeRefreshToken(f.editor.RefreshToken); err != nil {
		t.Fatal(err)
	}
	f.request(t, editor, "", 401)
	f.request(t, editor, body, 401)
}

type collaborationEvent struct {
	Type, ClientID, PreviousVersion, Username string
	Page                                      pages.CollaborationPage
	Members                                   []struct {
		UserID, Username, Version string
		CanEdit                   bool
		Anchor, Head              *int
	}
}

func readLiveEvent(t *testing.T, ws *websocket.Conn, want string) collaborationEvent {
	t.Helper()
	ctx, cancel := context.WithTimeout(t.Context(), 6*time.Second)
	defer cancel()
	for {
		var event collaborationEvent
		if err := wsjson.Read(ctx, ws, &event); err != nil {
			t.Fatalf("awaiting %s: %v", want, err)
		}
		if event.Type == want {
			return event
		}
	}
}

func expectLiveClose(t *testing.T, ws *websocket.Conn, want websocket.StatusCode) {
	t.Helper()
	ctx, cancel := context.WithTimeout(t.Context(), 6*time.Second)
	defer cancel()
	for {
		var event collaborationEvent
		if err := wsjson.Read(ctx, ws, &event); err != nil {
			if websocket.CloseStatus(err) != want {
				t.Fatalf("want close %d, got %v", want, err)
			}
			return
		}
		if event.Type == "page" {
			t.Fatal("unexpected page after revocation or deletion")
		}
	}
}

func (f *liveFixture) connect(t *testing.T, origin string, user *auth.AuthToken, client string) *websocket.Conn {
	t.Helper()
	headers := liveHeaders(user)
	headers.Set("Origin", origin)
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	conn, _, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(origin, "http")+f.url+"/live?clientId="+client, &websocket.DialOptions{HTTPHeader: headers})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = conn.CloseNow() })
	first := readLiveEvent(t, conn, "page")
	if first.Page != f.page || first.PreviousVersion != "" || first.Username != "" {
		t.Fatalf("initial snapshot: %+v", first)
	}
	return conn
}

func TestCollaborationBroadcastAndExternalChanges(t *testing.T) {
	f := setupLive(t)
	server := httptest.NewServer(f.router)
	t.Cleanup(server.Close)
	tab := uuid.NewString()
	headers := liveHeaders(f.editor)
	headers.Set("Origin", "https://other.example.org")
	_, resp, err := websocket.Dial(t.Context(), "ws"+strings.TrimPrefix(server.URL, "http")+f.url+"/live?clientId="+tab, &websocket.DialOptions{HTTPHeader: headers})
	if err == nil || resp == nil || resp.StatusCode != 403 {
		t.Fatalf("wrong Origin: %v, %v", resp, err)
	}
	editor := f.connect(t, server.URL, f.editor, tab)
	viewer := f.connect(t, server.URL, f.viewer, uuid.NewString())
	saved := f.request(t, liveHeaders(f.editor), f.writeBody(f.editor.User.ID, tab), 200).Page
	for _, conn := range []*websocket.Conn{editor, viewer} {
		ev := readLiveEvent(t, conn, "page")
		if ev.ClientID != tab || ev.Page != saved || ev.Page.Content != "👋墨溪" || ev.PreviousVersion != f.page.Version || ev.Username != f.editor.User.Username {
			t.Fatalf("save broadcast: %+v", ev)
		}
		// Joining and saving can coalesce into a single presence snapshot.
		// Observe both members on the new baseline before testing cursor delivery.
		members := readLiveEvent(t, conn, "presence").Members
		if len(members) != 2 {
			t.Fatalf("expected both tabs after save: %+v", members)
		}
	}
	current := f.request(t, liveHeaders(f.editor), "", 200).Page
	if current != saved {
		t.Fatalf("PUT and GET baselines differ: %+v / %+v", saved, current)
	}
	cursor := gin.H{"type": "cursor", "anchor": 3, "head": 5, "version": current.Version}
	if err := wsjson.Write(t.Context(), viewer, cursor); err != nil {
		t.Fatal(err)
	}
	if err := wsjson.Write(t.Context(), editor, gin.H{"type": "page", "content": "discard me", "username": "spoof"}); err != nil {
		t.Fatal(err)
	}
	if err := wsjson.Write(t.Context(), editor, cursor); err != nil {
		t.Fatal(err)
	}
	found := false
	members := readLiveEvent(t, viewer, "presence").Members
	for _, member := range members {
		if member.UserID == f.viewer.User.ID && (member.CanEdit || member.Anchor != nil) {
			t.Fatalf("viewer cursor: %+v", member)
		}
		if member.UserID == f.editor.User.ID && member.Anchor != nil {
			if !member.CanEdit || member.Username != f.editor.User.Username || *member.Anchor != 3 || member.Head == nil || *member.Head != 5 || member.Version != current.Version {
				t.Fatalf("editor cursor: %+v", member)
			}
			found = true
		}
	}
	if !found {
		t.Fatalf("editor cursor missing: %+v", members)
	}
	// An ordinary editor write must be seen by the open room without a PUT.
	content := "outside collaboration"
	updated, err := f.update.Execute(t.Context(), pages.UpdatePageInput{UserID: f.editor.User.ID, ID: current.ID, Version: current.PageVersion, Content: &content, Title: current.Title, Slug: current.Slug})
	if err != nil {
		t.Fatal(err)
	}
	ev := readLiveEvent(t, viewer, "page")
	if ev.ClientID != "" || ev.PreviousVersion != "" || ev.Page.Content != content || ev.Username != "" {
		t.Fatalf("external broadcast: %+v", ev)
	}
	if err := f.tree.DeleteNode(f.editor.User.ID, current.ID, false, updated.Page.Version()); err != nil {
		t.Fatal(err)
	}
	expectLiveClose(t, viewer, 4404)
	f.request(t, liveHeaders(f.editor), "", 404)
}

func TestCollaborationBroadcastsChildPathAfterParentSlugChange(t *testing.T) {
	f := setupLiveMode(t, true)
	create := pages.NewCreatePageUseCase(f.tree, f.slug, f.orchestrator(), slog.Default(), nil)
	parent, err := create.Execute(t.Context(), pages.CreatePageInput{
		UserID: "owner", Title: "Guides", Slug: "guides", Kind: sectionKind(),
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := f.tree.MoveNode("owner", f.page.ID, parent.Page.ID, f.page.PageVersion); err != nil {
		t.Fatal(err)
	}
	headers := liveHeaders(f.editor)
	f.page = f.request(t, headers, "", http.StatusOK).Page
	if f.page.Path != "/guides/doc" {
		t.Fatalf("initial child path: %q", f.page.Path)
	}
	server := httptest.NewServer(f.router)
	t.Cleanup(server.Close)
	tab := uuid.NewString()
	editor := f.connect(t, server.URL, f.editor, tab)
	old := f.writeBody(f.editor.User.ID, tab)

	// Only the ancestor changes. The child's regular version stays the same,
	// but its collaboration baseline must follow the new path.
	if _, err := f.update.Execute(t.Context(), pages.UpdatePageInput{
		UserID: f.editor.User.ID, ID: parent.Page.ID, Version: parent.Page.Version(),
		Title: parent.Page.Title, Slug: "manual",
	}); err != nil {
		t.Fatal(err)
	}
	child := readLiveEvent(t, editor, "page").Page
	if child.ID != f.page.ID || child.Path != "/manual/doc" || child.Content != f.page.Content ||
		child.PageVersion != f.page.PageVersion || child.Version == "" || child.Version == f.page.Version {
		t.Fatalf("child after parent rename: %+v, before: %+v", child, f.page)
	}
	f.request(t, headers, old, http.StatusConflict)
	if got := f.request(t, headers, "", http.StatusOK).Page; got != child {
		t.Fatalf("child after stale write: %+v, broadcast: %+v", got, child)
	}
}

func TestCollaborationRestoreClosesLiveRoomsAndFencesPendingWork(t *testing.T) {
	f := setupLive(t)
	server := httptest.NewServer(f.router)
	t.Cleanup(server.Close)
	tab := uuid.NewString()
	editor := f.connect(t, server.URL, f.editor, tab)
	viewer := f.connect(t, server.URL, f.viewer, uuid.NewString())
	headers := liveHeaders(f.editor)
	body := f.writeBody(f.editor.User.ID, tab)
	// The same credentials remain valid in this test: neither a one-second
	// poll nor a revoked cookie should be needed to end an old connection.
	f.gate.Engage()
	f.request(t, headers, "", 503)
	f.request(t, headers, body, 503)
	headers.Set("Origin", server.URL)
	_, resp, err := websocket.Dial(t.Context(), "ws"+strings.TrimPrefix(server.URL, "http")+f.url+"/live?clientId="+tab, &websocket.DialOptions{HTTPHeader: headers})
	if err == nil || resp == nil || resp.StatusCode != 503 {
		t.Fatalf("upgrade during restore: %v, %v", resp, err)
	}
	f.gate.Disengage()
	// Even after a quick rollback the old request's signal stays closed.
	if _, err := f.update.ReadCollaborationPage(f.page.ID); err == nil {
		t.Fatal("pre-restore reader obtained a new snapshot")
	}
	if _, err := f.update.SaveCollaborationPage(t.Context(), f.editor.User.ID, f.page.ID, f.page.Version, "late"); err == nil {
		t.Fatal("in-flight save crossed a restore")
	}
	saved := f.request(t, headers, body, 200).Page
	if saved.Generation != f.page.Generation || saved.Version == f.page.Version {
		t.Fatalf("post-rollback write: %+v", saved)
	}
	expectLiveClose(t, editor, 4401)
	expectLiveClose(t, viewer, 4401)
}

func TestCollaborationSameFileRequiresFreshVersionAfterEveryRestore(t *testing.T) {
	f := setupLive(t)
	before := f.page
	editor := f.editor
	for range 2 {
		f.page = before
		stale := f.writeBody(editor.User.ID, uuid.NewString())
		f.gate.Engage()
		resume, err := f.PauseSessionsForRestore()
		if err != nil {
			t.Fatal(err)
		}
		if _, err := f.CollaborationGeneration(); err == nil {
			t.Fatal("generation available while sessions suspended")
		}
		resume()
		f.gate.Disengage()
		f.request(t, liveHeaders(editor), "", 401)
		editor, err = f.IssueSessionForUser(editor.User.ID)
		if err != nil {
			t.Fatal(err)
		}
		headers := liveHeaders(editor)
		after := f.request(t, headers, "", 200).Page
		if len(after.Generation) != 32 || after.Generation == before.Generation || after.Version == before.Version ||
			after.PageVersion != before.PageVersion || after.Content != before.Content {
			t.Fatalf("same-file restore reused old tokens: %+v / %+v", before, after)
		}
		f.request(t, headers, stale, 409)
		if got := f.request(t, headers, "", 200).Page; got != after {
			t.Fatalf("old write changed restored document: %+v", got)
		}
		before = after
	}
}

func TestCollaborationRechecksRolesAndLogout(t *testing.T) {
	f := setupLive(t)
	server := httptest.NewServer(f.router)
	t.Cleanup(server.Close)
	editor := f.connect(t, server.URL, f.editor, uuid.NewString())
	viewer := f.connect(t, server.URL, f.viewer, uuid.NewString())
	for _, u := range []*auth.PublicUser{f.editor.User, f.viewer.User} {
		role := auth.RoleEditor
		if u.Role == auth.RoleEditor {
			role = auth.RoleViewer
		}
		if _, err := f.UserService().UpdateUser(u.ID, u.Username, u.Email, "", role); err != nil {
			t.Fatal(err)
		}
	}
	f.request(t, liveHeaders(f.editor), f.writeBody(f.editor.User.ID, uuid.NewString()), 403)
	expectLiveClose(t, editor, 4403)
	expectLiveClose(t, viewer, 4403)
	if !f.request(t, liveHeaders(f.viewer), "", 200).CanEdit {
		t.Fatal("promotion ignored")
	}
	promoted := f.connect(t, server.URL, f.viewer, uuid.NewString())
	renewed, err := f.RefreshToken(f.viewer.RefreshToken)
	if err != nil {
		t.Fatal(err)
	}
	expectLiveClose(t, promoted, 4401)
	f.request(t, liveHeaders(f.viewer), "", 401)
	reconnected := f.connect(t, server.URL, renewed, uuid.NewString())
	deleted := f.connect(t, server.URL, f.editor, uuid.NewString())
	if err := f.UserService().DeleteUser(f.editor.User.ID); err != nil {
		t.Fatal(err)
	}
	if err := f.RevokeRefreshToken(renewed.RefreshToken); err != nil {
		t.Fatal(err)
	}
	expectLiveClose(t, reconnected, 4401)
	expectLiveClose(t, deleted, 4401)
	f.request(t, liveHeaders(f.editor), "", 401)
}
