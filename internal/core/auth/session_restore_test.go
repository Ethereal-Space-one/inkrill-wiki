package auth

import (
	"database/sql"
	"errors"
	"sync"
	"testing"
	"time"

	sharederrors "github.com/perber/wiki/internal/core/shared/errors"
)

func TestRestoreRevokesBrowserSessionsAndResumesLogin(t *testing.T) {
	svc := setupTestAuthService(t)
	old, err := svc.Login("testuser", "securepass", testClient)
	if err != nil {
		t.Fatal(err)
	}
	resume, err := svc.PauseSessionsForRestore()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(resume)

	checkPaused := func(err error) {
		t.Helper()
		if loc, ok := sharederrors.AsLocalizedError(err); !ok || loc.Code != userStoreUnavailableCode {
			t.Fatalf("expected temporarily unavailable during restore, got %v", err)
		}
	}
	_, err = svc.Login("testuser", "securepass", testClient)
	checkPaused(err)
	_, err = svc.IssueSessionForUser(old.User.ID)
	checkPaused(err)
	_, err = svc.RefreshToken(old.RefreshToken)
	checkPaused(err)
	_, err = svc.ValidateToken(old.Token)
	checkPaused(err)

	resume()
	if _, err := svc.ValidateToken(old.Token); !errors.Is(err, ErrInvalidToken) {
		t.Fatalf("old access token after restore: %v", err)
	}
	if _, err := svc.RefreshToken(old.RefreshToken); !errors.Is(err, ErrInvalidToken) {
		t.Fatalf("old refresh token after restore: %v", err)
	}
	fresh, err := svc.Login("testuser", "securepass", testClient)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := svc.ValidateToken(fresh.Token); err != nil {
		t.Fatalf("new access token after restore: %v", err)
	}
	if _, err := svc.RefreshToken(fresh.RefreshToken); err != nil {
		t.Fatalf("new refresh token after restore: %v", err)
	}
}

func TestRestoreSessionRevocationSurvivesReopen(t *testing.T) {
	svc := setupTestAuthService(t)
	old, err := svc.Login("testuser", "securepass", testClient)
	if err != nil {
		t.Fatal(err)
	}
	if err := svc.InvalidateAllSessions(); err != nil {
		t.Fatal(err)
	}
	fresh, err := svc.Login("testuser", "securepass", testClient)
	if err != nil {
		t.Fatal(err)
	}
	store := svc.sessions.sessionStore
	if err := store.Close(); err != nil {
		t.Fatal(err)
	}
	reopened, err := NewSessionStore(store.storageDir)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = reopened.Close() })
	sessions := NewSessionManager(reopened, string(svc.sessions.secretKey), time.Hour, 24*time.Hour)
	sessions.resolveUser = svc.sessions.resolveUser

	if _, err := sessions.ValidateToken(old.Token); !errors.Is(err, ErrInvalidToken) {
		t.Fatalf("old token became valid after reopening: %v", err)
	}
	if _, err := sessions.RefreshToken(old.RefreshToken); !errors.Is(err, ErrInvalidToken) {
		t.Fatalf("old refresh token became valid after reopening: %v", err)
	}
	if _, err := sessions.ValidateToken(fresh.Token); err != nil {
		t.Fatalf("new token did not survive an ordinary reopen: %v", err)
	}
}

func TestRestoreRevokesPendingTOTPLogin(t *testing.T) {
	f := setupTOTPTestFixture(t)
	svc := f.authService
	old, err := svc.Login("testuser", "securepass", testClient)
	if err != nil || !old.RequiresTOTP {
		t.Fatalf("issue TOTP challenge: %v", err)
	}
	resume, err := svc.PauseSessionsForRestore()
	if err != nil {
		t.Fatal(err)
	}
	resume()

	if _, err := svc.CompleteTOTPLogin(old.LoginChallengeToken, f.recoveryCode); err == nil {
		t.Fatal("old challenge was redeemed")
	}
	fresh, err := svc.Login("testuser", "securepass", testClient)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := svc.CompleteTOTPLogin(fresh.LoginChallengeToken, f.recoveryCode); err != nil {
		t.Fatalf("fresh challenge or unused recovery code failed: %v", err)
	}
}

func TestRestoreSessionRevocationRollsBackIfSessionCleanupFails(t *testing.T) {
	svc := setupTestAuthService(t)
	old, err := svc.Login("testuser", "securepass", testClient)
	if err != nil {
		t.Fatal(err)
	}
	if err := svc.sessions.sessionStore.withDB(func(db *sql.DB) error {
		_, err := db.Exec(`
			CREATE TRIGGER reject_cleanup BEFORE DELETE ON sessions
			BEGIN SELECT RAISE(ABORT, 'test cleanup failure'); END
		`)
		return err
	}); err != nil {
		t.Fatal(err)
	}

	if resume, err := svc.PauseSessionsForRestore(); err == nil || resume != nil {
		t.Fatal("restore must stop if session cleanup fails")
	}
	if _, err := svc.ValidateToken(old.Token); err != nil {
		t.Fatalf("failed rotation changed the live signing generation: %v", err)
	}
	if _, err := svc.RefreshToken(old.RefreshToken); err != nil {
		t.Fatalf("failed rotation deleted the live refresh session: %v", err)
	}
}

func TestRestoreFencesConcurrentRefresh(t *testing.T) {
	svc := setupTestAuthService(t)
	old, err := svc.Login("testuser", "securepass", testClient)
	if err != nil {
		t.Fatal(err)
	}

	var wg sync.WaitGroup
	start := make(chan struct{})
	results := make(chan *AuthToken, 8)
	for range cap(results) {
		wg.Go(func() {
			<-start
			refreshed, _ := svc.RefreshToken(old.RefreshToken)
			results <- refreshed
		})
	}
	close(start)
	resume, err := svc.PauseSessionsForRestore()
	if err != nil {
		wg.Wait()
		t.Fatal(err)
	}
	resume()
	wg.Wait()
	close(results)

	for token := range results {
		if token != nil {
			if _, err := svc.ValidateToken(token.Token); !errors.Is(err, ErrInvalidToken) {
				t.Fatalf("a refresh straddling restore minted a usable access token: %v", err)
			}
		}
	}
}
