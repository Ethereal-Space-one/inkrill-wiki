package http_test

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"github.com/perber/wiki/internal/http/dto"
	"github.com/perber/wiki/internal/test_utils"
)

func TestDeletePreviewListsExternalSourcesOnceAcrossSubtree(t *testing.T) {
	w := createWikiTestInstance(t)
	defer test_utils.WrapCloseWithErrorCheck(w.Close, t)
	router := createRouterTestInstance(w, t)
	parent := createPageViaAPI(t, router, "Manual", "manual", nil, pageNodeKind())
	child := createPageViaAPI(t, router, "Setup", "setup", &parent.ID, pageNodeKind())
	write := func(p *apiPage, content string) {
		t.Helper()
		b, err := json.Marshal(map[string]string{"version": p.Version, "title": p.Title, "slug": p.Slug, "content": content})
		if err != nil {
			t.Fatal(err)
		}
		rec := authenticatedRequest(t, router, http.MethodPut, "/api/pages/"+p.ID, strings.NewReader(string(b)))
		if rec.Code != http.StatusOK {
			t.Fatalf("write %s: %s", p.ID, rec.Body)
		}
	}
	write(child, "[internal](/manual)")
	a := createPageViaAPI(t, router, "Alpha", "alpha", nil, pageNodeKind())
	b := createPageViaAPI(t, router, "Beta", "beta", nil, pageNodeKind())
	write(a, "[both](/manual) and [child](/manual/setup)")
	write(b, "[[Setup]]")
	rec := authenticatedRequest(t, router, http.MethodGet, "/api/pages/"+parent.ID+"/delete-preview", nil)
	var preview struct {
		Backlinks []dto.Backlink `json:"backlinks"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &preview); err != nil || rec.Code != http.StatusOK {
		t.Fatalf("preview: %s %v", rec.Body, err)
	}
	items := preview.Backlinks
	if len(items) != 2 || items[0].FromPageID != a.ID || items[1].FromPageID != b.ID || items[1].FromPath != "/beta" || items[1].FromTitle != "Beta" || items[1].ToPageID != child.ID {
		t.Fatalf("expected Alpha once and Beta via its child-only link: %s", rec.Body)
	}
}
