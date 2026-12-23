package properties

import (
	"context"
	"errors"
	"maps"
	"slices"
	"testing"
)

func TestPropertyIndex_PathAndTypeStability(t *testing.T) {
	const source = `---
stage.level: A
stage:
  level: B
  leafwiki_private: hidden
  counter: 18446744073709551615
stage\.level: C
ok: false
review_date: 2026-12-14
score: 1.12345678901234567890
owner: [Alice, Bob, false, 2]
tags: [go]
---
Body`
	want := map[string]PropertyEntry{
		`stage\.level`:   {Value: "A", Type: "text"},
		`stage.level`:    {Value: "B", Type: "text"},
		`stage\\\.level`: {Value: "C", Type: "text"},
		`stage.counter`:  {Value: "18446744073709551615", Type: "number"},
		"ok":             {Value: "false", Type: "boolean"},
		"review_date":    {Value: "2026-12-14", Type: "date"},
		"score":          {Value: "1.12345678901234567890", Type: "number"},
		"owner":          {Value: `[{"value":"Alice","type":"text"},{"value":"Bob","type":"text"},{"value":"false","type":"boolean"},{"value":"2","type":"number"}]`, Type: "list"},
	}
	for i := range 10 {
		got := ExtractPropertiesFromContent(source)
		if !maps.Equal(got, want) {
			t.Fatalf("index run %d: got %#v, want %#v", i, got, want)
		}
	}
}

func TestPropertyIndex_ExactCombinedFiltersAcrossRebuilds(t *testing.T) {
	svc, tree := setupPropertiesService(t)
	id := createPageWithContent(t, tree, "仓库", "warehouse", `---
stage.level: draft
stage:
  level: approved
owner: [Alice, Alice, Bob]
review_date: 2026-12-14
active: false
quota: 18446744073709551615
---
仓库 SOP`)
	other := createPageWithContent(t, tree, "销售", "sales", `---
stage.level: approved
stage:
  level: draft
owner: Alice
review_date: "2026-12-15"
active: true
---
销售 SOP`)
	before, err := tree.GetPage(id)
	if err != nil {
		t.Fatal(err)
	}
	for i := range 3 {
		if err := svc.ClearIndex(); err != nil {
			t.Fatal(err)
		}
		indexAllPages(t, svc, tree)
		for _, tc := range []struct {
			filters map[string]string
			want    []string
		}{
			{map[string]string{`stage\.level`: "draft", "stage.level": "approved", "owner": "Alice", "review_date": "2026-12-14", "active": "false", "quota": "18446744073709551615"}, []string{id}},
			{map[string]string{"stage.level": "draft"}, []string{other}},
			{map[string]string{"owner": "Bob"}, []string{id}},
			{map[string]string{"owner": "Alice", "review_date": "2026-12-15"}, []string{other}},
			{map[string]string{"owner": "Alice", "stage.level": "missing"}, []string{}},
			{map[string]string{"owner": "alice"}, []string{}},
			{map[string]string{"owner": " Alice"}, []string{}},
			{map[string]string{"owner": "Ali"}, []string{}},
			{map[string]string{"owner": "%"}, []string{}},
			{map[string]string{"owner": "Alice' OR 1=1 --"}, []string{}},
			{nil, []string{}},
		} {
			got, err := svc.GetPageIDsByProperties(t.Context(), tc.filters)
			if err != nil || got == nil || !slices.Equal(got, tc.want) {
				t.Errorf("run %d: filters %#v got %v, %v want %v", i, tc.filters, got, err, tc.want)
			}
		}
	}
	after, err := tree.GetPage(id)
	if err != nil {
		t.Fatal(err)
	}
	if after.RawContent != before.RawContent {
		t.Fatal("indexing modified source markdown")
	}
}

func TestPropertyIndex_ListUpdateAndCancellation(t *testing.T) {
	svc := NewPropertiesService(newTestStore(t))
	const first = `---
flags: [true, TRUE, 1, 18446744073709551615, 1.12345678901234567890, "中 文", "O'Brien", 2026-12-14, {leafwiki_private: hidden}]
---
`
	if err := svc.IndexPageContent("a", first); err != nil {
		t.Fatal(err)
	}
	for _, item := range []string{"true", "1", "18446744073709551615", "1.12345678901234567890", "中 文", "O'Brien", "2026-12-14"} {
		got, err := svc.GetPageIDsByProperty("flags", item)
		if err != nil || !slices.Equal(got, []string{"a"}) {
			t.Errorf("item %s: got %v, %v", item, got, err)
		}
	}
	got, err := svc.GetPageIDsByProperty("flags", "hidden")
	if err != nil || len(got) != 0 {
		t.Errorf("nested protected value should not match, got %v err=%v", got, err)
	}
	if err := svc.IndexPageContent("a", "---\nflags: false\n---\n"); err != nil {
		t.Fatal(err)
	}
	got, err = svc.GetPageIDsByProperty("flags", "true")
	if err != nil || len(got) != 0 {
		t.Errorf("obsolete list still matches: %v, %v", got, err)
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	_, err = svc.GetPageIDsByProperties(ctx, map[string]string{"flags": "false"})
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("canceled query error %v", err)
	}
}

func TestPropertyIndex_LegacyAliasesAndInvalidYAML(t *testing.T) {
	got := ExtractPropertiesFromContent(`---
defaults: &defaults
  status: draft
  leafwiki_hidden: hidden
  score: 1.12345678901234567890
review_date: 2026-12-14
owner: &lead Alice
team: [*lead, Bob]
project:
  <<: *defaults
---
`)
	assertEntry(t, got, "project.status", PropertyEntry{Value: "draft", Type: "text"})
	assertEntry(t, got, "project.score", PropertyEntry{Value: "1.12345678901234567890", Type: "number"})
	assertEntry(t, got, "review_date", PropertyEntry{Value: "2026-12-14", Type: "date"})
	assertEntry(t, got, "team", PropertyEntry{Value: `[{"value":"Alice","type":"text"},{"value":"Bob","type":"text"}]`, Type: "list"})
	if len(got) != 7 {
		t.Fatalf("unexpected alias properties %v", got)
	}
	if got := ExtractPropertiesFromContent("---\nstatus: first\nstatus: second\n---\n"); got != nil {
		t.Errorf("duplicate YAML keys must not win arbitrarily: %v", got)
	}
}
