package auth

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"log/slog"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

// SessionManager owns everything needed to turn an already-identified *User
// into a LeafWiki session (JWT access+refresh tokens) and to manage that
// session afterward (refresh, revoke, validate) — independent of how the
// user was authenticated. Local password+TOTP login (AuthService) is the
// only caller today; any future non-password identity provider (e.g. an
// OIDC callback handler) would call IssueSession the same way, reusing this
// component rather than reimplementing session handling.
type SessionManager struct {
	sessionStore         *SessionStore
	secretKey            []byte
	accessTokenLifetime  time.Duration
	refreshTokenLifetime time.Duration
	log                  *slog.Logger

	// resolveUser fetches the current *User for a subject ID. It is called
	// fresh on every RefreshToken/ValidateToken (never cached here) and is
	// wired up by NewAuthService (to its own hot-swap-safe a.users, see
	// AuthService.ReplaceUserStore) rather than passed in here — at
	// construction time there is no AuthService yet for it to read through.
	resolveUser func(id string) (*User, error)

	// now is a test seam (defaults to time.Now); tests in this package may
	// override it with a fake clock.
	now func() time.Time
}

// NewSessionManager constructs a SessionManager backed by sessionStore.
// resolveUser is not set yet at this point — see the field comment; callers
// must arrange for it to be assigned (NewAuthService does this) before
// RefreshToken/ValidateToken are used.
func NewSessionManager(sessionStore *SessionStore, secret string, accessTokenTimeout, refreshTokenTimeout time.Duration) *SessionManager {
	log := slog.Default().With("component", "SessionManager")
	if len(secret) < 32 {
		log.Warn("JWT secret is too short; a minimum of 32 characters is strongly recommended", "length", len(secret))
	}
	return &SessionManager{
		sessionStore:         sessionStore,
		secretKey:            []byte(secret),
		accessTokenLifetime:  accessTokenTimeout,
		refreshTokenLifetime: refreshTokenTimeout,
		now:                  time.Now,
		log:                  log,
	}
}

func (s *SessionManager) Close() error {
	if s.sessionStore == nil {
		return nil
	}
	return s.sessionStore.Close()
}

// IssueSession generates and stores access/refresh tokens for an
// already-authenticated user.
func (s *SessionManager) IssueSession(user *User) (*AuthToken, error) {
	refreshToken, refreshJTI, refreshExpiresAt, err := s.generateToken(user, s.refreshTokenLifetime, "refresh", "")
	if err != nil {
		return nil, err
	}

	accessToken, _, accessTokenExpiresAt, err := s.generateToken(user, s.accessTokenLifetime, "access", refreshJTI)
	if err != nil {
		return nil, err
	}

	// Reuse the exact exp timestamp already embedded in the refresh token's
	// claims for the session-store row, rather than computing a second,
	// independent now().Add(lifetime) here — two separate calls could drift
	// by up to a second, leaving the token still cryptographically valid
	// while IsActive already treats its session row as expired (or vice versa).
	if err := s.sessionStore.CreateSession(
		refreshJTI,
		user.ID,
		"refresh",
		time.Unix(refreshExpiresAt, 0),
	); err != nil {
		return nil, err
	}

	s.log.Info("session issued", "userID", user.ID)
	return &AuthToken{
		Token:                accessToken,
		RefreshToken:         refreshToken,
		AccessTokenExpiresAt: accessTokenExpiresAt,
		User:                 user.ToPublicUser(),
	}, nil
}

// RefreshToken validates refreshToken, resolves the current user, and issues
// a fresh access/refresh token pair. The old refresh token is only revoked
// after the new session has been created successfully: if token generation
// or session creation fails, the old token remains valid and the caller can
// retry. A failure to revoke the old token afterward is logged but does not
// fail the refresh — the old token expires naturally, and having two valid
// tokens briefly is safer than logging the user out.
func (s *SessionManager) RefreshToken(refreshToken string) (*AuthToken, error) {
	claims, err := s.parseClaims(refreshToken)
	if err != nil {
		return nil, ErrInvalidToken
	}

	typ, ok := claims["typ"].(string)
	if !ok || typ != "refresh" {
		return nil, ErrInvalidToken
	}

	userID, ok := claims["sub"].(string)
	if !ok {
		return nil, ErrInvalidToken
	}

	jti, ok := claims["jti"].(string)
	if !ok || jti == "" {
		return nil, ErrInvalidToken
	}

	active, err := s.sessionStore.IsActive(jti, userID, "refresh", s.now())
	if err != nil || !active {
		return nil, ErrInvalidToken
	}

	if s.resolveUser == nil {
		return nil, ErrSessionManagerNotWired
	}
	user, err := s.resolveUser(userID)
	if err != nil {
		return nil, ErrUserNotFound
	}
	user.Password = ""

	next, err := s.IssueSession(user)
	if err != nil {
		return nil, err
	}

	if err := s.sessionStore.RevokeSession(jti); err != nil {
		s.log.Warn("failed to revoke used refresh token session", "error", err)
	}

	s.log.Info("session refreshed", "userID", user.ID)
	return next, nil
}

