package search

import (
	"fmt"
	"slices"
	"strings"
	"testing"

	"github.com/perber/wiki/internal/core/tree"
)

func TestHanSubstring(t *testing.T) {
	index := newSubstringIndex(t,
		substringTestPage{"exact", "报销", "invoice"},
		substringTestPage{"title", "申请报销流程", "invoice"},
		substringTestPage{"body", "仓库 SOP", "申请报销流程 invoice"},
		substringTestPage{"separated", "报 销", "申请报 销流程 invoice"},
		substringTestPage{"latin", "SOP", "清单 shipping"},
	)
	for _, tc := range []struct {
		query string
		want  []string
	}{
		{"报销", []string{"exact", "title", "body"}},
		{"报销 invoice", []string{"exact", "title", "body"}},
		{"报销流", []string{"title", "body"}},
		{"申请报销流程", []string{"title", "body"}},
		{"报销 流程", []string{"title", "body"}},
		{"title:报销", []string{"exact"}},
		{"pi", nil},
	} {
		t.Run(tc.query, func(t *testing.T) {
			got := searchIDs(t, index, tc.query, nil)
			if !slices.Equal(got, tc.want) {
				t.Errorf("got %v, want %v", got, tc.want)
			}
			ids, err := index.SearchPageIDs(t.Context(), tc.query, nil)
			if err != nil || !slices.Equal(slices.Sorted(slices.Values(ids)), slices.Sorted(slices.Values(tc.want))) {
				t.Errorf("facets: %v, %v", ids, err)
			}
		})
	}
	got, err := index.Search(t.Context(), "报销", []string{"title", "body"}, 1, 1)
	if err != nil || got.Count != 2 || len(got.Items) != 1 || got.Items[0].PageID != "body" || !strings.Contains(got.Items[0].Excerpt, "申请<b>报销</b>流程") {
		t.Fatalf("filtered excerpt: %+v, %v", got, err)
	}
	got, err = index.Search(t.Context(), "报销", []string{"title"}, 0, 1)
	if err != nil || len(got.Items) != 1 || got.Items[0].Title != "申请<b>报销</b>流程" {
		t.Fatalf("title: %+v, %v", got, err)
	}
}

func TestSearchLargeSubtreeBothIndexes(t *testing.T) {
	index := newSubstringIndex(t, substringTestPage{"body", "SOP", "申请报销流程"}, substringTestPage{"prefix", "报销", "invoice"}, substringTestPage{"excluded", "报销", "invoice"})
	ids := make([]string, 34000)
	for i := range ids {
		ids[i] = fmt.Sprintf("other-%d", i)
	}
	ids[0], ids[1] = "prefix", "body"
	if got := searchIDs(t, index, "报销", ids); !slices.Equal(got, []string{"prefix", "body"}) {
		t.Fatalf("large section: %v", got)
	}
	facets, err := index.SearchPageIDs(t.Context(), "报销", ids)
	if err != nil || !slices.Equal(slices.Sorted(slices.Values(facets)), []string{"body", "prefix"}) {
		t.Fatalf("large section facets: %v, %v", facets, err)
	}
}

// Keep the corpus identical for prefix, Han substring and English searches.
func BenchmarkBilingualSearch(b *testing.B) {
	index, err := NewSQLiteIndex(b.TempDir())
	if err != nil {
		b.Fatal(err)
	}
	defer func() { _ = index.Close() }()
	var inputs []IndexPageInput
	for i := range 1000 {
		id := fmt.Sprintf("doc-%d", i)
		text := "仓库入库说明 warehouse inventory"
		if i%10 == 0 {
			text = "申请报销流程 expense reimbursement"
		}
		inputs = append(inputs, IndexPageInput{Path: id, FilePath: id + ".md", PageID: id, Title: "SOP " + id, Kind: tree.NodeKindPage, Raw: text})
	}
	if failures, err := index.IndexPages(inputs); err != nil || len(failures) > 0 {
		b.Fatal(err, failures)
	}
	for _, q := range []string{"申请", "报销", "报销流程", "expense", "burse"} {
		b.Run(q, func(b *testing.B) {
			for b.Loop() {
				if _, err := index.Search(b.Context(), q, nil, 0, 10); err != nil {
					b.Fatal(err)
				}
			}
		})
	}
}
