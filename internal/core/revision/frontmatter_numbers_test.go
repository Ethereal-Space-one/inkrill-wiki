package revision

import (
	"encoding/json"
	"reflect"
	"testing"

	"github.com/perber/wiki/internal/core/markdown"
	"github.com/perber/wiki/internal/core/tree"
)

func TestRestoreRevisionPreservesNumericFrontmatter(t *testing.T) {
	service, pages, _ := newRevisionTestService(t)
	id := createRevisionTestPage(t, pages, "Page", "page", "Before")
	const first = `---
invoice:
  id: 9007199254740993
  label: "9007199254740993"
  details: [true, null, 0.125, {min: -9223372036854775808, max: 18446744073709551615}]
---
First`
	save := func(raw string) *Revision {
		t.Helper()
		if err := pages.UpdateNode(tree.UpdateNodeInput{
			UserID: "author", ID: id, Title: "Page", Slug: "page", Content: &raw,
			ExpectedVersion: tree.VersionUnchecked, PreserveFrontmatter: true,
		}); err != nil {
			t.Fatal(err)
		}
		rev, created, err := service.RecordContentUpdate(id, "author", "")
		if err != nil || !created {
			t.Fatalf("record revision: created=%v, err=%v", created, err)
		}
		return rev
	}
	want, _, _, err := markdown.ParseFrontmatter(first)
	if err != nil {
		t.Fatal(err)
	}
	original := save(first)
	save("---\ninvoice:\n  id: 9007199254740992\n---\nSecond")

	snapshot, err := service.GetRevisionSnapshot(id, original.ID)
	if err != nil {
		t.Fatal(err)
	}
	if hash, err := hashExtraFrontmatter(snapshot.Revision.ExtraFrontmatter); err != nil || hash != original.ExtraFrontmatterHash {
		t.Errorf("stored values no longer match the captured hash: %#v, %v", snapshot.Revision.ExtraFrontmatter, err)
	}
	if err := service.RestoreRevision(id, original.ID, "restorer"); err != nil {
		t.Fatal(err)
	}
	raw, err := pages.ReadPageRaw(id)
	if err != nil {
		t.Fatal(err)
	}
	got, body, has, err := markdown.ParseFrontmatter(raw)
	if err != nil || !has || body != "First" || !reflect.DeepEqual(got.ExtraFields, want.ExtraFields) {
		t.Fatalf("restore changed metadata values or YAML types: %v\n%s", err, raw)
	}
}

func TestRevisionReadsExistingNumericTokens(t *testing.T) {
	const data = `{"extra_frontmatter":{"already_rounded":9007199254740992,"exact":9007199254740993,"legacy_float":100000000000000000000,"fraction":1.25e-4}}`
	var rev Revision
	if err := json.Unmarshal([]byte(data), &rev); err != nil {
		t.Fatal(err)
	}
	want := map[string]any{
		"already_rounded": int64(9007199254740992), "exact": int64(9007199254740993),
		"legacy_float": 1e20, "fraction": 1.25e-4,
	}
	if !reflect.DeepEqual(rev.ExtraFrontmatter, want) {
		t.Fatalf("wrong values for existing record: %#v", rev.ExtraFrontmatter)
	}
	for _, bad := range []string{
		data + "{}",
		`{"extra_frontmatter":{"nested":[{"id":18446744073709551616}]}}`,
		`{"extra_frontmatter":{"ratio":1e999}}`,
	} {
		var invalid Revision
		if err := json.Unmarshal([]byte(bad), &invalid); err == nil {
			t.Fatalf("invalid or lossy revision accepted: %s", bad)
		}
	}
}
