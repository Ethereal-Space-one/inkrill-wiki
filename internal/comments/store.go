// Package comments stores private document discussions outside the Markdown
// tree. A page ID stays the same across renames and moves, but not copies.
package comments

import (
	"database/sql"
	"errors"
	"path/filepath"
	"sync"

	"github.com/perber/wiki/internal/core/shared/sqliteutil"
	_ "modernc.org/sqlite"
)

const Filename = "comments.db"

type Store struct {
	mu sync.Mutex
	db *sql.DB
}

func NewStore(dir string) (*Store, error) {
	path := filepath.Join(dir, Filename)
	s := &Store{}
	err := sqliteutil.OpenWithPolicy(path, sqliteutil.QuarantineOnCorruption, func() error {
		db, err := sql.Open("sqlite", path+"?_pragma=busy_timeout(5000)&_pragma=journal_mode(WAL)&_pragma=foreign_keys(1)")
		if err != nil {
			return err
		}
		if _, err = db.Exec(schema); err != nil {
			_ = db.Close()
			return err
		}
		s.db = db
		return nil
	})
	if err != nil {
		return nil, err
	}
	return s, nil
}

func (s *Store) withDB(fn func(*sql.DB) error) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.db == nil {
		return errors.New("comment store is unavailable during restore")
	}
	return fn(s.db)
}

func (s *Store) PauseForSwap() error { return s.Close() }

func (s *Store) Close() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.db == nil {
		return nil
	}
	err := s.db.Close()
	s.db = nil
	return err
}

// The routes retain the Store pointer while a site restore swaps its database.
func (s *Store) Replace(dir string) error {
	next, err := NewStore(dir)
	if err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	previous := s.db
	s.db = next.db
	if previous != nil {
		return previous.Close()
	}
	return nil
}
