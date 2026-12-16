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
	claims, err := a.sessions.parseClaims(refresh)
	if err != nil || claims["typ"] != "refresh" || claims["sub"] != user.ID {
		return nil, ErrInvalidToken
	}
	jti, _ := claims["jti"].(string)
	if jti == "" {
		return nil, ErrInvalidToken
	}
	active, err := a.sessions.sessionStore.IsActive(jti, user.ID, "refresh", a.sessions.now())
	if err != nil || !active {
		return nil, ErrInvalidToken
	}
	return user, nil
}
