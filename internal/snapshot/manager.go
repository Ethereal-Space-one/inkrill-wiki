package snapshot

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"slices"
	"sort"
	"strings"
	"time"

	sharederrors "github.com/perber/wiki/internal/core/shared/errors"
)

// ErrAlreadyRunning is returned by TriggerSnapshot when a snapshot is
// already in progress. It carries no dynamic arguments, so it is a fixed
// package-level LocalizedError, matching wikiresync.ErrResyncAlreadyRunning.
var ErrAlreadyRunning = sharederrors.NewLocalizedError(
	"snapshot_already_running",
	"A snapshot is already in progress",
	"a snapshot is already in progress",
	nil,
)

const errFailedToListSnapshots = "Failed to list snapshots"

type SnapshotEntry struct {
	ID        string    `json:"id"`
	CreatedAt time.Time `json:"createdAt"`
	SizeBytes int64     `json:"sizeBytes"`
	// Computed on each listing. Omitted on disk and for unaffected entries.
	ArchiveIssue string `json:"archiveIssue,omitempty"`
}

type Manager struct {
	cfg    Config
	status Status
}

func NewManager(cfg Config) *Manager {
	return &Manager{cfg: cfg}
}

// TriggerSnapshot starts a snapshot job asynchronously.
// Returns ErrAlreadyRunning if a snapshot is already in progress.
func (m *Manager) TriggerSnapshot() error {
	if !m.status.TryStart() {
		return ErrAlreadyRunning
	}
	go func() {
		_ = m.runOnceLocked(context.Background())
	}()
	return nil
}

// RunOnce runs a snapshot synchronously, including retention pruning
// afterward, and updates status. Returns ErrAlreadyRunning if a snapshot is
// already in progress. Intended for the Scheduler, which serializes calls
// from its own goroutine loop.
func (m *Manager) RunOnce(ctx context.Context) error {
	if !m.status.TryStart() {
		return ErrAlreadyRunning
	}
	return m.runOnceLocked(ctx)
}

// runOnceLocked performs the snapshot + prune + status update. The caller
// must have already won the TryStart race. IsRunning is only released (via
// SetSuccess/SetError) once both the snapshot and pruning are done, so a
// concurrent RunOnce/TriggerSnapshot cannot start while pruning is still
// in flight. A panic anywhere in this chain (e.g. a corrupted-input panic
// inside zip/sqlite handling) is recovered here — not just logged by the
// Scheduler — so IsRunning is always reset and the feature never gets stuck.
func (m *Manager) runOnceLocked(ctx context.Context) (err error) {
	defer func() {
		if r := recover(); r != nil {
			err = fmt.Errorf("panic during snapshot: %v", r)
			m.status.SetError(err.Error())
		}
	}()

	if _, createErr := createSnapshot(ctx, m.cfg); createErr != nil {
		m.status.SetError(createErr.Error())
		return createErr
	}

	var pruneErrMsg string
	if pruneErr := m.pruneOldSnapshots(); pruneErr != nil {
		slog.Warn("snapshot retention pruning failed", "error", pruneErr)
		pruneErrMsg = pruneErr.Error()
	}
	m.status.SetSuccess(time.Now().UTC(), pruneErrMsg)
	return nil
}

// pruneOldSnapshots deletes the oldest snapshots beyond cfg.RetentionCount.
// A RetentionCount <= 0 means unlimited (no pruning).
func (m *Manager) pruneOldSnapshots() error {
	if m.cfg.RetentionCount <= 0 {
		return nil
	}
	entries, err := m.presentSnapshots()
	if err != nil {
		return err
	}
	if len(entries) <= m.cfg.RetentionCount {
		return nil
	}
	for _, entry := range entries[m.cfg.RetentionCount:] {
		if err := m.Delete(entry.ID); err != nil {
			return err
		}
		slog.Info("snapshot pruned", "id", entry.ID, "retention_count", m.cfg.RetentionCount)
	}
	return nil
}

// Status returns the current status (thread-safe).
func (m *Manager) Status() StatusSnapshot {
	return m.status.Snapshot()
}

// presentSnapshots filters a fresh list for scheduling and retention. A
// broken pair must neither defer the startup backup nor displace a good one.
// Keep it on disk for manual inspection instead of silently deleting it.
func (m *Manager) presentSnapshots() ([]SnapshotEntry, error) {
	entries, err := m.List()
	if err != nil {
		return nil, err
	}
	return slices.DeleteFunc(entries, func(e SnapshotEntry) bool {
		return e.ArchiveIssue != ""
	}), nil
}

