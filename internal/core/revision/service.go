package revision

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log/slog"
	"mime"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/perber/wiki/internal/core/markdown"
	"github.com/perber/wiki/internal/core/shared"
	sharederrors "github.com/perber/wiki/internal/core/shared/errors"
	"github.com/perber/wiki/internal/core/tree"
)

// assetManifestEntry is the in-memory cache entry for a page's latest asset manifest hash.
type assetManifestEntry struct {
	hash string
}

const (
	errContentHashMismatch       = "content hash mismatch: computed=%s saved=%s"
	errAssetManifestHashMismatch = "asset manifest hash mismatch: computed=%s saved=%s"
	errFailedToRestorePage       = "Failed to restore page"
	errFailedToRestorePageFmt    = "failed to restore page %s"
)

type Service struct {
	storageDir         string
	pages              *tree.TreeService
	store              *FSStore
	maxRevisions       int // 0 = unlimited
	coalesceWindow     time.Duration
	log                *slog.Logger
	assetManifestCache sync.Map // pageID → assetManifestEntry
	pageLocks          sync.Map // pageID → *sync.Mutex
}

type ServiceOptions struct {
	MaxRevisions   int           // Maximum revisions to keep per page; 0 = unlimited
	CoalesceWindow time.Duration // Window for coalescing rapid successive saves; 0 = disabled
}

func NewService(storageDir string, pages *tree.TreeService, logger *slog.Logger, opts ...ServiceOptions) *Service {
	if logger == nil {
		logger = slog.Default()
	}

	var maxRevisions int
	var coalesceWindow time.Duration
	if len(opts) > 0 {
		maxRevisions = opts[0].MaxRevisions
		coalesceWindow = opts[0].CoalesceWindow
	}

	store := NewFSStore(storageDir, logger)
	return &Service{
		storageDir:     storageDir,
		pages:          pages,
		store:          store,
		maxRevisions:   maxRevisions,
		coalesceWindow: coalesceWindow,
		log:            logger.With("component", "RevisionService"),
	}
}

// pruneAfterSave removes the oldest revisions beyond the configured limit.
// Errors are non-fatal and only logged — a prune failure must not fail the save.
func (s *Service) pruneAfterSave(pageID string) {
	if s.maxRevisions <= 0 {
		return
	}
	if err := s.store.PruneRevisions(pageID, s.maxRevisions); err != nil {
		s.log.Warn("failed to prune old revisions", "pageID", pageID, "maxRevisions", s.maxRevisions, "error", err)
	}
}

// CapturePageState returns a full detached snapshot including current assets.
// This is the "expensive" path and is mainly used for asset changes and delete.
func (s *Service) CapturePageState(pageID string) (*RevisionState, error) {
	return s.capturePageState(pageID, true)
}

// RecordContentUpdate records a content revision.
// Performance choice for V1:
//   - only content is re-hashed every time
//   - the latest asset manifest is reused if it already exists
//   - if this is the first revision for the page, assets are captured once
//
// Assumption: asset changes go through Upload/Rename/Delete hooks and call RecordAssetChange.
func (s *Service) RecordContentUpdate(pageID, authorID, summary string) (*Revision, bool, error) {
	page, err := s.pages.GetPage(pageID)
	if err != nil {
		return nil, false, err
	}
	return s.recordContentUpdateForPage(page, authorID, summary)
}

func (s *Service) RecordContentUpdates(pages []*tree.Page, authorID, summary string) []error {
	errs := make([]error, len(pages))
	if len(pages) == 0 {
		return errs
	}

	type batchItem struct {
		index int
		page  *tree.Page
	}

	grouped := make(map[string][]batchItem)
	nilItems := make([]int, 0)
	for i, page := range pages {
		if page == nil {
			nilItems = append(nilItems, i)
			continue
		}
		grouped[page.ID] = append(grouped[page.ID], batchItem{index: i, page: page})
	}

	for _, i := range nilItems {
		errs[i] = fmt.Errorf("page is required")
	}

	parallelism := runtime.GOMAXPROCS(0)
	if parallelism < 1 {
		parallelism = 1
	}
	sem := make(chan struct{}, parallelism)

	var wg sync.WaitGroup
	wg.Add(len(grouped))
	for _, items := range grouped {
		go func(items []batchItem) {
			defer wg.Done()
			sem <- struct{}{}
			defer func() { <-sem }()

			for _, item := range items {
				if _, _, err := s.recordContentUpdateForPage(item.page, authorID, summary); err != nil {
					errs[item.index] = err
				}
			}
		}(items)
	}
	wg.Wait()

	return errs
}

