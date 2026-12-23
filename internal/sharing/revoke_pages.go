package sharing

import (
	"context"
	"database/sql"
	"fmt"
	"os"

	"github.com/perber/wiki/internal/core/shared/sqliteutil"
)

// RevokePages removes every grant bound directly to a page in a restored
// subtree, including expired links. Grants on other pages are left intact.
// The caller holds the tree's content lock until the pages are visible again.
func (s *ShareLinkService) RevokePages(ctx context.Context, pageIDs []string) error {
	if len(pageIDs) == 0 {
		return nil
	}
	return s.store.withDB(func(db *sql.DB) error {
		return revokePages(ctx, db, pageIDs)
	})
}

// RevokeStoredPages also invalidates old links when sharing is disabled.
// Do not use NewShareLinkStore here: it creates missing databases and can
// quarantine damaged files. Stop the restore instead if revocation fails.
func RevokeStoredPages(ctx context.Context, storageDir string, pageIDs []string) error {
	if len(pageIDs) == 0 {
		return nil
	}
	path := shareLinkDBPath(storageDir)
	info, err := os.Lstat(path)
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil {
		return err
	}
	if !info.Mode().IsRegular() || info.Size() == 0 {
		return fmt.Errorf("share links database is not a non-empty regular file")
	}
	dsn, err := sqliteutil.ExistingDatabaseDSN(path)
	if err != nil {
		return err
	}
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return err
	}
	defer func() { _ = db.Close() }()
	return revokePages(ctx, db, pageIDs)
}

func revokePages(ctx context.Context, db *sql.DB, pageIDs []string) error {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("start share link revocation: %w", err)
	}
	defer func() { _ = tx.Rollback() }()
	// A prepared single-ID delete supports subtrees exceeding SQLite's
	// parameter limit while retaining all-or-nothing behavior.
	stmt, err := tx.PrepareContext(ctx, "DELETE FROM share_links WHERE page_id = ?")
	if err != nil {
		return fmt.Errorf("prepare share link revocation: %w", err)
	}
	defer func() { _ = stmt.Close() }()
	for _, id := range pageIDs {
		if _, err := stmt.ExecContext(ctx, id); err != nil {
			return fmt.Errorf("revoke share links for page %s: %w", id, err)
		}
	}
	return tx.Commit()
}
