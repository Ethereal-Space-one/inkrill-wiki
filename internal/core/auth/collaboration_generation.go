package auth

import (
	"crypto/sha256"
	"encoding/hex"
)

// CollaborationGeneration identifies the live site's restore boundary. Both
// online and offline restore rotate this persistent state before swapping any
// content. sessions.db is excluded from snapshots. Never expose the signing
// generation itself or use a token, signing key, or user-specific value here.
func (a *AuthService) CollaborationGeneration() (string, error) {
	done, err := a.beginSessionAccess()
	if err != nil {
		return "", err
	}
	defer done()
	generation, err := a.sessions.sessionStore.signingGeneration()
	if err != nil {
		return "", err
	}
	sum := sha256.Sum256([]byte("inkrill/collaboration-generation/v1\x00" + generation))
	return hex.EncodeToString(sum[:16]), nil
}