// RecordAssetChange records a full snapshot when live assets changed.
// This method hashes the current assets and only writes a new revision when
// content or the asset manifest actually changed.
func (s *Service) RecordAssetChange(pageID, authorID, summary string) (*Revision, bool, error) {
	mu := s.pageWriteLock(pageID)
	mu.Lock()
	defer mu.Unlock()

	prev, err := s.store.GetLatestRevision(pageID)
	if err != nil {
		return nil, false, err
	}

	state, err := s.capturePageState(pageID, true)
	if err != nil {
		return nil, false, err
	}

	if prev != nil &&
		prev.ContentHash == state.ContentHash &&
		prev.AssetManifestHash == state.AssetManifestHash {
		return prev, false, nil
	}

	contentHash, err := s.store.SaveContentBlob(pageID, []byte(state.Content))
	if err != nil {
		return nil, false, err
	}
	if contentHash != state.ContentHash {
		return nil, false, fmt.Errorf(errContentHashMismatch, state.ContentHash, contentHash)
	}

	if err := s.persistLiveAssets(pageID, state.Assets); err != nil {
		return nil, false, err
	}

	savedManifestHash, err := s.store.SaveAssetManifest(state.Assets)
	if err != nil {
		return nil, false, err
	}
	if savedManifestHash != state.AssetManifestHash {
		return nil, false, fmt.Errorf(errAssetManifestHashMismatch, state.AssetManifestHash, savedManifestHash)
	}

	rev, err := s.newRevision(RevisionTypeAssetUpdate, state, authorID, summary, savedManifestHash)
	if err != nil {
		return nil, false, err
	}
	if err := s.store.SaveRevision(rev); err != nil {
		return nil, false, err
	}
	s.assetManifestCache.Store(rev.PageID, assetManifestEntry{hash: savedManifestHash})
	s.pruneAfterSave(rev.PageID)

	return rev, true, nil
}

func (s *Service) RecordStructureChange(pageID, authorID, summary string) (*Revision, bool, error) {
	mu := s.pageWriteLock(pageID)
	mu.Lock()
	defer mu.Unlock()

	prev, err := s.store.GetLatestRevision(pageID)
	if err != nil {
		return nil, false, err
	}

	state, err := s.capturePageState(pageID, false)
	if err != nil {
		return nil, false, err
	}

	assetManifestHash, err := s.resolveAssetManifestHash(pageID, prev)
	if err != nil {
		return nil, false, err
	}

	contentHash, err := s.store.SaveContentBlob(pageID, []byte(state.Content))
	if err != nil {
		return nil, false, err
	}
	if contentHash != state.ContentHash {
		return nil, false, fmt.Errorf(errContentHashMismatch, state.ContentHash, contentHash)
	}

	rev, err := s.newRevision(RevisionTypeStructureUpdate, state, authorID, summary, assetManifestHash)
	if err != nil {
		return nil, false, err
	}
	if err := s.store.SaveRevision(rev); err != nil {
		return nil, false, err
	}
	s.pruneAfterSave(rev.PageID)

	return rev, true, nil
}

func (s *Service) resolveAssetManifestHash(pageID string, prev *Revision) (string, error) {
	// Check in-memory cache first — avoids a full asset scan on every content save.
	// Use a stat to verify the file still exists without parsing its JSON content.
	if v, ok := s.assetManifestCache.Load(pageID); ok {
		entry := v.(assetManifestEntry)
		if s.store.AssetManifestExists(entry.hash) {
			return entry.hash, nil
		}
		s.assetManifestCache.Delete(pageID)
	}

	if prev != nil && prev.AssetManifestHash != "" {
		if _, err := s.store.LoadAssetManifest(prev.AssetManifestHash); err == nil {
			s.assetManifestCache.Store(pageID, assetManifestEntry{hash: prev.AssetManifestHash})
			return prev.AssetManifestHash, nil
		}
	}

	fullState, err := s.capturePageState(pageID, true)
	if err != nil {
		return "", err
	}
	if err := s.persistLiveAssets(pageID, fullState.Assets); err != nil {
		return "", err
	}
	savedManifestHash, err := s.store.SaveAssetManifest(fullState.Assets)
	if err != nil {
		return "", err
	}
	if savedManifestHash != fullState.AssetManifestHash {
		return "", fmt.Errorf(errAssetManifestHashMismatch, fullState.AssetManifestHash, savedManifestHash)
	}
	s.assetManifestCache.Store(pageID, assetManifestEntry{hash: savedManifestHash})
	return savedManifestHash, nil
}

func (s *Service) ListRevisions(pageID string) ([]*Revision, error) {
	return s.store.ListRevisions(pageID)
}

func (s *Service) ListRevisionsPage(pageID, cursor string, limit int) ([]*Revision, string, error) {
	return s.store.ListRevisionsPage(pageID, cursor, limit)
}

func (s *Service) GetLatestRevision(pageID string) (*Revision, error) {
	return s.store.GetLatestRevision(pageID)
}

func (s *Service) GetRevisionSnapshot(pageID, revisionID string) (*RevisionSnapshot, error) {
	rev, err := s.store.GetRevision(pageID, revisionID)
	if err != nil {
		return nil, err
	}

	content, err := s.store.ReadContentBlob(rev.PageID, rev.ContentHash)
	if err != nil {
		return nil, sharederrors.NewLocalizedError(
			"revision_preview_content_unavailable",
			"Revision content is unavailable",
			"revision content for page %s revision %s is unavailable",
			err,
			pageID,
			revisionID,
		)
	}

	assets, err := s.store.LoadAssetManifest(rev.AssetManifestHash)
	if err != nil {
		return nil, sharederrors.NewLocalizedError(
			"revision_preview_assets_unavailable",
			"Revision assets are unavailable",
			"revision assets for page %s revision %s are unavailable",
			err,
			pageID,
			revisionID,
		)
	}

	return &RevisionSnapshot{
		Revision: rev,
		Content:  string(content),
		Assets:   cloneAndSortAssetRefs(assets),
	}, nil
}