// List returns snapshot records sorted newest first, including incomplete
// pairs. Only errors affecting the directory itself prevent a full listing.
func (m *Manager) List() ([]SnapshotEntry, error) {
	dirEntries, err := os.ReadDir(m.cfg.BackupsDir)
	if err != nil {
		if os.IsNotExist(err) {
			return []SnapshotEntry{}, nil
		}
		return nil, sharederrors.NewLocalizedError(
			"snapshot_list_failed",
			errFailedToListSnapshots,
			"failed to list snapshots",
			err,
		)
	}

	entries := make([]SnapshotEntry, 0, len(dirEntries))
	seen := make(map[string]bool)
	running := m.Status().IsRunning
	for _, de := range dirEntries {
		ext := filepath.Ext(de.Name())
		// A new ZIP exists before the sidecar is written. Don't flag
		// a normal creation in progress as an orphan.
		if de.IsDir() || (ext != ".json" && (ext != ".zip" || running)) {
			continue
		}
		id := strings.TrimSuffix(de.Name(), ext)
		if seen[id] || validateSnapshotID(id) != nil {
			continue
		}
		seen[id] = true
		entries = append(entries, m.inspectEntry(id))
	}

	sort.Slice(entries, func(i, j int) bool {
		return entries[i].CreatedAt.After(entries[j].CreatedAt)
	})

	return entries, nil
}

// inspectEntry takes a validated filename stem, never an ID read from
// untrusted metadata. This is a cheap presence check, not a restore drill:
// even a readable, size-matched file may still contain corrupt data.
func (m *Manager) inspectEntry(id string) SnapshotEntry {
	invalid := SnapshotEntry{ID: id, ArchiveIssue: "metadata"}
	sidecar := filepath.Join(m.cfg.BackupsDir, id+".json")
	info, err := os.Lstat(sidecar)
	if err != nil || !info.Mode().IsRegular() {
		return invalid
	}
	data, err := os.ReadFile(sidecar)
	var entry SnapshotEntry
	if err != nil || json.Unmarshal(data, &entry) != nil || entry.ID != id ||
		entry.CreatedAt.IsZero() || entry.SizeBytes <= 0 {
		return invalid
	}
	entry.ArchiveIssue = archiveIssue(filepath.Join(m.cfg.BackupsDir, id+".zip"), entry.SizeBytes)
	return entry
}

func archiveIssue(path string, expected int64) string {
	info, err := os.Lstat(path)
	if os.IsNotExist(err) {
		return "missing"
	}
	if err != nil || !info.Mode().IsRegular() {
		return "unavailable"
	}
	f, err := os.Open(path)
	if err != nil {
		return "unavailable"
	}
	defer func() { _ = f.Close() }()
	opened, err := f.Stat()
	if err != nil || !os.SameFile(info, opened) {
		return "unavailable"
	}
	if opened.Size() != expected {
		return "size_mismatch"
	}
	return ""
}

// Delete removes the ZIP + sidecar JSON for a given snapshot ID.
func (m *Manager) Delete(id string) error {
	if err := validateSnapshotID(id); err != nil {
		return err
	}

	zipPath := filepath.Join(m.cfg.BackupsDir, id+".zip")
	jsonPath := filepath.Join(m.cfg.BackupsDir, id+".json")

	zipErr := os.Remove(zipPath)
	jsonErr := os.Remove(jsonPath)

	if os.IsNotExist(zipErr) && os.IsNotExist(jsonErr) {
		return sharederrors.NewLocalizedError(
			"snapshot_not_found",
			"Snapshot not found",
			"snapshot %s not found",
			nil,
			id,
		)
	}
	if zipErr != nil && !os.IsNotExist(zipErr) {
		return sharederrors.NewLocalizedError(
			"snapshot_delete_failed",
			"Failed to delete snapshot",
			"failed to delete snapshot %s",
			zipErr,
			id,
		)
	}
	if jsonErr != nil && !os.IsNotExist(jsonErr) {
		return sharederrors.NewLocalizedError(
			"snapshot_delete_failed",
			"Failed to delete snapshot",
			"failed to delete snapshot %s",
			jsonErr,
			id,
		)
	}
	return nil
}

// BackupsDir returns the configured folder (for the download handler).
func (m *Manager) BackupsDir() string {
	return m.cfg.BackupsDir
}

// SnapshotZipPath validates id and returns the absolute path to its ZIP
// file, for the HTTP download handler to open and stream. This is the
// security boundary against path traversal (via validateSnapshotID).
func (m *Manager) SnapshotZipPath(id string) (string, error) {
	if err := validateSnapshotID(id); err != nil {
		return "", err
	}
	path := filepath.Join(m.cfg.BackupsDir, id+".zip")
	// Check again for stale tabs and direct requests, including by-ID restore.
	if _, err := os.Lstat(path); os.IsNotExist(err) {
		return "", sharederrors.NewLocalizedError(
			"snapshot_not_found",
			"Snapshot not found",
			"snapshot %s not found",
			nil,
			id,
		)
	}
	if entry := m.inspectEntry(id); entry.ArchiveIssue != "" {
		return "", sharederrors.NewLocalizedError(
			"snapshot_unavailable",
			"Snapshot file or metadata unavailable",
			"snapshot %s unavailable: %s",
			nil,
			id, entry.ArchiveIssue,
		)
	}
	return path, nil
}

func validateSnapshotID(id string) error {
	if !strings.HasPrefix(id, "snapshot-") || strings.ContainsAny(id, "/\\") || strings.Contains(id, "..") {
		return sharederrors.NewLocalizedError(
			"snapshot_invalid_id",
			"Invalid snapshot id",
			"invalid snapshot id %s",
			nil,
			id,
		)
	}
	return nil
}
