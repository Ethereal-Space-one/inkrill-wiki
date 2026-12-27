package http_test

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	coreauth "github.com/perber/wiki/internal/core/auth"
	httpinternal "github.com/perber/wiki/internal/http"
)

func TestTrashSessionAndRestore(t *testing.T) {
	w, router := newAPIKeyRouterTest(t)
	admin := loginSession(t, router, "admin", "adminpassword")
	check := func(method, url, body string, status int) string {
		t.Helper()
		rec := admin.do(router, method, url, body)
		if rec.Code != status {
			t.Fatalf("%s %s got %d want %d: %s", method, url, rec.Code, status, rec.Body)
		}
		return rec.Body.String()
	}
	check("POST", "/api/users", `{"username":"ed","email":"ed@example.com","password":"editorpass","role":"editor"}`, 201)
	editor := loginSession(t, router, "ed", "editorpass")
	key := createAPIKeyFor(t, w, router, "trash-agent", coreauth.RoleAdmin, coreauth.RoleAdmin)
	page := createPageViaAPI(t, router, "Memo", "memo", nil, pageNodeKind())
	uploadAssetViaAPI(t, router, page.ID, "memo.txt", "proof")
	rec := editor.do(router, "DELETE", "/api/pages/"+page.ID+"?version="+page.Version, "")
	if rec.Code != 200 {
		t.Fatalf("editor delete: %d %s", rec.Code, rec.Body)
	}
	check("GET", "/api/pages/"+page.ID, "", 404)
	var list struct {
		Items []struct {
			ID, PageID, Title, Path, DeletedBy string
			Pages, Assets                      int
		}
		RetentionDays int
	}
	if err := json.Unmarshal([]byte(check("GET", "/api/trash", "", 200)), &list); err != nil || len(list.Items) != 1 {
		t.Fatalf("list: %+v %v", list, err)
	}
	item := list.Items[0]
	if list.RetentionDays != 0 || item.ID == "" || item.PageID != page.ID || item.Title != "Memo" || item.Path != "memo" || item.DeletedBy == "" || item.Pages != 1 || item.Assets != 1 {
		t.Fatalf("trash: %+v", list)
	}
	path := "/api/trash/" + item.ID
	confirm := fmt.Sprintf(`{"confirmId":%q}`, item.ID)
	for _, rt := range []struct{ method, url, body string }{{"GET", "/api/trash", ""}, {"POST", path + "/restore", "{}"}, {"DELETE", path, confirm}} {
		rec := editor.do(router, rt.method, rt.url, rt.body)
		if rec.Code != 403 {
			t.Fatalf("editor %s: %d %s", rt.method, rec.Code, rec.Body)
		}
		recorder := httptest.NewRecorder()
		router.ServeHTTP(recorder, bearerJSONRequest(rt.method, rt.url, key, rt.body))
		if recorder.Code != 403 {
			t.Fatalf("API key %s: %d %s", rt.method, recorder.Code, recorder.Body)
		}
	}
	noAuth := newTestRouter(w, func(o *httpinternal.RouterOptions) { o.AuthDisabled = true })
	anon := httptest.NewRecorder()
	noAuth.ServeHTTP(anon, httptest.NewRequest(http.MethodGet, "/api/trash", nil))
	if anon.Code != 403 {
		t.Fatalf("auth disabled: %d", anon.Code)
	}
	check("DELETE", path, `{"confirmId":"other"}`, 400)
	check("POST", path+"/restore", `{"slug":"../bad"}`, 400)
	check("POST", path+"/restore", `{"parentId":"missing"}`, 409)
	replacement := createPageViaAPI(t, router, "New memo", "memo", nil, pageNodeKind())
	if !strings.Contains(check("POST", path+"/restore", "{}", 409), "trash_conflict") {
		t.Fatal("missing conflict code")
	}
	check("POST", path+"/restore", fmt.Sprintf(`{"parentId":%q}`, replacement.ID), 400)
	result := check("POST", path+"/restore", `{"slug":"memo-original"}`, 200)
	if !strings.Contains(result, page.ID) || !strings.Contains(result, "memo-original") {
		t.Fatal(result)
	}
	if p := getPageByPathViaAPI(t, router, "memo"); p.ID != replacement.ID {
		t.Fatal("overwrote existing page")
	}
	if p := getPageByPathViaAPI(t, router, "memo-original"); p.ID != page.ID {
		t.Fatal("page ID changed")
	}
	if files := listAssetsViaAPI(t, router, page.ID); len(files) != 1 {
		t.Fatalf("missing attachment: %v", files)
	}
	check("POST", path+"/restore", "{}", 404)
	deletePageViaAPI(t, router, replacement.ID, replacement.Version, false)
	if err := json.Unmarshal([]byte(check("GET", "/api/trash", "", 200)), &list); err != nil || len(list.Items) != 1 {
		t.Fatalf("list: %+v %v", list, err)
	}
	purgeID := list.Items[0].ID
	check("DELETE", "/api/trash/"+purgeID, fmt.Sprintf(`{"confirmId":%q}`, purgeID), 204)
	check("POST", "/api/trash/"+purgeID+"/restore", "{}", 404)
	check("GET", "/api/pages/"+page.ID, "", 200)
}