func (s *Service) CompareRevisionSnapshots(pageID, baseRevisionID, targetRevisionID string) (*RevisionComparison, error) {
	base, err := s.GetRevisionSnapshot(pageID, baseRevisionID)
	if err != nil {
		return nil, err
	}
	target, err := s.GetRevisionSnapshot(pageID, targetRevisionID)
	if err != nil {
		return nil, err
	}
	return &RevisionComparison{
		Base:           base,
		Target:         target,
		ContentChanged: base.Content != target.Content,
		AssetChanges:   compareRevisionAssets(base.Assets, target.Assets),
	}, nil
}

func (s *Service) GetRevisionAsset(pageID, revisionID, assetName string) (*RevisionAssetContent, error) {
	asset, file, err := s.OpenRevisionAsset(pageID, revisionID, assetName)
	if err != nil {
		return nil, err
	}
	_ = file.Close()
	return asset, nil
}

// OpenRevisionAsset opens the blob while resolving the revision and asset.
// The caller is responsible for closing the returned file.
func (s *Service) OpenRevisionAsset(pageID, revisionID, assetName string) (*RevisionAssetContent, *os.File, error) {
	assetName = strings.TrimSpace(strings.TrimPrefix(assetName, "/"))
	if assetName == "" {
		return nil, nil, sharederrors.NewLocalizedError(
			"revision_preview_asset_invalid_name",
			"Revision asset name is invalid",
			"revision asset name for page %s revision %s is invalid",
			fmt.Errorf("asset name is required"),
			pageID,
			revisionID,
		)
	}

	rev, err := s.store.GetRevision(pageID, revisionID)
	if err != nil {
		return nil, nil, err
	}

	assets, err := s.store.LoadAssetManifest(rev.AssetManifestHash)
	if err != nil {
		return nil, nil, sharederrors.NewLocalizedError(
			"revision_preview_assets_unavailable",
			"Revision assets are unavailable",
			"revision assets for page %s revision %s are unavailable",
			err,
			pageID,
			revisionID,
		)
	}

	for _, asset := range assets {
		if asset.Name != assetName {
			continue
		}

		file, err := s.store.OpenAssetBlob(asset.SHA256)
		if err != nil {
			return nil, nil, sharederrors.NewLocalizedError(
				"revision_preview_asset_blob_unavailable",
				"Revision asset is unavailable",
				"revision asset %s for page %s revision %s is unavailable",
				err,
				assetName,
				pageID,
				revisionID,
			)
		}

		return &RevisionAssetContent{
			Asset: asset,
			Path:  s.store.AssetBlobPath(asset.SHA256),
		}, file, nil
	}

	return nil, nil, sharederrors.NewLocalizedError(
		"revision_preview_asset_not_found",
		"Revision asset not found",
		"revision asset %s for page %s revision %s not found",
		fmt.Errorf("asset %q not found in revision manifest", assetName),
		assetName,
		pageID,
		revisionID,
	)
}

func compareRevisionAssets(baseAssets, targetAssets []AssetRef) []RevisionAssetDelta {
	baseByName := make(map[string]AssetRef, len(baseAssets))
	for _, asset := range baseAssets {
		baseByName[asset.Name] = asset
	}
	targetByName := make(map[string]AssetRef, len(targetAssets))
	for _, asset := range targetAssets {
		targetByName[asset.Name] = asset
	}
	changes := make([]RevisionAssetDelta, 0)
	for name, baseAsset := range baseByName {
		targetAsset, ok := targetByName[name]
		if !ok {
			changes = append(changes, RevisionAssetDelta{Name: name, Status: "removed"})
			continue
		}
		if baseAsset.SHA256 != targetAsset.SHA256 || baseAsset.SizeBytes != targetAsset.SizeBytes {
			changes = append(changes, RevisionAssetDelta{Name: name, Status: "modified"})
		}
	}
	for name := range targetByName {
		if _, ok := baseByName[name]; !ok {
			changes = append(changes, RevisionAssetDelta{Name: name, Status: "added"})
		}
	}
	sort.SliceStable(changes, func(i, j int) bool { return changes[i].Name < changes[j].Name })
	return changes
}

func (s *Service) DeletePageData(pageID string) error {
	pageID = strings.TrimSpace(pageID)
	if pageID == "" {
		return nil
	}

	if err := s.store.DeletePageRevisions(pageID); err != nil {
		return err
	}
	s.assetManifestCache.Delete(pageID)

	return nil
}

