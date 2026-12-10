package markdown

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestManagedFrontmatterWritePreservesCustomAliasValues(t *testing.T) {
	path := filepath.Join(t.TempDir(), "alias.md")
	const original = `---
leafwiki_id: test
leafwiki_title: &title Old title
leafwiki_pinned: &pinned true
previous_title: *title
previous_pin: *pinned
label: &unchanged Another value
mirror: *unchanged
---
Original body.
`
	if err := os.WriteFile(path, []byte(original), 0o644); err != nil {
		t.Fatal(err)
	}
	file, err := LoadMarkdownFile(path)
	if err != nil {
		t.Fatal(err)
	}
	file.SetContent("Changed body.\n")
	if err := file.WriteToFile(); err != nil {
		t.Fatal(err)
	}
	contents, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(contents), "leafwiki_pinned: &pinned true\nprevious_title: *title\nprevious_pin: *pinned") {
		t.Fatalf("plain body update unexpectedly touched the anchors:\n%s", contents)
	}
	file.SetLeafWikiFrontmatter("test", "New title")
	file.SetLeafWikiPinned(false)
	if err := file.WriteToFile(); err != nil {
		t.Fatal(err)
	}
	contents, err = os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	fm, body, _, err := ParseFrontmatter(string(contents))
	if err != nil {
		t.Fatal(err)
	}
	if fm.LeafWikiTitle != "New title" || fm.LeafWikiPinned || body != "Changed body.\n" {
		t.Fatalf("expected new title, pin, and body: %+v, %q", fm, body)
	}
	if fm.ExtraFields["previous_title"] != "Old title" || fm.ExtraFields["previous_pin"] != true {
		t.Fatalf("changing managed fields changed custom values: %+v", fm.ExtraFields)
	}
	if !strings.Contains(string(contents), "label: &unchanged Another value\nmirror: *unchanged") {
		t.Fatalf("an unrelated alias was changed:\n%s", contents)
	}
}

func TestImportedFrontmatterDoesNotRetainSourceManagedFields(t *testing.T) {
	path := filepath.Join(t.TempDir(), "destination.md")
	const incoming = `---
leafwiki_id: foreign-id
leafwiki_title: Other title
leafwiki_creator_id: &author source-account
leafwiki_pinned: true
creator_hint: *author
project:
  approved: false
---
Imported body.
`
	file := NewMarkdownFile(path, "", Frontmatter{})
	if err := file.SetRawContentPreservingManagedFrontmatter(incoming); err != nil {
		t.Fatal(err)
	}
	file.SetLeafWikiFrontmatter("destination-id", "Destination title")
	if err := file.WriteToFile(); err != nil {
		t.Fatal(err)
	}
	contents, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	fm, body, _, err := ParseFrontmatter(string(contents))
	if err != nil {
		t.Fatal(err)
	}
	if fm.LeafWikiID != "destination-id" || fm.LeafWikiTitle != "Destination title" || fm.LeafWikiCreatorID != "" || fm.LeafWikiPinned || body != "Imported body.\n" {
		t.Fatalf("the source supplied server-managed metadata:\n%s", contents)
	}
	if fm.ExtraFields["creator_hint"] != "source-account" || !strings.Contains(string(contents), "  approved: false") {
		t.Fatalf("custom values did not survive the import:\n%s", contents)
	}
}