func (s *SessionManager) RevokeRefreshToken(tokenString string) error {
	claims, err := s.parseClaims(tokenString)
	if err != nil {
		return ErrInvalidToken
	}

	typ, ok := claims["typ"].(string)
	if !ok || typ != "refresh" {
		return ErrInvalidToken
	}

	jti, ok := claims["jti"].(string)
	if !ok || jti == "" {
		return ErrInvalidToken
	}

	userID, _ := claims["sub"].(string)

	err = s.sessionStore.RevokeSession(jti)
	if err == nil {
		s.log.Info("session revoked", "userID", userID)
	}
	return err
}

func (s *SessionManager) RevokeAllUserSessions(userID string) error {
	return s.sessionStore.RevokeAllSessionsForUser(userID)
}

// RevokeAllUserSessionsExceptCurrent revokes every other session for userID,
// preserving the one identified by currentRefreshToken. If currentRefreshToken
// cannot be parsed (e.g. missing), every session is revoked — a safe fallback
// over silently preserving an unidentified session.
func (s *SessionManager) RevokeAllUserSessionsExceptCurrent(userID, currentRefreshToken string) error {
	var exceptJTI string
	if claims, err := s.parseClaims(currentRefreshToken); err == nil {
		if jti, ok := claims["jti"].(string); ok {
			exceptJTI = jti
		}
	}
	return s.sessionStore.RevokeAllSessionsForUserExcept(userID, exceptJTI)
}

// ValidateToken validates tokenString and re-resolves the current user for
// its subject on every call (rather than trusting the role/email baked into
// the claims), so a role change or hot-swapped user store takes effect
// immediately instead of waiting for the access token to expire.
func (s *SessionManager) ValidateToken(tokenString string) (*User, error) {
	claims, err := s.parseClaims(tokenString)
	if err != nil {
		return nil, ErrInvalidToken
	}

	typ, ok := claims["typ"].(string)
	if !ok || typ != "access" {
		return nil, ErrInvalidToken
	}

	userID, ok := claims["sub"].(string)
	if !ok {
		return nil, ErrInvalidToken
	}

	if s.resolveUser == nil {
		return nil, ErrSessionManagerNotWired
	}
	return s.resolveUser(userID)
}

func generateJTI() (string, error) {
	b := make([]byte, 16)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return hex.EncodeToString(b), nil
}

// keyForGeneration combines the configured secret with the live instance's
// persisted generation. Rotating the generation also revokes all
// access JWTs, and keeps old tokens invalid across process restarts.
func (s *SessionManager) keyForGeneration(generation string) []byte {
	mac := hmac.New(sha256.New, s.secretKey)
	_, _ = mac.Write([]byte("inkrill/session-signing/v1\x00" + generation))
	return mac.Sum(nil)
}

// signClaims signs an arbitrary claim set with the session secret. Used by
// generateToken below for access/refresh tokens, and directly by
// AuthService's login-challenge (TOTP handshake) tokens, which share the
// same secret and signing method but a different claim shape.
func (s *SessionManager) signClaims(claims jwt.MapClaims) (string, error) {
	generation, err := s.sessionStore.signingGeneration()
	if err != nil {
		return "", err
	}
	token := jwt.NewWithClaims(jwt.SigningMethodHS256, claims)
	return token.SignedString(s.keyForGeneration(generation))
}

// parseClaims validates tokenString's signature and signing method and
// returns its claims. Used for access/refresh tokens here, and directly by
// AuthService for login-challenge tokens, which share the same secret.
func (s *SessionManager) parseClaims(tokenString string) (jwt.MapClaims, error) {
	token, err := jwt.Parse(tokenString, func(t *jwt.Token) (interface{}, error) {
		// At this point claims are only lookup keys. No identity is accepted
		// until jwt.Parse has verified the signature, method and expiration.
		claims, ok := t.Claims.(jwt.MapClaims)
		if !ok {
			return nil, ErrInvalidToken
		}
		var generation string
		var err error
		if claims["typ"] == "access" {
			sid, _ := claims["sid"].(string)
			sub, _ := claims["sub"].(string)
			// Older access tokens have no binding. An active refresh token can
			// still be rotated into a bound pair during normal renewal.
			if len(sid) != 32 || sub == "" {
				return nil, ErrInvalidToken
			}
			generation, err = s.sessionStore.activeSessionGeneration(sid, sub, s.now())
		} else {
			generation, err = s.sessionStore.signingGeneration()
		}
		if err != nil {
			return nil, ErrInvalidToken
		}
		return s.keyForGeneration(generation), nil
	}, jwt.WithValidMethods([]string{jwt.SigningMethodHS256.Alg()}))

	if err != nil || !token.Valid {
		return nil, ErrInvalidToken
	}

	claims, ok := token.Claims.(jwt.MapClaims)
	if !ok {
		return nil, ErrInvalidToken
	}

	return claims, nil
}

func (s *SessionManager) generateToken(user *User, duration time.Duration, typ, sessionID string) (string, string, int64, error) {
	jti, err := generateJTI()
	if err != nil {
		return "", "", 0, err
	}
	expiresAt := s.now().Add(duration).Unix()
	claims := jwt.MapClaims{
		"sub":   user.ID,
		"role":  user.Role,
		"email": user.Email,
		"exp":   expiresAt,
		"iat":   s.now().Unix(),
		"typ":   typ,
		"jti":   jti, // Unique identifier for the token
	}
	if typ == "access" {
		claims["sid"] = sessionID
	}
	signed, err := s.signClaims(claims)
	if err != nil {
		return "", "", 0, err
	}
	return signed, jti, expiresAt, nil
}