func (s *Service) CheckRevisionIntegrity(pageID string) ([]RevisionIntegrityIssue, error) {
	revisions, err := s.store.ListRevisions(pageID)
	if err != nil {
		return nil, err
	}

	issues := make([]RevisionIntegrityIssue, 0)
	for _, rev := range revisions {
		if rev == nil {
			continue
		}
		if strings.TrimSpace(rev.ContentHash) != "" {
			rc, err := s.store.OpenContentBlob(rev.PageID, rev.ContentHash)
			if err != nil {
				issues = append(issues, RevisionIntegrityIssue{PageID: rev.PageID, RevisionID: rev.ID, Code: "missing_content_blob", Message: "Revision content blob is missing or unreadable", Path: s.store.contentBlobPath(rev.PageID, rev.ContentHash)})
			} else {
				_ = rc.Close()
			}
		}
		refs, err := s.store.LoadAssetManifest(rev.AssetManifestHash)
		if err != nil {
			issues = append(issues, RevisionIntegrityIssue{PageID: rev.PageID, RevisionID: rev.ID, Code: "missing_asset_manifest", Message: "Revision asset manifest is missing or unreadable", Path: s.store.assetManifestPath(rev.AssetManifestHash)})
			continue
		}
		for _, ref := range refs {
			blobPath := s.store.AssetBlobPath(ref.SHA256)
			f, err := s.store.OpenAssetBlob(ref.SHA256)
			if err != nil {
				issues = append(issues, RevisionIntegrityIssue{PageID: rev.PageID, RevisionID: rev.ID, Code: "missing_asset_blob", Message: fmt.Sprintf("Revision asset blob for %s is missing or unreadable", ref.Name), Path: blobPath})
				continue
			}
			hasher := sha256.New()
			size, copyErr := io.Copy(hasher, f)
			_ = f.Close()
			if copyErr != nil {
				issues = append(issues, RevisionIntegrityIssue{PageID: rev.PageID, RevisionID: rev.ID, Code: "missing_asset_blob", Message: fmt.Sprintf("Revision asset blob for %s is missing or unreadable", ref.Name), Path: blobPath})
				continue
			}
			if hex.EncodeToString(hasher.Sum(nil)) != ref.SHA256 {
				issues = append(issues, RevisionIntegrityIssue{PageID: rev.PageID, RevisionID: rev.ID, Code: "asset_blob_hash_mismatch", Message: fmt.Sprintf("Revision asset blob for %s failed hash verification", ref.Name), Path: blobPath})
				continue
			}
			if size != ref.SizeBytes {
				issues = append(issues, RevisionIntegrityIssue{PageID: rev.PageID, RevisionID: rev.ID, Code: "asset_blob_size_mismatch", Message: fmt.Sprintf("Revision asset blob for %s failed size verification", ref.Name), Path: blobPath})
			}
		}
	}
	return issues, nil
}

// RestoreRevision runs an immediate internal restore without a separate
// preview. Interactive callers must use RestoreRevisionIfCurrent.
func (s *Service) RestoreRevision(pageID, revisionID, authorID string) error {
	lock := s.pages.ContentLock()
	lock.Lock()
	defer lock.Unlock()
	return s.restoreRevision(pageID, revisionID, authorID, nil)
}

