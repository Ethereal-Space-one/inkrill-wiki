package http_test

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"github.com/perber/wiki/internal/test_utils"
)

// The client captures all three fields before opening the confirmation dialog.
// Loading only a fresh version at POST time would make the dialog unsafe.
func revisionRestoreBody(t *testing.T, router http.Handler, id, version string) []byte {
	t.Helper()
	latest := getLatestRevisionViaAPI(t, router, id)
	body, err := json.Marshal(map[string]any{"version": version, "latestRevisionId": latest["id"], "assetManifestHash": latest["assetManifestHash"]})
	if err != nil {
		t.Fatal(err)
	}
	return body
}

func TestRevisionRestoreRequiresCurrentConfirmation(t *testing.T) {
	w := createWikiTestInstance(t)
	defer test_utils.WrapCloseWithErrorCheck(w.Close, t)
	router := createRouterTestInstanceWithRevision(w, t)
	p := createPageViaAPI(t, router, "Guide", "guide", nil, pageNodeKind())
	alice := loginSession(t, router, "admin", "adminpassword")
	bob := loginSession(t, router, "admin", "adminpassword")
	path := "/api/pages/" + p.ID
	target := getLatestRevisionViaAPI(t, router, p.ID)["id"].(string)
	url := path + "/revisions/" + target + "/restore"
	read := func() string { return decodeTypedPage(t, alice.send(router, http.MethodGet, path, nil)).Version }
	save := func(body string) {
		t.Helper()
		data, err := json.Marshal(map[string]any{"version": read(), "title": p.Title, "slug": p.Slug, "content": body})
		if err != nil {
			t.Fatal(err)
		}
		decodeTypedPage(t, bob.send(router, http.MethodPut, path, bytes.NewReader(data)))
	}
	restore := func(body []byte) *httptest.ResponseRecorder {
		return alice.send(router, http.MethodPost, url, bytes.NewReader(body))
	}
	conflict := func(body []byte) {
		t.Helper()
		got := restore(body)
		if got.Code != http.StatusConflict || !bytes.Contains(got.Body.Bytes(), []byte("revision_restore_conflict")) {
			t.Fatalf("expected conflict, got %d %s", got.Code, got.Body)
		}
	}
	save("B")
	seen := revisionRestoreBody(t, router, p.ID, read())
	save("C")
	conflict(seen)
	for _, body := range [][]byte{nil, []byte("{}"), []byte(`{"version":"\u0000","latestRevisionId":"x","assetManifestHash":"y"}`)} {
		if r := restore(body); r.Code != http.StatusBadRequest {
			t.Fatalf("unsafe request accepted: %d %s", r.Code, r.Body)
		}
	}
	version := read()
	seen = revisionRestoreBody(t, router, p.ID, version)
	uploadAssetViaAPI(t, router, p.ID, "memo.txt", "first")
	if read() != version {
		t.Fatal("test requires an asset-only edit")
	}
	conflict(seen)
	seen = revisionRestoreBody(t, router, p.ID, version)
	// Even if the asset revision hook failed, detect a same-size replacement.
	file := filepath.Join(w.GetStorageDir(), "assets", p.ID, "memo.txt")
	if err := os.WriteFile(file, []byte("later"), 0600); err != nil {
		t.Fatal(err)
	}
	conflict(seen)
	got, err := os.ReadFile(file)
	if err != nil || string(got) != "later" {
		t.Fatalf("live attachment overwritten: %q %v", got, err)
	}
	if p := decodeTypedPage(t, alice.send(router, http.MethodGet, path, nil)); p.Content != "C" || p.Version != version {
		t.Fatalf("live page overwritten: %#v", p)
	}
	if err := os.WriteFile(file, []byte("first"), 0600); err != nil {
		t.Fatal(err)
	}
	restored := decodeTypedPage(t, restore(seen))
	if restored.Content != p.Content || len(listAssetsViaAPI(t, router, p.ID)) != 0 {
		t.Fatalf("fresh confirmation failed: %+v", restored)
	}
	conflict(seen)
}
