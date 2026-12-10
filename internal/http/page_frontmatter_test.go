package http_test

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	httpinternal "github.com/perber/wiki/internal/http"
	"github.com/perber/wiki/internal/http/dto"
	"github.com/perber/wiki/internal/publicaccess"
	"github.com/perber/wiki/internal/test_utils"
)

func TestTypedPageFrontmatter(t *testing.T) {
	w := createWikiTestInstance(t)
	defer test_utils.WrapCloseWithErrorCheck(w.Close, t)
	router := newTestRouter(w, func(o *httpinternal.RouterOptions) {
		o.PublicAccess = publicaccess.NewEnvManaged(true)
	})
	page := createPageViaAPI(t, router, "Typed Metadata", "typed-metadata", nil, pageNodeKind())
	filePath := filepath.Join(w.GetStorageDir(), "root", "typed-metadata.md")
	initial := `---
leafwiki_id: ` + page.ID + `
leafwiki_title: &old_title Typed Metadata
leafwiki_custom: managed by hand
project.name: literal
project:
  name: Nested
  count: 9007199254740993 # retain precision
  active: TRUE
  unsupported: [one, 2, false]
  anchor: &preset {label: Source}
  alias: *preset
  merged: {<<: *preset, local: true}
  special: !important untouched
  non_decimal: 0x21
  too_small: 1e-500
  empty_value: null
owner: Docs
title_before: *old_title
tags: &old_tags [&old_tag older]
archived_tags: *old_tags
archived_tag: *old_tag
---
Old body.
`
	if err := os.WriteFile(filePath, []byte(initial), 0o644); err != nil {
		t.Fatal(err)
	}
	user := loginSession(t, router, "admin", "adminpassword")
	read := func(path string) dto.Page {
		t.Helper()
		rec := user.send(router, http.MethodGet, path, nil)
		return decodeTypedPage(t, rec)
	}
	update := func(version string, changes []dto.FrontmatterChange, wantStatus int) *httptest.ResponseRecorder {
		t.Helper()
		payload := map[string]any{
			"version": version, "title": "New Title", "slug": "typed-metadata",
			"content": "Edited body.\n", "tags": []string{"active"}, "frontmatterChanges": changes,
		}
		body, err := json.Marshal(payload)
		if err != nil {
			t.Fatal(err)
		}
		rec := user.send(router, http.MethodPut, "/api/pages/"+page.ID, bytes.NewReader(body))
		if rec.Code != wantStatus {
			t.Fatalf("expected status %d, got %d: %s", wantStatus, rec.Code, rec.Body)
		}
		return rec
	}
	set := func(kind, value string, path ...string) dto.FrontmatterChange {
		return dto.FrontmatterChange{Op: "set", Path: path, Type: kind, Value: &value}
	}
	getRaw := func() string {
		t.Helper()
		data, err := os.ReadFile(filePath)
		if err != nil {
			t.Fatal(err)
		}
		return string(data)
	}
	byPath := "/api/pages/by-path?path=typed-metadata"
	before := read(byPath)
	assertTypedProperty(t, before, "text", "literal", true, "project.name")
	assertTypedProperty(t, before, "text", "Nested", true, "project", "name")
	assertTypedProperty(t, before, "number", "9007199254740993", true, "project", "count")
	assertTypedProperty(t, before, "boolean", "true", true, "project", "active")
	assertTypedProperty(t, before, "list", "[one, 2, false]", false, "project", "unsupported")
	assertTypedProperty(t, before, "object", "{!!merge <<: *preset, local: true}", false, "project", "merged")
	assertTypedProperty(t, before, "other", "!important untouched", false, "project", "special")
	assertTypedProperty(t, before, "number", "0x21", false, "project", "non_decimal")
	assertTypedProperty(t, before, "number", "1e-500", false, "project", "too_small")
	assertTypedProperty(t, before, "null", "null", false, "project", "empty_value")
	if before.Properties["owner"] != "Docs" || !slices.Equal(before.Tags, []string{"older"}) {
		t.Fatalf("legacy metadata changed: %#v, %v", before.Properties, before.Tags)
	}
	publicResponse := httptest.NewRecorder()
	router.ServeHTTP(publicResponse, httptest.NewRequest(http.MethodGet, byPath, nil))
	public := decodeTypedPage(t, publicResponse)
	if public.FrontmatterFields == nil || len(public.FrontmatterFields) != 0 || public.Properties["owner"] != "Docs" {
		t.Fatalf("unexpected public metadata: %+v", public)
	}
	for _, field := range before.FrontmatterFields {
		if field.Path[0] == "tags" || strings.HasPrefix(field.Path[0], "leafwiki_") {
			t.Fatalf("system field was exposed: %+v", field)
		}
	}

	for _, invalid := range []dto.FrontmatterChange{
		set("text", "bad", "project", "unsupported"),
		set("text", "bad", "project", "anchor", "label"),
		set("text", "bad", "project", "alias", "label"),
		set("text", "bad", "project", "merged", "local"),
		set("text", "bad", "project", "special"),
		set("text", "bad", "leafwiki_title"),
		set("number", "1e-500", "project", "count"),
		set("number", "18446744073709551616", "project", "count"),
		set("text", "duplicate", "owner"),
	} {
		update(before.Version, []dto.FrontmatterChange{set("text", "should never persist", "owner"), invalid}, http.StatusBadRequest)
		if actual := getRaw(); actual != initial {
			t.Fatalf("invalid update wrote to disk for %+v:\n%s", invalid, actual)
		}
	}

	changes := []dto.FrontmatterChange{
		set("text", "Changed", "project", "name"),
		set("boolean", "true", "project", "active"),
		set("number", "9007199254740995", "project", "count"),
		set("number", "0.25", "project", "ratio"),
		set("text", "first\n---\nlast", "project", "notes"),
		set("text", "false", "new", "entry"),
		{Op: "delete", Path: []string{"owner"}},
	}
	after := decodeTypedPage(t, update(before.Version, changes, http.StatusOK))
	if after.Version == before.Version || after.Title != "New Title" || after.Content != "Edited body.\n" || !slices.Equal(after.Tags, []string{"active"}) {
		t.Fatalf("save did not update page and tags together: %+v", after)
	}
	assertTypedProperty(t, after, "text", "Changed", true, "project", "name")
	assertTypedProperty(t, after, "text", "literal", true, "project.name")
	assertTypedProperty(t, after, "number", "9007199254740995", true, "project", "count")
	assertTypedProperty(t, after, "number", "0.25", true, "project", "ratio")
	assertTypedProperty(t, after, "text", "first\n---\nlast", true, "project", "notes")
	assertTypedProperty(t, after, "text", "false", true, "new", "entry")
	if _, stillPresent := after.Properties["owner"]; stillPresent {
		t.Fatal("explicit deletion did not remove owner")
	}
	raw := getRaw()
	for _, snippet := range []string{
		`leafwiki_custom: managed by hand`, `active: TRUE`, `count: 9007199254740995 # retain precision`,
		`unsupported: [one, 2, false]`, `anchor: &preset {label: Source}`, `alias: *preset`,
		`merged: {!!merge <<: *preset, local: true}`, `special: !important untouched`, `too_small: 1e-500`,
		`title_before: Typed Metadata`, `archived_tags: [older]`, `archived_tag: older`,
	} {
		if !strings.Contains(raw, snippet) {
			t.Errorf("save lost %q:\n%s", snippet, raw)
		}
	}
	update(before.Version, []dto.FrontmatterChange{set("text", "stale", "project", "name")}, http.StatusConflict)
	if actual := getRaw(); actual != raw {
		t.Fatal("stale version changed the saved file")
	}
	byID := read("/api/pages/" + page.ID)
	assertTypedProperty(t, byID, "text", "Changed", true, "project", "name")

	rename := map[string]any{
		"version": after.Version, "title": "Renamed", "slug": "renamed-typed",
		"frontmatterChanges": []dto.FrontmatterChange{set("text", "Renamed metadata", "project", "name")},
	}
	body, err := json.Marshal(rename)
	if err != nil {
		t.Fatal(err)
	}
	renamed := decodeTypedPage(t, user.send(router, http.MethodPut, "/api/pages/"+page.ID, bytes.NewReader(body)))
	if renamed.Path != "renamed-typed" || !slices.Equal(renamed.Tags, []string{"active"}) {
		t.Fatalf("rename and property save did not take effect: %+v", renamed)
	}
	assertTypedProperty(t, renamed, "text", "Renamed metadata", true, "project", "name")
	normal := map[string]any{
		"version": renamed.Version, "title": renamed.Title, "slug": renamed.Slug,
		"content": "Ordinary save.\n", "tags": []string{"after"},
	}
	body, err = json.Marshal(normal)
	if err != nil {
		t.Fatal(err)
	}
	normalSave := decodeTypedPage(t, user.send(router, http.MethodPut, "/api/pages/"+page.ID, bytes.NewReader(body)))
	if normalSave.Content != "Ordinary save.\n" || !slices.Equal(normalSave.Tags, []string{"after"}) {
		t.Fatalf("ordinary save did not update body and tags: %+v", normalSave)
	}
	assertTypedProperty(t, normalSave, "text", "Renamed metadata", true, "project", "name")
	assertTypedProperty(t, normalSave, "list", "[one, 2, false]", false, "project", "unsupported")
	assertTypedProperty(t, normalSave, "other", "!important untouched", false, "project", "special")
	assertTypedProperty(t, normalSave, "text", "first\n---\nlast", true, "project", "notes")
}

func decodeTypedPage(t *testing.T, rec *httptest.ResponseRecorder) dto.Page {
	t.Helper()
	if rec.Code != http.StatusOK {
		t.Fatalf("expected status 200, got %d: %s", rec.Code, rec.Body)
	}
	var page dto.Page
	if err := json.Unmarshal(rec.Body.Bytes(), &page); err != nil {
		t.Fatal(err)
	}
	return page
}

func assertTypedProperty(t *testing.T, page dto.Page, kind, text string, editable bool, path ...string) {
	t.Helper()
	for _, field := range page.FrontmatterFields {
		if slices.Equal(field.Path, path) {
			if field.Type != kind || field.Value != text || field.Editable != editable {
				t.Fatalf("unexpected property at %q: %+v", path, field)
			}
			return
		}
	}
	t.Fatalf("property at path %q missing from %+v", path, page.FrontmatterFields)
}
