package auth

import (
	"encoding/hex"
	"testing"
)

func TestCollaborationGenerationIsDistinctFromPrivateSigningState(t *testing.T) {
	service := setupTestAuthService(t)
	private, err := service.sessions.sessionStore.signingGeneration()
	if err != nil {
		t.Fatal(err)
	}
	first, err := service.CollaborationGeneration()
	if err != nil || len(first) != 32 || first == private {
		t.Fatal("invalid public collaboration generation")
	}
	if _, err := hex.DecodeString(first); err != nil {
		t.Fatal(err)
	}
	token, err := service.Login("testuser", "securepass", testClient)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := service.RefreshToken(token.RefreshToken); err != nil {
		t.Fatal(err)
	}
	if current, err := service.CollaborationGeneration(); err != nil || current != first {
		t.Fatal("normal session rotation invalidated document versions")
	}
	if err := service.InvalidateAllSessions(); err != nil {
		t.Fatal(err)
	}
	if current, err := service.CollaborationGeneration(); err != nil || current == first {
		t.Fatal("site-wide rotation did not invalidate document versions")
	}
}