func (s *Service) restoreRevision(pageID, revisionID, authorID string, seen *RestoreBaseline) error {
	pageID = strings.TrimSpace(pageID)
	revisionID = strings.TrimSpace(revisionID)
	if pageID == "" {
		return sharederrors.NewLocalizedError(
			"revision_restore_invalid_page_id",
			errFailedToRestorePage,
			errFailedToRestorePageFmt,
			nil,
			pageID,
		)
	}
	if revisionID == "" {
		return sharederrors.NewLocalizedError(
			"revision_restore_invalid_revision",
			"Restore revision is invalid",
			"restore revision %s for page %s is invalid",
			nil,
			revisionID,
			pageID,
		)
	}

	if _, err := s.pages.GetPage(pageID); err != nil {
		if errors.Is(err, tree.ErrPageNotFound) {
			return sharederrors.NewLocalizedError(
				"revision_restore_page_not_found",
				"Page not found",
				"page %s not found",
				err,
				pageID,
			)
		}
		return sharederrors.NewLocalizedError(
			"revision_restore_failed",
			errFailedToRestorePage,
			errFailedToRestorePageFmt,
			err,
			pageID,
		)
	}

	mu := s.pageWriteLock(pageID)
	mu.Lock()
	defer mu.Unlock()

	rev, err := s.store.GetRevision(pageID, revisionID)
	if err != nil {
		if os.IsNotExist(err) {
			return sharederrors.NewLocalizedError(
				"revision_restore_revision_not_found",
				"Restore revision not found",
				"restore revision %s for page %s not found",
				err,
				revisionID,
				pageID,
			)
		}
		return sharederrors.NewLocalizedError(
			"revision_restore_failed",
			errFailedToRestorePage,
			errFailedToRestorePageFmt,
			err,
			pageID,
		)
	}

	content, err := s.store.ReadContentBlob(pageID, rev.ContentHash)
	if err != nil {
		return sharederrors.NewLocalizedError(
			"revision_restore_content_missing",
			"Restore content is unavailable",
			"restore content for page %s is unavailable",
			err,
			pageID,
		)
	}

	assets, err := s.store.LoadAssetManifest(rev.AssetManifestHash)
	if err != nil {
		return sharederrors.NewLocalizedError(
			"revision_restore_assets_missing",
			"Restore assets are unavailable",
			"restore assets for page %s are unavailable",
			err,
			pageID,
		)
	}

	beforeState, err := s.capturePageState(pageID, true)
	if err != nil {
		return sharederrors.NewLocalizedError(
			"revision_restore_failed",
			errFailedToRestorePage,
			errFailedToRestorePageFmt,
			err,
			pageID,
		)
	}

	if seen != nil {
		if err := s.checkRestoreBaseline(beforeState, *seen); err != nil {
			return err
		}
	}

	// The live set may contain files that have never been included in a revision.
	// Keep their blobs available before replacing the assets on disk.
	if err := s.persistLiveAssets(pageID, beforeState.Assets); err != nil {
		return sharederrors.NewLocalizedError(
			"revision_restore_failed",
			errFailedToRestorePage,
			errFailedToRestorePageFmt,
			err,
			pageID,
		)
	}

	restoredContent, restorePreserveFrontmatter, err := buildRestoredRawContent(pageID, rev.ExtraFrontmatter, rev.HasCapturedFrontmatter(), string(content))
	if err != nil {
		return sharederrors.NewLocalizedError(
			"revision_restore_failed",
			errFailedToRestorePage,
			errFailedToRestorePageFmt,
			err,
			pageID,
		)
	}
	if err := s.pages.UpdateNode(tree.UpdateNodeInput{
		UserID:              authorID,
		ID:                  pageID,
		Title:               rev.Title,
		Slug:                beforeState.Slug,
		Content:             &restoredContent,
		ExpectedVersion:     stateVersion(beforeState),
		PreserveFrontmatter: restorePreserveFrontmatter,
	}); err != nil {
		if errors.Is(err, tree.ErrVersionConflict) {
			return restoreConflict()
		}
		return sharederrors.NewLocalizedError(
			"revision_restore_failed",
			errFailedToRestorePage,
			errFailedToRestorePageFmt,
			err,
			pageID,
		)
	}

	// ContentLock excludes concurrent API writes. Also pin compensation to
	// our own write so a later tree update cannot be undone by a rollback.
	written, err := s.pages.FindPageByID(pageID)
	if err != nil {
		return err
	}
	writtenVersion := written.Version()
	if err = s.restoreAssets(pageID, assets); err == nil {
		err = s.recordRestoreRevision(pageID, authorID)
	}
	if err == nil {
		return nil
	}

	rollbackContent, preserve, buildErr := buildRestoredRawContent(pageID, beforeState.ExtraFrontmatter, true, beforeState.Content)
	if buildErr != nil {
		s.log.Warn("failed to rebuild rollback content", "pageID", pageID, "error", buildErr)
		rollbackContent = beforeState.Content
		preserve = false
	}
	rollbackErr := s.pages.UpdateNode(tree.UpdateNodeInput{
		UserID: authorID, ID: pageID, Title: beforeState.Title, Slug: beforeState.Slug,
		Content: &rollbackContent, ExpectedVersion: writtenVersion, PreserveFrontmatter: preserve,
	})
	if rollbackErr != nil {
		s.log.Warn("failed to rollback restored content", "pageID", pageID, "error", rollbackErr)
	}
	if !errors.Is(rollbackErr, tree.ErrVersionConflict) && !errors.Is(rollbackErr, tree.ErrPageNotFound) {
		if assetErr := s.restoreAssets(pageID, beforeState.Assets); assetErr != nil {
			s.log.Warn("failed to rollback restored assets", "pageID", pageID, "error", assetErr)
		}
	}
	return sharederrors.NewLocalizedError("revision_restore_failed", errFailedToRestorePage, errFailedToRestorePageFmt, err, pageID)
}

func (s *Service) capturePageState(pageID string, withAssets bool) (*RevisionState, error) {
	page, err := s.pages.GetPage(pageID)
	if err != nil {
		return nil, err
	}

	state := s.revisionStateFromPage(page)
	if err := s.enrichStateWithExtraFrontmatter(page.ID, state); err != nil {
		return nil, err
	}

	if !withAssets {
		return state, nil
	}

	assets, err := s.scanLiveAssets(pageID)
	if err != nil {
		return nil, err
	}

	state.Assets = assets
	hash, err := computeAssetManifestHash(assets)
	if err != nil {
		return nil, err
	}
	state.AssetManifestHash = hash

	return state, nil
}