func TestTrashRetainsActorNameAcrossRenameDeletionAndReuse(t *testing.T) {
	w, router := newAPIKeyRouterTest(t)
	admin := loginSession(t, router, "admin", "adminpassword")
	request := func(method, path, data string, want int) []byte {
		t.Helper()
		resp := admin.do(router, method, path, data)
		if resp.Code != want {
			t.Fatalf("%s %s: %d %s", method, path, resp.Code, resp.Body)
		}
		return resp.Body.Bytes()
	}
	var actor struct{ ID string }
	if err := json.Unmarshal(request("POST", "/api/users", `{"username":"sam","email":"sam@example.org","password":"editorpass","role":"editor"}`, 201), &actor); err != nil || actor.ID == "" {
		t.Fatalf("actor: %+v %v", actor, err)
	}
	editor := loginSession(t, router, "sam", "editorpass")
	archive := func(slug string) string {
		t.Helper()
		page := createPageViaAPI(t, router, "Memo", slug, nil, pageNodeKind())
		if rec := editor.do(router, "DELETE", "/api/pages/"+page.ID+"?version="+page.Version, ""); rec.Code != 200 {
			t.Fatal(rec.Body)
		}
		return page.ID
	}
	type item struct {
		ID, PageID, DeletedBy, DeletedByName, DeletedByCurrentName string
		DeletedByMissing                                           bool
	}
	find := func(id string) item {
		t.Helper()
		var list struct{ Items []item }
		if err := json.Unmarshal(request("GET", "/api/trash", "", 200), &list); err != nil {
			t.Fatal(err)
		}
		for _, entry := range list.Items {
			if entry.PageID == id {
				return entry
			}
		}
		t.Fatalf("missing %s", id)
		return item{}
	}
	first, legacy := archive("first"), archive("legacy")
	original := find(first)
	if original.DeletedBy != actor.ID || original.DeletedByName != "sam" || original.DeletedByCurrentName != "sam" || original.DeletedByMissing {
		t.Fatalf("original: %+v", original)
	}

	// Simulate the previous format with just the actor ID.
	file := filepath.Join(w.GetStorageDir(), ".leafwiki", "trash", find(legacy).ID, "entry.json")
	data, err := os.ReadFile(file)
	if err != nil {
		t.Fatal(err)
	}
	var record map[string]json.RawMessage
	if err := json.Unmarshal(data, &record); err != nil {
		t.Fatal(err)
	}
	var meta map[string]json.RawMessage
	if err := json.Unmarshal(record["entry"], &meta); err != nil {
		t.Fatal(err)
	}
	delete(meta, "deletedByName")
	if record["entry"], err = json.Marshal(meta); err != nil {
		t.Fatal(err)
	}
	if data, err = json.Marshal(record); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(file, data, 0600); err != nil {
		t.Fatal(err)
	}

	request("PUT", "/api/users/"+actor.ID, `{"username":"alex","email":"sam@example.org","role":"editor"}`, 200)
	if got := find(first); got.DeletedByName != "sam" || got.DeletedByCurrentName != "alex" || got.DeletedByMissing {
		t.Fatalf("renamed: %+v", got)
	}
	if got := find(legacy); got.DeletedByName != "" || got.DeletedByCurrentName != "alex" {
		t.Fatalf("legacy: %+v", got)
	}
	request("DELETE", "/api/users/"+actor.ID, "", 204)
	request("POST", "/api/users", `{"username":"sam","email":"different@example.org","password":"editorpass","role":"editor"}`, 201)
	for _, id := range []string{first, legacy} {
		got := find(id)
		if got.DeletedBy != actor.ID || got.DeletedByCurrentName != "" || !got.DeletedByMissing || (id == first && got.DeletedByName != "sam") {
			t.Fatalf("deleted: %+v", got)
		}
		request("POST", "/api/trash/"+got.ID+"/restore", "{}", 200)
		request("GET", "/api/pages/"+id, "", 200)
	}
}
