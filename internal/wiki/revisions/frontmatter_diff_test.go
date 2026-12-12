package revisions

import (
	"encoding/json"
	"net/http"
	"reflect"
	"strconv"
	"strings"
	"testing"

	"github.com/perber/wiki/internal/core/revision"
)

func TestRevisionRoutes_CompareExactFrontmatter(t *testing.T) {
	const first = `---
invoice:
  id: 9007199254740992
  entries: [{amount: 9007199254740993}]
  label: "9007199254740993"
---
Identical body`
	const second = `---
invoice:
  label: "9007199254740993"
  entries: [{amount: "9007199254740993"}]
  id: 9007199254740993
---
Identical body`
	f := newRevisionsRouterWithContent(t, signedIn, first, second)
	rec := f.get(f.revisionsURL(f.pageID)+"/compare?base="+f.rev1+"&target="+f.rev2, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d: %s", rec.Code, rec.Body.String())
	}
	var body struct {
		Base struct {
			Frontmatter json.RawMessage `json:"frontmatter"`
		} `json:"base"`
		Target struct {
			Frontmatter json.RawMessage `json:"frontmatter"`
		} `json:"target"`
		ContentChanged bool             `json:"contentChanged"`
		Diff           *FrontmatterDiff `json:"frontmatterDiff"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	want := &FrontmatterDiff{Changes: []FrontmatterChange{
		{"/invoice/entries/0/amount", FrontmatterValue{"integer", "9007199254740993"}, FrontmatterValue{"string", `"9007199254740993"`}},
		{"/invoice/id", FrontmatterValue{"integer", "9007199254740992"}, FrontmatterValue{"integer", "9007199254740993"}},
	}}
	if body.ContentChanged || !reflect.DeepEqual(body.Diff, want) ||
		!strings.Contains(string(body.Base.Frontmatter), `"id":9007199254740992`) ||
		!strings.Contains(string(body.Target.Frontmatter), `"id":9007199254740993`) {
		t.Fatalf("inexact comparison or altered snapshot: %s", rec.Body.String())
	}
}

func testDiff(a, b map[string]any) *FrontmatterDiff {
	return compareFrontmatter(&RevisionSnapshotResponse{Frontmatter: &a}, &RevisionSnapshotResponse{Frontmatter: &b})
}

func TestFrontmatterCaptureDistinguishesEmptyFromUnknown(t *testing.T) {
	unknown := &revision.RevisionSnapshot{Revision: &revision.Revision{}}
	known := &revision.RevisionSnapshot{Revision: &revision.Revision{ExtraFrontmatter: map[string]any{"n": nil}}}
	for _, pair := range [][2]*revision.RevisionSnapshot{{unknown, known}, {known, unknown}, {unknown, unknown}} {
		body, err := json.Marshal(toComparisonResponse(&revision.RevisionComparison{Base: pair[0], Target: pair[1]}, nil))
		if err != nil || strings.Contains(string(body), "frontmatterDiff") {
			t.Fatalf("legacy comparison must omit diff: %s, %v", body, err)
		}
	}
	want := &FrontmatterDiff{Changes: []FrontmatterChange{{"/n", FrontmatterValue{"missing", ""}, FrontmatterValue{"null", "null"}}}}
	if got := testDiff(map[string]any{}, map[string]any{"n": nil}); !reflect.DeepEqual(got, want) {
		t.Fatalf("null was lost: %#v", got)
	}
}

func TestFrontmatterDiffPreservesPathsAndTypes(t *testing.T) {
	before := map[string]any{
		"a/b~":     map[string]any{"c.d": nil},
		"a/b~/c.d": "unchanged",
		"list":     []any{true, false, nil},
		"max":      uint64(18446744073709551615),
		"nested":   map[string]any{"b": 1, "a": 2},
	}
	after := map[string]any{
		"nested":   map[string]any{"a": 2, "b": 1},
		"a/b~":     map[string]any{"c.d": ""},
		"a/b~/c.d": "unchanged",
		"list":     []any{false, true},
		"max":      int64(-9223372036854775808),
		"new":      map[string]any{"b": []any{}, "a": 0.125},
	}
	want := &FrontmatterDiff{Changes: []FrontmatterChange{
		{"/a~1b~0/c.d", FrontmatterValue{"null", "null"}, FrontmatterValue{"string", `""`}},
		{"/list/0", FrontmatterValue{"boolean", "true"}, FrontmatterValue{"boolean", "false"}},
		{"/list/1", FrontmatterValue{"boolean", "false"}, FrontmatterValue{"boolean", "true"}},
		{"/list/2", FrontmatterValue{"null", "null"}, FrontmatterValue{"missing", ""}},
		{"/max", FrontmatterValue{"integer", "18446744073709551615"}, FrontmatterValue{"integer", "-9223372036854775808"}},
		{"/new", FrontmatterValue{"missing", ""}, FrontmatterValue{"object", `{"a":0.125,"b":[]}`}},
	}}
	if got := testDiff(before, after); !reflect.DeepEqual(got, want) {
		t.Fatalf("unexpected metadata comparison: %#v", got)
	}
}

func TestFrontmatterDiffReportsPreviewLimits(t *testing.T) {
	many := map[string]any{}
	for i := range maxMetadataChanges {
		many[strconv.Itoa(i)] = true
	}
	if got := testDiff(map[string]any{}, many); got.Truncated || len(got.Changes) != maxMetadataChanges {
		t.Fatalf("exact limit: truncated=%v count=%d", got.Truncated, len(got.Changes))
	}
	many["z"] = true
	if got := testDiff(map[string]any{}, many); !got.Truncated || len(got.Changes) != maxMetadataChanges {
		t.Fatalf("over limit: truncated=%v count=%d", got.Truncated, len(got.Changes))
	}
	a, b := map[string]any{"n": 1}, map[string]any{"n": 2}
	for range maxMetadataDepth {
		a, b = map[string]any{"k": a}, map[string]any{"k": b}
	}
	for _, got := range []*FrontmatterDiff{
		testDiff(a, b),
		testDiff(map[string]any{}, map[string]any{strings.Repeat("k", maxMetadataPath): 1}),
		testDiff(map[string]any{}, map[string]any{"n": strings.Repeat("x", maxMetadataLiteral)}),
	} {
		if !got.Truncated || len(got.Changes) != 0 {
			t.Fatalf("expected explicit partial result, not clipped values: %#v", got)
		}
	}
}

func TestOversizedMetadataDoesNotHideLaterPreciseChanges(t *testing.T) {
	large := strings.Repeat("x", maxMetadataLiteral+1)
	left := map[string]any{"a": large, "z": "<tag> & me"}
	right := map[string]any{"a": large, "z": "ok"}
	want := &FrontmatterDiff{Changes: []FrontmatterChange{
		{"/z", FrontmatterValue{"string", `"<tag> & me"`}, FrontmatterValue{"string", `"ok"`}},
	}}
	if got := testDiff(left, right); !reflect.DeepEqual(got, want) {
		t.Fatalf("unchanged large value caused partial diff: %#v", got)
	}
	right["a"] = "changed"
	want.Truncated = true
	if got := testDiff(left, right); !reflect.DeepEqual(got, want) {
		t.Fatalf("partial diff hid later change: %#v", got)
	}
}
