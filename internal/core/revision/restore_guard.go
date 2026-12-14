package revision

import (
	"strings"
	"time"

	sharederrors "github.com/perber/wiki/internal/core/shared/errors"
	"github.com/perber/wiki/internal/core/tree"
)

// RestoreBaseline identifies the live page the user saw alongside the target
// revision. A content edit may reuse a revision ID (coalescing) and an asset
// change does not advance the page's version, so neither alone is sufficient.
type RestoreBaseline struct {
	Version           string
	LatestRevisionID  string
	AssetManifestHash string
}

func (s *Service) ResetCaches() {
	// A live site restore can replace a page's history while retaining blobs
	// referenced by other pages. An old hash existing on disk is insufficient.
	s.assetManifestCache.Clear()
}

func restoreConflict() error {
	const message = "The page or its attachments changed. Review the latest differences before restoring."
	return sharederrors.NewLocalizedError("revision_restore_conflict", message, message, tree.ErrVersionConflict)
}

func stateVersion(state *RevisionState) string {
	if state.PageUpdatedAt.IsZero() {
		return ""
	}
	return state.PageUpdatedAt.UTC().Format(time.RFC3339Nano)
}

// RestoreRevisionIfCurrent is the interactive restore path. The caller holds
// ContentLock across this operation and the follow-up search and link updates.
func (s *Service) RestoreRevisionIfCurrent(pageID, revisionID, authorID string, seen RestoreBaseline) error {
	if strings.TrimSpace(seen.LatestRevisionID) == "" || seen.Version == tree.VersionUnchecked {
		return sharederrors.NewLocalizedError("revision_restore_invalid_baseline", "Missing restore baseline", "Missing restore baseline", nil)
	}
	return s.restoreRevision(pageID, revisionID, authorID, &seen)
}

func (s *Service) checkRestoreBaseline(state *RevisionState, seen RestoreBaseline) error {
	if stateVersion(state) != seen.Version {
		return restoreConflict()
	}
	latest, err := s.store.GetLatestRevision(state.PageID)
	if err != nil {
		return err
	}
	if latest == nil || latest.ID != seen.LatestRevisionID || latest.AssetManifestHash != seen.AssetManifestHash ||
		latest.ContentHash != state.ContentHash || (latest.HasCapturedFrontmatter() && !sameRevisionFrontmatter(latest, state)) {
		return restoreConflict()
	}
	if state.AssetManifestHash != seen.AssetManifestHash {
		// The manifest includes OS-specific MIME labels. Compare the actual
		// files on a platform change, and accept legacy empty manifests only
		// when there are no live files.
		refs, err := s.store.LoadAssetManifest(latest.AssetManifestHash)
		if err != nil {
			return err
		}
		if len(compareRevisionAssets(refs, state.Assets)) > 0 {
			return restoreConflict()
		}
	}
	return nil
}
