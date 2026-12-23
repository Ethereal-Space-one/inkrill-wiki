package http_test

import (
	"net/http"
	"strconv"
	"testing"
	"time"

	"github.com/perber/wiki/internal/test_utils"
)

func TestMeEndpoint_LifetimeRequiresLiveBrowserSession(t *testing.T) {
	w := createWikiTestInstance(t)
	defer test_utils.WrapCloseWithErrorCheck(w.Close, t)
	router := createRouterTestInstance(w, t)
	session := loginSession(t, router, "admin", "adminpassword")
	const header = "X-Access-Token-Expires-At"
	read := func(s testSession) string {
		rec := s.do(router, http.MethodGet, "/api/auth/me", "")
		if rec.Code != http.StatusOK || len(rec.Header().Values("Set-Cookie")) > 0 {
			t.Fatalf("session check must not issue cookies: %d", rec.Code)
		}
		return rec.Header().Get(header)
	}
	if read(testSession{}) != "" {
		t.Fatal("anonymous request supplied a browser lifetime")
	}
	expires, err := strconv.ParseInt(read(session), 10, 64)
	if err != nil || expires <= time.Now().Unix() {
		t.Fatalf("invalid session lifetime: %v", err)
	}
	if status := session.do(router, http.MethodPost, "/api/auth/refresh-token", "").Code; status != http.StatusOK {
		t.Fatalf("refresh status: %d", status)
	}
	if read(session) != "" {
		t.Fatal("a rotated session must not advertise its old lifetime")
	}
}
