package markdown

import (
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

const legacyFixture = "---\nowner: old\nremovable: visible\nqa:\n  count: 8\n  flag: false\n  list: [a,b]\n  ref: '  before  '\nqa.count: literal\nhidden: |\n  first\n  second\nvisible_tail: end\n---\nOriginal body\n"

func legacyFixtureTest(t *testing.T, raw string, incoming func(map[string]string), wantErr bool) map[string]any {
	t.Helper()
	f := filepath.Join(t.TempDir(), "page.md")
	if err := os.WriteFile(f, []byte(raw), 0600); err != nil {
		t.Fatal(err)
	}
	m, err := LoadMarkdownFile(f)
	if err != nil {
		t.Fatal(err)
	}
	props := LegacyTextProperties(m.fm.ExtraFields)
	incoming(props)
	err = m.UpdateLegacyProperties(nil, props)
	if wantErr {
		if !errors.Is(err, ErrInvalidFrontmatterChange) {
			t.Fatalf("wanted rejection, got %v", err)
		}
		return nil
	}
	if err != nil {
		t.Fatal(err)
	}
	if err = m.WriteToFile(); err != nil {
		t.Fatal(err)
	}
	m, err = LoadMarkdownFile(f)
	if err != nil {
		t.Fatal(err)
	}
	return m.fm.ExtraFields
}
func TestLegacyTextRoundTrip(t *testing.T) {
	got := legacyFixtureTest(t, legacyFixture, func(p map[string]string) {
		p["owner"] = "new"
		p["qa.count"] = "updated literal"
		delete(p, "removable")
	}, false)
	want := map[string]any{"qa": map[string]any{"count": 8, "flag": false, "list": []any{"a", "b"}, "ref": "  before  "}, "hidden": "first\nsecond\n", "visible_tail": "end", "owner": "new", "qa.count": "updated literal"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got %#v want %#v", got, want)
	}
	got = legacyFixtureTest(t, legacyFixture, func(p map[string]string) { p["qa.ref"] = "after" }, false)
	if _, shadow := got["qa.ref"]; shadow || got["qa"].(map[string]any)["ref"] != "after" {
		t.Fatalf("nested string flattened: %#v", got)
	}
	got = legacyFixtureTest(t, legacyFixture, func(p map[string]string) { clear(p) }, false)
	want = map[string]any{"qa": map[string]any{"count": 8, "flag": false, "list": []any{"a", "b"}}, "hidden": "first\nsecond\n"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("empty map cleared wrong fields: %#v", got)
	}
}
func TestLegacyUnrepresentableName(t *testing.T) {
	for _, k := range []string{"qa", "qa.flag", "qa.list", "hidden"} {
		t.Run(k, func(t *testing.T) {
			legacyFixtureTest(t, legacyFixture, func(p map[string]string) { p[k] = "not a string field" }, true)
		})
	}
}
func TestLegacyDottedAmbiguity(t *testing.T) {
	raw := strings.Replace(legacyFixture, "qa.count: literal", "qa.ref: explicit literal", 1)
	for i := 0; i < 10; i++ {
		got := legacyFixtureTest(t, raw, func(p map[string]string) {
			if p["qa.ref"] != "explicit literal" {
				t.Fatal("unstable read projection", p)
			}
			p["owner"] = "changed"
		}, false)
		if got["qa.ref"] != "explicit literal" || got["qa"].(map[string]any)["ref"] != "  before  " {
			t.Fatal(got)
		}
	}
	for _, patch := range []func(map[string]string){func(p map[string]string) { p["qa.ref"] = "edit" }, func(p map[string]string) { delete(p, "qa.ref") }} {
		legacyFixtureTest(t, raw, patch, true)
	}
}
func TestLegacyNestedTextDepth(t *testing.T) {
	bag := map[string]any{"v": "visible"}
	for i := 0; i < 19; i++ {
		bag = map[string]any{"n": bag}
	}
	if got := LegacyTextProperties(bag); len(got) != 1 {
		t.Fatal(got)
	}
	if got := LegacyTextProperties(map[string]any{"n": bag}); len(got) != 0 {
		t.Fatal(got)
	}
}

func TestLegacyReadOnlyAndMultilineAreNotDeleted(t *testing.T) {
	const raw = "---\nowner: old\n'  padded ': literal\nsection:\n  ' bad ': nested\nblock: |\n  hello\nwrapped: \"\\nhello\\n\"\ncr: \"left\\rright\"\nleafwiki_id: id\n---\nBody\n"
	fm, _, _, err := ParseFrontmatter(raw)
	if err != nil {
		t.Fatal(err)
	}
	view := LegacyTextProperties(fm.ExtraFields)
	if view["padded"] != "literal" || view["section.bad"] != "nested" {
		t.Fatal(view)
	}
	for _, k := range []string{"block", "wrapped", "cr"} {
		if _, ok := view[k]; ok {
			t.Fatalf("should not expose %s: %v", k, view)
		}
	}
	got := legacyFixtureTest(t, raw, func(p map[string]string) { clear(p) }, false)
	if _, ok := got["owner"]; ok {
		t.Fatal("editable owner not deleted")
	}
	for _, k := range []string{"  padded ", "section", "block", "wrapped", "cr"} {
		if !reflect.DeepEqual(got[k], fm.ExtraFields[k]) {
			t.Fatalf("field %q changed from %#v to %#v", k, fm.ExtraFields[k], got[k])
		}
	}
	got = legacyFixtureTest(t, raw, func(p map[string]string) { delete(p, "padded"); delete(p, "section.bad"); p["owner"] = "new" }, false)
	if got["owner"] != "new" || got["  padded "] != "literal" {
		t.Fatal(got)
	}
	for _, k := range []string{"padded", "section.bad", "block", "wrapped", "cr"} {
		t.Run(k, func(t *testing.T) {
			legacyFixtureTest(t, raw, func(p map[string]string) { p[k] = "overwritten" }, true)
		})
	}
}