func TestImportedFrontmatterDoesNotInheritSourceManagedFields(t *testing.T) {
	path := filepath.Join(t.TempDir(), "destination.md")
	const incoming = `---
defaults: &defaults {leafwiki_creator_id: source-account, leafwiki_pinned: true, approved: false}
<<: *defaults
leafwiki_creator_id: &author direct-source-account
creator_hint: *author
---
Imported body.
`
	file := NewMarkdownFile(path, "", Frontmatter{})
	if err := file.SetRawContentPreservingManagedFrontmatter(incoming); err != nil {
		t.Fatal(err)
	}
	file.SetLeafWikiFrontmatter("destination-id", "Destination title")
	if err := file.WriteToFile(); err != nil {
		t.Fatal(err)
	}
	contents, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	fm, body, _, err := ParseFrontmatter(string(contents))
	if err != nil {
		t.Fatal(err)
	}
	if fm.LeafWikiID != "destination-id" || fm.LeafWikiTitle != "Destination title" || fm.LeafWikiCreatorID != "" || fm.LeafWikiPinned || body != "Imported body.\n" {
		t.Fatalf("the source supplied inherited server-managed metadata:\n%s", contents)
	}
	if fm.ExtraFields["approved"] != false || fm.ExtraFields["creator_hint"] != "direct-source-account" || !strings.Contains(string(contents), "<<: *defaults") {
		t.Fatalf("custom values or the merge did not survive the import:\n%s", contents)
	}
	if strings.Contains(string(contents), "leafwiki_last_author_id") {
		t.Fatalf("unrelated absent managed fields should remain omitted:\n%s", contents)
	}
}

func TestUnpinOverridesInheritedFrontmatterWithoutRemovingMerge(t *testing.T) {
	path := filepath.Join(t.TempDir(), "pinned.md")
	const original = `---
leafwiki_id: test
defaults: &defaults {leafwiki_pinned: true, priority: 7}
<<: *defaults
---
Page body.
`
	file, err := NewMarkdownFileFromRaw(path, original)
	if err != nil || !file.GetFrontmatter().LeafWikiPinned {
		t.Fatalf("could not load inherited pin: %v", err)
	}
	file.SetLeafWikiPinned(false)
	if err := file.WriteToFile(); err != nil {
		t.Fatal(err)
	}
	contents, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	fm, body, _, err := ParseFrontmatter(string(contents))
	if err != nil || fm.LeafWikiPinned || fm.ExtraFields["priority"] != 7 || body != "Page body.\n" || !strings.Contains(string(contents), "<<: *defaults") {
		t.Fatalf("unpin did not survive reread: %v:\n%s", err, contents)
	}
}

func TestManagedFrontmatterWriteFindsTaggedKeys(t *testing.T) {
	path := filepath.Join(t.TempDir(), "tagged-key.md")
	const original = `---
leafwiki_id: test
!custom leafwiki_title: Old title
---
Page body.
`
	file, err := NewMarkdownFileFromRaw(path, original)
	if err != nil {
		t.Fatal(err)
	}
	file.SetLeafWikiFrontmatter("test", "New title")
	if err := file.WriteToFile(); err != nil {
		t.Fatal(err)
	}
	contents, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	fm, body, _, err := ParseFrontmatter(string(contents))
	if err != nil || fm.LeafWikiTitle != "New title" || body != "Page body.\n" {
		t.Fatalf("rewriting the tagged key failed: %v:\n%s", err, contents)
	}
}

func TestMarkdownFileWriteToFileNormalizesOnlyRootFlowStyle(t *testing.T) {
	path := filepath.Join(t.TempDir(), "flow-map.md")
	const original = `---
{
  owner: alice,
  project: {status: active}
}
---
Original body.
`
	file, err := NewMarkdownFileFromRaw(path, original)
	if err != nil {
		t.Fatal(err)
	}
	file.SetLeafWikiFrontmatter("page-id", "Page title")
	if err := file.WriteToFile(); err != nil {
		t.Fatal(err)
	}
	contents, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	fm, body, has, err := ParseFrontmatter(string(contents))
	if err != nil || !has || fm.LeafWikiID != "page-id" || fm.ExtraFields["owner"] != "alice" || body != "Original body.\n" {
		t.Fatalf("flow-style frontmatter failed to round-trip, %v:\n%s", err, contents)
	}
	if !strings.Contains(string(contents), "\nproject: {status: active}\n") {
		t.Fatalf("nested flow style unexpectedly changed:\n%s", contents)
	}
}
