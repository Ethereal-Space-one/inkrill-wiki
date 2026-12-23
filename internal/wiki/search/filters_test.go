package search

import (
	"encoding/json"
	"net/http"
	"testing"

	"github.com/perber/wiki/internal/core/tree"
	httpinternal "github.com/perber/wiki/internal/http"
	"github.com/perber/wiki/internal/properties"
	"github.com/perber/wiki/internal/test_utils"
)

func TestSearchRoutes_CombinedFilters(t *testing.T) {
	uc, tags, ts := setupSearchUseCaseForTags(t)
	store, err := properties.NewPropertiesStore(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { test_utils.WrapCloseWithErrorCheck(store.Close, t) })
	uc.props = properties.NewPropertiesService(store)
	section, page := tree.NodeKindSection, tree.NodeKindPage
	makeNode := func(parent *string, slug string, kind tree.NodeKind) *string {
		id, e := ts.CreateNode("system", parent, "SOP", slug, &kind)
		if e != nil {
			t.Fatal(e)
		}
		return id
	}
	warehouse := makeNode(nil, "warehouse", section)
	shelf := makeNode(warehouse, "shelf", section)
	for _, c := range []struct {
		parent            *string
		slug, status, tag string
	}{
		{shelf, "correct", "approved", "ops"}, {warehouse, "draft", "draft", "ops"},
		{nil, "other", "approved", "ops"}, {shelf, "finance", "approved", "finance"},
	} {
		id := *makeNode(c.parent, c.slug, page)
		raw := "---\nowner: [Alice, Bob]\nreview_date: 2026-12-14\nstatus: " + c.status + "\ntags: [" + c.tag + "]\n---\n\n申请报销流程"
		routes, err := ts.RoutesByIDs([]string{id})
		if err != nil || len(routes) != 1 {
			t.Fatalf("source route: %v %v", routes, err)
		}
		path := routes[0].RoutePath
		if err := uc.index.IndexPage(path, path+".md", id, "SOP", page, raw); err != nil {
			t.Fatal(err)
		}
		if err := tags.IndexPageContent(id, raw); err != nil {
			t.Fatal(err)
		}
		if err := uc.props.IndexPageContent(id, raw); err != nil {
			t.Fatal(err)
		}
	}
	router := httpinternal.NewRouter([]httpinternal.RouteRegistrar{NewRoutes(RoutesConfig{Search: uc})}, httpinternal.FrontendConfig{}, signedIn)
	scope := "section=" + *warehouse
	props := "&owner=Bob&status=approved&review_date=2026-12-14"
	for _, tc := range []struct {
		query         string
		count, facets int
	}{
		{scope, 5, 2}, {scope + props, 2, 2}, {scope + props + "&tags=ops", 1, 1},
		{scope + props + "&tags=ops&q=报销", 1, 1}, {scope + props + "&q=报销&limit=1&offset=1", 2, 2},
		{scope + "&review_date=2026-12-15&q=报销", 0, 0}, {scope + "&owner=alice", 0, 0},
		{"section=missing&q=报销", 0, 0}, {"status=approved", 3, 2},
	} {
		t.Run(tc.query, func(t *testing.T) {
			rec := get(router, "/api/search?"+tc.query)
			var data struct {
				Count  int
				Facets []json.RawMessage `json:"tag_facets"`
				Items  []struct{ Path string }
			}
			if rec.Code != http.StatusOK || json.Unmarshal(rec.Body.Bytes(), &data) != nil || data.Count != tc.count || len(data.Facets) != tc.facets {
				t.Fatalf("wrong counts: %d %s", rec.Code, rec.Body)
			}
			if tc.count == 1 && (len(data.Items) != 1 || data.Items[0].Path != "warehouse/shelf/correct") {
				t.Fatalf("wrong path: %s", rec.Body)
			}
		})
	}
}
