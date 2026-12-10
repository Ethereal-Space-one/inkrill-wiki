package revision

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"path/filepath"
	"strings"
	"time"
)

const revisionTimeLayout = "20060102T150405.000000000Z0700"

var errInvalidSHA256 = errors.New("expected a canonical SHA-256 hash")

func isCanonicalSHA256(hash string) bool {
	if len(hash) != hex.EncodedLen(sha256.Size) {
		return false
	}
	for _, c := range hash {
		if (c < '0' || c > '9') && (c < 'a' || c > 'f') {
			return false
		}
	}
	return true
}

// validateStorageID accepts a single, unambiguous basename on the host filesystem.
func validateStorageID(id string) error {
	if id == "" || strings.TrimSpace(id) != id || strings.HasSuffix(id, ".") ||
		strings.ContainsAny(id, "/\\:") || !filepath.IsLocal(id) {
		return errors.New("expected a storage basename")
	}
	for _, c := range id {
		if c < 0x20 || c == 0x7f {
			return errors.New("storage basename contains a control character")
		}
	}
	return nil
}

func revisionFileID(name string) (string, bool) {
	stem, isJSON := strings.CutSuffix(name, ".json")
	stamp, id, hasID := strings.Cut(stem, "_")
	if !isJSON || !hasID || validateStorageID(id) != nil {
		return "", false
	}
	created, err := time.Parse(revisionTimeLayout, stamp)
	return id, err == nil && revisionFileTimestamp(created) == stamp
}

func validateRevision(rev *Revision) error {
	switch {
	case rev == nil:
		return errors.New("revision is required")
	case strings.TrimSpace(rev.ID) == "":
		return errors.New("revision id is required")
	case validateStorageID(rev.PageID) != nil:
		return errors.New("page id is required")
	case rev.CreatedAt.IsZero():
		return errors.New("created_at is required")
	case validateStorageID(rev.ID) != nil:
		return fmt.Errorf("invalid revision id: %s", rev.ID)
	}
	for _, hash := range []string{rev.ContentHash, rev.AssetManifestHash, rev.ExtraFrontmatterHash} {
		if hash != "" && !isCanonicalSHA256(hash) {
			return errInvalidSHA256
		}
	}
	return nil
}

func validateAssetRefs(refs []AssetRef) error {
	seen := make(map[string]struct{}, len(refs))
	for _, ref := range refs {
		if err := validateStorageID(ref.Name); err != nil {
			return fmt.Errorf("invalid name in asset manifest: %w", err)
		}
		if !isCanonicalSHA256(ref.SHA256) {
			return errInvalidSHA256
		}
		if _, ok := seen[ref.Name]; ok {
			return fmt.Errorf("duplicate asset name in manifest: %s", ref.Name)
		}
		seen[ref.Name] = struct{}{}
	}
	return nil
}