func (s *Service) revisionStateFromPage(page *tree.Page) *RevisionState {
	parentID := ""
	if page.Parent != nil && page.Parent.ID != "root" {
		parentID = page.Parent.ID
	}

	// Page.Content normalizes CRLF in files with frontmatter. Store and hash
	// the same literal bytes so a restore can reproduce mixed line endings.
	// Bulk rewrites may supply the body alone, without a RawContent snapshot.
	body := page.Content
	if strings.Contains(page.RawContent, "\r") {
		body = markdown.OriginalBody(page.RawContent)
	}
	return &RevisionState{
		PageID:        page.ID,
		ParentID:      parentID,
		Title:         page.Title,
		Slug:          page.Slug,
		Kind:          string(page.Kind),
		Path:          page.CalculatePath(),
		Content:       body,
		ContentHash:   sha256HexBytes([]byte(body)),
		PageCreatedAt: page.Metadata.CreatedAt.UTC(),
		PageUpdatedAt: page.Metadata.UpdatedAt.UTC(),
		CreatorID:     strings.TrimSpace(page.Metadata.CreatorID),
		LastAuthorID:  strings.TrimSpace(page.Metadata.LastAuthorID),
		CapturedAt:    time.Now().UTC(),
	}
}

func (s *Service) pageWriteLock(pageID string) *sync.Mutex {
	v, _ := s.pageLocks.LoadOrStore(pageID, &sync.Mutex{})
	return v.(*sync.Mutex)
}

func (s *Service) shouldCoalesce(prev *Revision, authorID string) bool {
	if s.coalesceWindow <= 0 || prev == nil {
		return false
	}
	elapsed := time.Since(prev.CreatedAt)
	return prev.Type == RevisionTypeContentUpdate &&
		prev.AuthorID == strings.TrimSpace(authorID) &&
		elapsed >= 0 &&
		elapsed <= s.coalesceWindow
}

func (s *Service) recordContentUpdateForPage(page *tree.Page, authorID, summary string) (*Revision, bool, error) {
	mu := s.pageWriteLock(page.ID)
	mu.Lock()
	defer mu.Unlock()

	prev, err := s.store.GetLatestRevision(page.ID)
	if err != nil {
		return nil, false, err
	}

	state := s.revisionStateFromPage(page)
	if err := s.enrichStateWithExtraFrontmatter(page.ID, state); err != nil {
		return nil, false, err
	}

	if prev != nil && prev.ContentHash == state.ContentHash && sameRevisionFrontmatter(prev, state) {
		return prev, false, nil
	}

	if s.shouldCoalesce(prev, authorID) {
		s.log.Debug("coalescing revision", "pageID", page.ID, "revisionID", prev.ID, "authorID", authorID)
		oldHash := prev.ContentHash
		contentHash, err := s.store.SaveContentBlob(page.ID, []byte(state.Content))
		if err != nil {
			return nil, false, err
		}
		if contentHash != state.ContentHash {
			return nil, false, fmt.Errorf(errContentHashMismatch, state.ContentHash, contentHash)
		}
		assetManifestHash, err := s.resolveAssetManifestHash(page.ID, prev)
		if err != nil {
			return nil, false, err
		}
		prev.ContentHash = contentHash
		prev.AssetManifestHash = assetManifestHash
		prev.ExtraFrontmatter = state.ExtraFrontmatter
		prev.ExtraFrontmatterHash = state.ExtraFrontmatterHash
		prev.Title = state.Title
		prev.Slug = state.Slug
		prev.Path = state.Path
		prev.PageUpdatedAt = state.PageUpdatedAt
		prev.LastAuthorID = state.LastAuthorID
		prev.Summary = summary
		if err := s.store.UpdateRevision(prev); err != nil {
			return nil, false, err
		}
		if oldHash != contentHash {
			if err := s.store.DeleteContentBlobIfUnreferenced(page.ID, oldHash); err != nil {
				s.log.Warn("failed to gc orphaned content blob", "pageID", page.ID, "hash", oldHash, "error", err)
			}
		}
		return prev, true, nil
	}

	assetManifestHash, err := s.resolveAssetManifestHash(page.ID, prev)
	if err != nil {
		return nil, false, err
	}

	contentHash, err := s.store.SaveContentBlob(page.ID, []byte(state.Content))
	if err != nil {
		return nil, false, err
	}
	if contentHash != state.ContentHash {
		return nil, false, fmt.Errorf(errContentHashMismatch, state.ContentHash, contentHash)
	}

	rev, err := s.newRevision(RevisionTypeContentUpdate, state, authorID, summary, assetManifestHash)
	if err != nil {
		return nil, false, err
	}
	if err := s.store.SaveRevision(rev); err != nil {
		return nil, false, err
	}
	s.pruneAfterSave(rev.PageID)

	return rev, true, nil
}

func (s *Service) newRevision(t RevisionType, state *RevisionState, authorID, summary, assetManifestHash string) (*Revision, error) {
	revisionID, err := shared.GenerateUniqueID()
	if err != nil {
		return nil, fmt.Errorf("generate revision id: %w", err)
	}

	return &Revision{
		ID:                   revisionID,
		PageID:               state.PageID,
		ParentID:             state.ParentID,
		Type:                 t,
		AuthorID:             strings.TrimSpace(authorID),
		CreatedAt:            time.Now().UTC(),
		Title:                state.Title,
		Slug:                 state.Slug,
		Kind:                 state.Kind,
		Path:                 state.Path,
		ContentHash:          state.ContentHash,
		ExtraFrontmatter:     state.ExtraFrontmatter,
		ExtraFrontmatterHash: state.ExtraFrontmatterHash,
		AssetManifestHash:    assetManifestHash,
		PageCreatedAt:        state.PageCreatedAt.UTC(),
		PageUpdatedAt:        state.PageUpdatedAt.UTC(),
		CreatorID:            strings.TrimSpace(state.CreatorID),
		LastAuthorID:         strings.TrimSpace(state.LastAuthorID),
		Summary:              summary,
	}, nil
}

