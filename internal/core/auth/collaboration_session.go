package auth

// ValidateBrowserSession requires both cookies from the same session.
// A long-running connection must stop on logout, rotation or restore.
func (a *AuthService) ValidateBrowserSession(access, refresh string) (*User, error) {
	done, err := a.beginSessionAccess()
	if err != nil {
		return nil, err
	}
	defer done()

	claims, err := a.sessions.parseClaims(access)
	if err != nil || !a.sessions.matchesRefresh(claims, refresh) {
		return nil, ErrInvalidToken
	}
	userID, _ := claims["sub"].(string)
	if a.sessions.resolveUser == nil {
		return nil, ErrSessionManagerNotWired
	}
	return a.sessions.resolveUser(userID)
}

// BrowserSessionExpiry is a non-rotating check for an already authenticated
// user. A revoked refresh cookie must not make a still-valid access JWT look
// like an active browser session.
func (a *AuthService) BrowserSessionExpiry(access, refresh, userID string) int64 {
	done, err := a.beginSessionAccess()
	if err != nil {
		return 0
	}
	defer done()
	claims, err := a.sessions.parseClaims(access)
	if err != nil || claims["typ"] != "access" || claims["sub"] != userID {
		return 0
	}
	expires, err := claims.GetExpirationTime()
	if err != nil || expires == nil || !a.sessions.matchesRefresh(claims, refresh) {
		return 0
	}
	return expires.Unix()
}

// parseClaims already checked that the access token belongs to a live
// session. Verify that the other signed cookie identifies that same row.
func (s *SessionManager) matchesRefresh(access map[string]any, refresh string) bool {
	if access["typ"] != "access" {
		return false
	}
	claims, err := s.parseClaims(refresh)
	if err != nil || claims["typ"] != "refresh" {
		return false
	}
	return claims["jti"] == access["sid"] && claims["sub"] == access["sub"]
}
