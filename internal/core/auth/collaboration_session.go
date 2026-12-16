package auth

// ValidateBrowserSession also checks the revocable refresh session. A valid
// access token alone can outlive logout. Long-running connections must stop
// on logout, rotation, account deletion, or restore without issuing new tokens.
func (a *AuthService) ValidateBrowserSession(access, refresh string) (*User, error) {
	done, err := a.beginSessionAccess()
	if err != nil {
		return nil, err
	}
	defer done()

	user, err := a.sessions.ValidateToken(access)
	if err != nil {
		return nil, err
	}
	if !a.sessions.hasActiveRefresh(refresh, user.ID) {
		return nil, ErrInvalidToken
	}
	return user, nil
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
	if err != nil || expires == nil || !a.sessions.hasActiveRefresh(refresh, userID) {
		return 0
	}
	return expires.Unix()
}

func (s *SessionManager) hasActiveRefresh(refresh, userID string) bool {
	claims, err := s.parseClaims(refresh)
	if err != nil || claims["typ"] != "refresh" || claims["sub"] != userID {
		return false
	}
	jti, _ := claims["jti"].(string)
	if jti == "" {
		return false
	}
	active, err := s.sessionStore.IsActive(jti, userID, "refresh", s.now())
	return err == nil && active
}
