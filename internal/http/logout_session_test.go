package http_test

import (
	"database/sql"
	"net/http"
	"path/filepath"
	"strings"
	"testing"

	"github.com/perber/wiki/internal/test_utils"
)

func TestLogoutEndsOnlyCurrentPrivateReadSession(t *testing.T) {
	w := createWikiTestInstance(t)
	defer test_utils.WrapCloseWithErrorCheck(w.Close, t)
	router := createRouterTestInstance(w, t)
	current := loginSession(t, router, "admin", "adminpassword")
	other := loginSession(t, router, "admin", "adminpassword")

	const page = "/api/pages/by-path?path=welcome-to-inkrill"
	checkRead := func(session testSession, expected int) {
		t.Helper()
		if got := session.send(router, http.MethodGet, page, nil).Code; got != expected {
			t.Fatalf("reading a private page got %d, want %d", got, expected)
		}
	}
	checkRead(current, http.StatusOK)
	if got := current.send(router, http.MethodPost, "/api/auth/logout", nil).Code; got != http.StatusOK {
		t.Fatalf("logout returned %d", got)
	}
	checkRead(current, http.StatusUnauthorized)
	if me := current.send(router, http.MethodGet, "/api/auth/me", nil); me.Code != http.StatusOK || strings.TrimSpace(me.Body.String()) != "null" {
		t.Fatal("signed out session still has an identity")
	}
	if got := current.send(router, http.MethodPost, "/api/auth/refresh-token", nil).Code; got != http.StatusUnprocessableEntity {
		t.Fatalf("expected revoked session, got %d", got)
	}
	checkRead(other, http.StatusOK)
	if got := other.send(router, http.MethodPost, "/api/auth/refresh-token", nil).Code; got != http.StatusOK {
		t.Fatalf("other device could not refresh, got %d", got)
	}
}

func TestLogoutWithMissingOrMismatchedRefreshKeepsOtherDevice(t *testing.T) {
	w := createWikiTestInstance(t)
	defer test_utils.WrapCloseWithErrorCheck(w.Close, t)
	router := createRouterTestInstance(w, t)
	other := loginSession(t, router, "admin", "adminpassword")
	for _, mismatched := range []bool{false, true} {
		current := loginSession(t, router, "admin", "adminpassword")
		partial := testSession{csrf: current.csrf}
		isRefresh := func(cookie *http.Cookie) bool { return strings.HasSuffix(cookie.Name, "leafwiki_rt") }
		for _, cookie := range current.cookies {
			if !isRefresh(cookie) {
				partial.cookies = append(partial.cookies, cookie)
			}
		}
		if mismatched {
			for _, cookie := range other.cookies {
				if isRefresh(cookie) {
					partial.cookies = append(partial.cookies, cookie)
				}
			}
		}
		if got := partial.send(router, http.MethodPost, "/api/auth/logout", nil).Code; got != http.StatusOK {
			t.Fatalf("logout got %d", got)
		}
		if got := current.send(router, http.MethodGet, "/api/tree", nil).Code; got != http.StatusUnauthorized {
			t.Fatalf("original session retained access (%d)", got)
		}
		if got := other.send(router, http.MethodGet, "/api/tree", nil).Code; got != http.StatusOK {
			t.Fatalf("other session lost access (%d)", got)
		}
	}
}

// A temporary write error must not report a successful logout or discard the
// cookies needed to retry. Only this test instance uses the failing trigger.
func TestLogoutRetriesAfterSessionWriteFailure(t *testing.T) {
	w := createWikiTestInstance(t)
	defer test_utils.WrapCloseWithErrorCheck(w.Close, t)
	router := createRouterTestInstance(w, t)
	current := loginSession(t, router, "admin", "adminpassword")

	db, err := sql.Open("sqlite", filepath.Join(w.GetStorageDir(), "sessions.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer test_utils.WrapCloseWithErrorCheck(db.Close, t)
	if _, err := db.Exec(`CREATE TRIGGER fail_logout BEFORE UPDATE OF revoked_at ON sessions
 BEGIN SELECT RAISE(ABORT, 'temporary write failure'); END`); err != nil {
		t.Fatal(err)
	}
	failed := current.send(router, http.MethodPost, "/api/auth/logout", nil)
	if failed.Code != http.StatusInternalServerError {
		t.Fatalf("failed session update returned %d", failed.Code)
	}
	response := failed.Result()
	defer test_utils.WrapCloseWithErrorCheck(response.Body.Close, t)
	for _, cookie := range response.Cookies() {
		if cookie.MaxAge < 0 {
			t.Fatalf("cleared %s before revocation", cookie.Name)
		}
	}
	if _, err := db.Exec("DROP TRIGGER fail_logout"); err != nil {
		t.Fatal(err)
	}
	if got := current.send(router, http.MethodPost, "/api/auth/logout", nil).Code; got != http.StatusOK {
		t.Fatalf("logout retry got %d", got)
	}
	if got := current.send(router, http.MethodGet, "/api/tree", nil).Code; got != http.StatusUnauthorized {
		t.Fatalf("still signed in after retry (%d)", got)
	}
}
