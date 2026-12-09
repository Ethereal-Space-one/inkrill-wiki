package importer

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	coreauth "github.com/perber/wiki/internal/core/auth"
	"github.com/perber/wiki/internal/core/tree"
	httpinternal "github.com/perber/wiki/internal/http"
	authmw "github.com/perber/wiki/internal/http/middleware/auth"
	"github.com/perber/wiki/internal/http/middleware/security"
)

func TestRegisteredImporterRoutesRequireAdmin(t *testing.T) {
	gin.SetMode(gin.TestMode)
	svc := newTestImporterService(t, nil, tree.NewSlugService(nil))
	routes := &Routes{getPlan: NewGetImportPlanUseCase(svc)}
	for _, account := range []struct {
		name         string
		role         string
		authDisabled bool
		code         int
		reason       string
	}{
		{"admin", coreauth.RoleAdmin, false, http.StatusNotFound, ErrCodeImporterNoPlan},
		{"editor", coreauth.RoleEditor, false, http.StatusForbidden, "Admin privileges required"},
		{"viewer", coreauth.RoleViewer, false, http.StatusForbidden, "Admin privileges required"},
		{"anonymous", "", false, http.StatusUnauthorized, "Missing or invalid access token"},
		{"no-auth", "", true, http.StatusForbidden, "Admin operations are not available"},
	} {
		t.Run(account.name, func(t *testing.T) {
			engine := gin.New()
			if account.role != "" {
				engine.Use(func(c *gin.Context) {
					c.Set("user", &coreauth.User{ID: account.name, Role: account.role})
				})
			}
			routes.RegisterRoutes(httpinternal.RouterContext{
				Base: engine, AuthCookies: authmw.NewAuthCookies(true, time.Minute, time.Minute),
				CSRFCookie: security.NewCSRFCookie(true, time.Minute),
				Opts:       httpinternal.RouterOptions{AuthDisabled: account.authDisabled},
			})
			endpoints := []struct{ method, path string }{
				{http.MethodGet, "/api/import/plan"},
				{http.MethodPost, "/api/import/plan"},
				{http.MethodPost, "/api/import/execute"},
				{http.MethodDelete, "/api/import/plan"},
			}
			if account.role == coreauth.RoleAdmin {
				endpoints = endpoints[:1]
			}
			for _, endpoint := range endpoints {
				req := httptest.NewRequest(endpoint.method, endpoint.path, nil)
				req.AddCookie(&http.Cookie{Name: "leafwiki_csrf", Value: "test-csrf"})
				req.Header.Set("X-CSRF-Token", "test-csrf")
				rec := httptest.NewRecorder()
				engine.ServeHTTP(rec, req)
				if rec.Code != account.code || !strings.Contains(rec.Body.String(), account.reason) {
					t.Errorf("%s %s returned %d: %s", endpoint.method, endpoint.path, rec.Code, rec.Body.String())
				}
			}
		})
	}
}
