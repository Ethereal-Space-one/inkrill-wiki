package auth

import (
	"errors"
	"testing"
)

func TestAccessBindingRotationAndRevocation(t *testing.T) {
	svc := setupTestAuthService(t)
	first, err := svc.Login("testuser", "securepass", testClient)
	if err != nil {
		t.Fatal(err)
	}
	second, err := svc.Login("testuser", "securepass", testClient)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := svc.ValidateBrowserSession(first.Token, second.RefreshToken); !errors.Is(err, ErrInvalidToken) {
		t.Fatal("combined two different browser sessions")
	}
	if svc.BrowserSessionExpiry(first.Token, second.RefreshToken, first.User.ID) != 0 {
		t.Fatal("reported a lifespan for mismatched browser cookies")
	}

	renewed, err := svc.RefreshToken(first.RefreshToken)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := svc.ValidateToken(first.Token); !errors.Is(err, ErrInvalidToken) {
		t.Fatal("rotated access is still active")
	}
	if _, err := svc.ValidateBrowserSession(renewed.Token, renewed.RefreshToken); err != nil {
		t.Fatal(err)
	}
	if err := svc.RevokeRefreshToken(renewed.RefreshToken); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.ValidateToken(renewed.Token); !errors.Is(err, ErrInvalidToken) {
		t.Fatal("revoked access is still active")
	}
	if _, err := svc.ValidateBrowserSession(renewed.Token, renewed.RefreshToken); !errors.Is(err, ErrInvalidToken) {
		t.Fatal("revoked browser session still active")
	}
	if _, err := svc.ValidateToken(second.Token); err != nil {
		t.Fatalf("other device was revoked: %v", err)
	}
}

func TestUnboundAccessRequiresRenewal(t *testing.T) {
	svc := setupTestAuthService(t)
	current, err := svc.Login("testuser", "securepass", testClient)
	if err != nil {
		t.Fatal(err)
	}
	claims, err := svc.sessions.parseClaims(current.Token)
	if err != nil {
		t.Fatal(err)
	}
	delete(claims, "sid")
	older, err := svc.sessions.signClaims(claims)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := svc.ValidateToken(older); !errors.Is(err, ErrInvalidToken) {
		t.Fatal("accepted unbound legacy access")
	}
	renewed, err := svc.RefreshToken(current.RefreshToken)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := svc.ValidateToken(renewed.Token); err != nil {
		t.Fatal(err)
	}
}
