package auth

import (
	"testing"

	httpinternal "github.com/perber/wiki/internal/http"
	"github.com/perber/wiki/internal/pagedisplay"
	"github.com/perber/wiki/internal/publicaccess"
)

// The page display settings are merged into /api/config flat, after the
// built-in fields; a display setting named like a built-in would silently
// replace it. This pins that no name is shared.
func TestBaseConfig_PageDisplayFields_DoNotShadowBuiltInKeys(t *testing.T) {
	base := baseConfig(httpinternal.RouterOptions{PublicAccess: publicaccess.Fixed(false)})
	if len(base) == 0 {
		t.Fatal("baseConfig returned no fields")
	}
	for key := range (pagedisplay.Settings{}).ConfigFields() {
		if _, ok := base[key]; ok {
			t.Errorf("page display field %q collides with a built-in /api/config key", key)
		}
	}
}

func TestBaseConfig_InlineEditingRequiresLocalCollaboration(t *testing.T) {
	for _, tc := range []struct {
		name                  string
		opts                  httpinternal.RouterOptions
		collaboration, inline bool
	}{
		{"defaults", httpinternal.RouterOptions{}, false, false},
		{"no collaboration", httpinternal.RouterOptions{EnableInlineEditing: true}, false, false},
		{"separate editor", httpinternal.RouterOptions{EnableCollaboration: true}, true, false},
		{"page editor", httpinternal.RouterOptions{EnableCollaboration: true, EnableInlineEditing: true}, true, true},
		{"no login", httpinternal.RouterOptions{EnableCollaboration: true, EnableInlineEditing: true, AuthDisabled: true}, false, false},
		{"remote user", httpinternal.RouterOptions{EnableCollaboration: true, EnableInlineEditing: true, HTTPRemoteUser: httpinternal.HTTPRemoteUserConfig{Enabled: true}}, false, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			tc.opts.PublicAccess = publicaccess.Fixed(false)
			cfg := baseConfig(tc.opts)
			if cfg["enableCollaboration"] != tc.collaboration || cfg["enableInlineEditing"] != tc.inline {
				t.Fatalf("unexpected collaboration=%v inline=%v", cfg["enableCollaboration"], cfg["enableInlineEditing"])
			}
		})
	}
}
