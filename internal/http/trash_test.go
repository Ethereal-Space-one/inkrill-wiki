package http_test

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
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