func (s *Service) enrichStateWithExtraFrontmatter(pageID string, state *RevisionState) error {
	if state == nil {
		return fmt.Errorf("revision state is required")
	}

	raw, err := s.pages.ReadPageRaw(pageID)
	if err != nil {
		return err
	}

	fm, _, has, err := markdown.ParseFrontmatter(raw)
	if err != nil {
		return err
	}
	if !has || len(fm.ExtraFields) == 0 {
		state.ExtraFrontmatter = nil
		state.ExtraFrontmatterHash = emptyFrontmatterHash
		return nil
	}

	hash, err := hashExtraFrontmatter(fm.ExtraFields)
	if err != nil {
		return err
	}
	state.ExtraFrontmatter = fm.ExtraFields
	state.ExtraFrontmatterHash = hash
	return nil
}

// Older revisions omitted the hash for empty frontmatter. Do not create a
// duplicate version on startup just to upgrade a legacy empty snapshot.
func sameRevisionFrontmatter(prev *Revision, state *RevisionState) bool {
	return prev.ExtraFrontmatterHash == state.ExtraFrontmatterHash ||
		!prev.HasCapturedFrontmatter() && state.ExtraFrontmatterHash == emptyFrontmatterHash
}

func hashExtraFrontmatter(extra map[string]interface{}) (string, error) {
	if len(extra) == 0 {
		return emptyFrontmatterHash, nil
	}

	raw, err := json.Marshal(extra)
	if err != nil {
		return "", fmt.Errorf("marshal extra frontmatter: %w", err)
	}
	return sha256HexBytes(raw), nil
}

func buildRestoredRawContent(pageID string, extra map[string]interface{}, captured bool, body string) (string, bool, error) {
	if !captured {
		return body, false, nil
	}

	// An explicit header replaces the metadata even when the captured user
	// fields are empty. The tree preserves its own managed fields separately.
	raw, err := markdown.BuildMarkdownWithFrontmatter(markdown.Frontmatter{
		LeafWikiID:  pageID,
		ExtraFields: extra,
	}, body)
	if err != nil {
		return "", false, err
	}

	return raw, true, nil
}

func (s *Service) persistLiveAssets(pageID string, refs []AssetRef) error {
	if len(refs) == 0 {
		return nil
	}
	if err := validateAssetRefs(refs); err != nil {
		return err
	}
	dir, err := s.openLiveAssetDir(pageID)
	if err != nil {
		return err
	}
	defer func() { _ = dir.Close() }()

	for _, ref := range refs {
		file, err := openRegular(dir, ref.Name)
		if err != nil {
			return fmt.Errorf("open live asset %q: %w", ref.Name, err)
		}
		hash, size, err := s.store.saveAssetBlob(file)
		_ = file.Close()
		if err != nil {
			return err
		}
		if hash != ref.SHA256 {
			return fmt.Errorf("asset hash mismatch for %s: computed=%s saved=%s", ref.Name, ref.SHA256, hash)
		}
		if size != ref.SizeBytes {
			return fmt.Errorf("asset size mismatch for %s: computed=%d saved=%d", ref.Name, ref.SizeBytes, size)
		}
	}
	return nil
}

func (s *Service) scanLiveAssets(pageID string) ([]AssetRef, error) {
	dir, err := s.openLiveAssetDir(pageID)
	if err != nil {
		if os.IsNotExist(err) {
			return []AssetRef{}, nil
		}
		return nil, fmt.Errorf("open live asset directory: %w", err)
	}
	defer func() { _ = dir.Close() }()
	entries, err := fs.ReadDir(dir.FS(), ".")
	if err != nil {
		return nil, fmt.Errorf("read live asset directory: %w", err)
	}

	refs := make([]AssetRef, 0, len(entries))
	for _, entry := range entries {
		if !entry.Type().IsRegular() || validateStorageID(entry.Name()) != nil {
			continue
		}

		ref, err := buildAssetRef(dir, entry.Name())
		if err != nil {
			return nil, err
		}
		refs = append(refs, ref)
	}

	sort.SliceStable(refs, func(i, j int) bool {
		if refs[i].Name == refs[j].Name {
			return refs[i].SHA256 < refs[j].SHA256
		}
		return refs[i].Name < refs[j].Name
	})

	return refs, nil
}

// Assumption for V1:
// live assets are stored under <storageDir>/assets/<pageID>/...
// If your AssetService uses a different on-disk layout, only change this method.
func (s *Service) liveAssetDir(pageID string) string {
	return filepath.Join(s.storageDir, "assets", pageID)
}

