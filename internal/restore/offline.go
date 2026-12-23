package restore

import (
	"errors"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"

	"github.com/perber/wiki/internal/core/auth"
	coreshared "github.com/perber/wiki/internal/core/shared"
)

const legacyWarning = "Legacy snapshot: missing history, trash and other unrecorded items are left unchanged. A new instance cannot recover prior revisions from this archive."

// RestoreOffline validates and swaps a snapshot ZIP directly into dataDir,
// without any of the live-instance machinery (no write gate, no AuthService
// reopen, no resync trigger). Intended to run before the server starts —
// the next NewWiki() cold boot picks up the restored users.db/tree/etc for
// free. Used by `leafwiki restore-snapshot`.
//
// zipPath is a local filesystem path the operator running this CLI command
// chose directly — running it already requires the same filesystem access
// the caps would be defending, so extraction runs unrestricted rather than
// under DefaultZipExtractionLimits, matching the by-id online-restore path.
func RestoreOffline(dataDir, zipPath string) error {
	stagingDir, meta, err := extractAndValidateWithLimits(zipPath, dataDir, coreshared.UnrestrictedExtractionLimits)
	if err != nil {
		return fmt.Errorf("snapshot validation failed: %w", err)
	}
	defer func() { _ = os.RemoveAll(stagingDir) }()
	if meta.Format == 0 {
		slog.Warn(legacyWarning)
		if err := stageLegacyHistory(dataDir, stagingDir); err != nil {
			return fmt.Errorf("prepare legacy history: %w", err)
		}
	}

	// No live connection exists in this offline path (the server hasn't
	// started yet), so any leftover -wal/-shm here is from a prior unclean
	// shutdown, not in-flight state — see removeStaleWALSidecars for why
	// this still needs cleaning up before the swap. Only a database this
	// snapshot actually staged gets its live sidecars cleaned. A database
	// SwapAll will leave untouched (see newSwapper's doc comment) may have a
	// live WAL holding real committed-but-uncheckpointed data, which
	// deleting the sidecar would discard for good.
	for _, name := range walSidecarDBNames {
		if _, err := os.Stat(filepath.Join(stagingDir, name)); err != nil {
			continue
		}
		if err := removeStaleWALSidecars(filepath.Join(dataDir, name)); err != nil {
			return fmt.Errorf("failed to clean up stale %s WAL files before swap: %w", name, err)
		}
	}

	if err := invalidateStoredSessions(dataDir); err != nil {
		return err
	}

	sw := newSwapper(dataDir, stagingDir)
	if err := sw.SwapAll(); err != nil {
		if rbErr := sw.RollbackAll(); rbErr != nil {
			return fmt.Errorf("%w (rollback also failed: %v; data directory may need manual repair)", err, rbErr)
		}
		return fmt.Errorf("failed to swap restored files (files rolled back, sessions invalidated): %w", err)
	}

	sw.CommitAll()
	return nil
}

// Used without a running AuthService, including a live restore performed
// while authentication is disabled. Old sessions must stay revoked when
// the operator later turns authentication back on.
func invalidateStoredSessions(dataDir string) error {
	sessions, err := auth.NewSessionStore(dataDir)
	if err != nil {
		return fmt.Errorf("failed to open session store before swap: %w", err)
	}
	if err := errors.Join(sessions.InvalidateAllSessions(), sessions.Close()); err != nil {
		return fmt.Errorf("failed to invalidate sessions before swap: %w", err)
	}
	return nil
}
