package http_test

import (
	"bytes"
	"encoding/json"
	"net/http"
	"testing"

	"github.com/perber/wiki/internal/http/dto"
	"github.com/perber/wiki/internal/test_utils"
)

func TestPageRevisionRestoresTypedIntegerViaAPI(t *testing.T) {
	w := createWikiTestInstance(t)
	defer test_utils.WrapCloseWithErrorCheck(w.Close, t)
	router := createRouterTestInstanceWithRevision(w, t)
	page := createPageViaAPI(t, router, "Invoices", "invoices", nil, pageNodeKind())
	user := loginSession(t, router, "admin", "adminpassword")
	path := "/api/pages/" + page.ID
	read := func() dto.Page {
		return decodeTypedPage(t, user.send(router, http.MethodGet, path, nil))
	}
	save := func(body string, changes ...dto.FrontmatterChange) dto.Page {
		t.Helper()
		data, err := json.Marshal(map[string]any{
			"version": read().Version, "title": "Invoices", "slug": "invoices",
			"content": body, "frontmatterChanges": changes,
		})
		if err != nil {
			t.Fatal(err)
		}
		return decodeTypedPage(t, user.send(router, http.MethodPut, path, bytes.NewReader(data)))
	}
	set := func(key, kind, value string) dto.FrontmatterChange {
		return dto.FrontmatterChange{Op: "set", Path: []string{"invoice", key}, Type: kind, Value: &value}
	}
	const exact = "9007199254740993"
	const upper = "18446744073709551615"
	check := func(p dto.Page) {
		t.Helper()
		assertTypedProperty(t, p, "number", exact, true, "invoice", "id")
		assertTypedProperty(t, p, "text", exact, true, "invoice", "label")
		assertTypedProperty(t, p, "number", upper, true, "invoice", "upper")
	}
	check(save("Original", set("id", "number", exact), set("label", "text", exact), set("upper", "number", upper)))
	check(save("Ordinary edit"))
	rev := getLatestRevisionViaAPI(t, router, page.ID)
	url := path + "/revisions/" + rev["id"].(string)
	second := save("New version", set("id", "number", "9007199254740992"))
	assertTypedProperty(t, second, "number", "9007199254740992", true, "invoice", "id")
	rec := user.send(router, http.MethodGet, url, nil)
	var snapshot struct {
		Frontmatter map[string]map[string]json.RawMessage
	}
	if rec.Code != http.StatusOK || json.Unmarshal(rec.Body.Bytes(), &snapshot) != nil ||
		string(snapshot.Frontmatter["invoice"]["id"]) != exact || string(snapshot.Frontmatter["invoice"]["upper"]) != upper {
		t.Errorf("incorrect numeric tokens in revision HTTP response: %d %s", rec.Code, rec.Body)
	}
	restored := decodeTypedPage(t, user.send(router, http.MethodPost, url+"/restore", bytes.NewReader(revisionRestoreBody(t, router, page.ID, second.Version))))
	if restored.Content != "Ordinary edit" {
		t.Fatalf("incorrect revision body after restore: %q", restored.Content)
	}
	// The history UI reloads the page by path; the restore response is a
	// basic page, not the editor's metadata projection.
	check(decodeTypedPage(t, user.send(router, http.MethodGet, "/api/pages/by-path?path="+restored.Path, nil)))
	check(read())
	check(save("After restore"))
}