func (s *Service) openLiveAssetDir(pageID string) (*os.Root, error) {
	if err := validateStorageID(pageID); err != nil {
		return nil, fmt.Errorf(errInvalidPageID, err)
	}
	return openConfinedDir(s.storageDir, s.liveAssetDir(pageID), false)
}

func buildAssetRef(dir *os.Root, name string) (AssetRef, error) {
	file, err := openRegular(dir, name)
	if err != nil {
		return AssetRef{}, fmt.Errorf("open asset %q: %w", name, err)
	}
	defer func() { _ = file.Close() }()

	hasher := sha256.New()
	size, err := io.Copy(hasher, file)
	if err != nil {
		return AssetRef{}, fmt.Errorf("hash asset %q: %w", name, err)
	}

	mimeType := mime.TypeByExtension(strings.ToLower(filepath.Ext(name)))
	if mimeType == "" {
		mimeType = "application/octet-stream"
	}

	return AssetRef{
		Name:      name,
		SHA256:    hex.EncodeToString(hasher.Sum(nil)),
		SizeBytes: size,
		MIMEType:  mimeType,
	}, nil
}

func computeAssetManifestHash(items []AssetRef) (string, error) {
	canonical := cloneAndSortAssetRefs(items)

	raw, err := json.Marshal(assetManifest{Items: canonical})
	if err != nil {
		return "", fmt.Errorf("marshal asset manifest for hash: %w", err)
	}

	sum := sha256.Sum256(raw)
	return hex.EncodeToString(sum[:]), nil
}

func (s *Service) restoreAssets(pageID string, refs []AssetRef) error {
	if err := validateStorageID(pageID); err != nil {
		return fmt.Errorf(errInvalidPageID, err)
	}
	if err := validateAssetRefs(refs); err != nil {
		return err
	}
	assets, err := openConfinedDir(s.storageDir, filepath.Join(s.storageDir, "assets"), len(refs) > 0)
	if os.IsNotExist(err) && len(refs) == 0 {
		return nil
	}
	if err != nil {
		return err
	}
	defer func() { _ = assets.Close() }()
	info, err := assets.Lstat(pageID)
	if err == nil && info.Mode().Type() != os.ModeDir {
		return fmt.Errorf("live asset page directory is not a directory")
	}
	if err != nil && !os.IsNotExist(err) {
		return err
	}
	if err := assets.RemoveAll(pageID); err != nil && !os.IsNotExist(err) {
		return fmt.Errorf("reset live asset dir: %w", err)
	}
	if len(refs) == 0 {
		return nil
	}
	dir, err := openConfinedChildDir(assets, pageID, true)
	if err != nil {
		return fmt.Errorf("ensure live asset dir: %w", err)
	}
	defer func() { _ = dir.Close() }()

	for _, ref := range refs {
		if err := s.store.copyAssetBlob(ref.SHA256, ref.SizeBytes, dir, ref.Name); err != nil {
			return fmt.Errorf("restore asset %s: %w", ref.Name, err)
		}
	}

	return nil
}

func (s *Service) recordRestoreRevision(pageID, authorID string) error {
	state, err := s.capturePageState(pageID, true)
	if err != nil {
		return err
	}
	return s.saveRestoreRevision(state, authorID, "page restored")
}

// RecordLegacyRestore runs only on a private, staged copy of an existing
// site's history. An old ZIP may replace documents and assets independently
// of that history. Never reuse the previous manifest or coalesce with it.
func (s *Service) RecordLegacyRestore() error {
	return s.pages.WalkNodes(func(id string) error {
		state, err := s.CapturePageState(id)
		if err != nil {
			return err
		}
		prev, err := s.store.GetLatestRevision(id)
		if err != nil {
			return err
		}
		if prev != nil && prev.ContentHash == state.ContentHash &&
			prev.AssetManifestHash == state.AssetManifestHash &&
			prev.Title == state.Title && prev.Path == state.Path && prev.Kind == state.Kind &&
			sameRevisionFrontmatter(prev, state) {
			return nil
		}
		return s.saveRestoreRevision(state, "system", "legacy snapshot restored")
	})
}

func (s *Service) saveRestoreRevision(state *RevisionState, authorID, summary string) error {
	pageID := state.PageID
	contentHash, err := s.store.SaveContentBlob(pageID, []byte(state.Content))
	if err != nil {
		return err
	}
	if contentHash != state.ContentHash {
		return fmt.Errorf(errContentHashMismatch, state.ContentHash, contentHash)
	}

	if err := s.persistLiveAssets(pageID, state.Assets); err != nil {
		return err
	}

	savedManifestHash, err := s.store.SaveAssetManifest(state.Assets)
	if err != nil {
		return err
	}
	if savedManifestHash != state.AssetManifestHash {
		return fmt.Errorf(errAssetManifestHashMismatch, state.AssetManifestHash, savedManifestHash)
	}

	rev, err := s.newRevision(RevisionTypeRestore, state, authorID, summary, savedManifestHash)
	if err != nil {
		return err
	}
	if err := s.store.SaveRevision(rev); err != nil {
		return err
	}
	s.assetManifestCache.Store(pageID, assetManifestEntry{hash: savedManifestHash})
	return nil
}
