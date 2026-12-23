package search

import (
	"fmt"
	"sync"
	"time"
)

// PartialIndexError carries only counts so the resync response can report
// exactly which run failed without exposing paths, content or storage errors.
type PartialIndexError struct {
	Indexed int
	Failed  int
}

func (e *PartialIndexError) Error() string {
	return fmt.Sprintf("search index incomplete: %d indexed, %d failed", e.Indexed, e.Failed)
}

type IndexingStatus struct {
	mu         sync.RWMutex
	Aborted    bool      `json:"aborted,omitempty"` // Rebuild stopped before visiting every page.
	Active     bool      `json:"active"`            // Indicates if indexing is currently active
	Indexed    int       `json:"indexed"`           // Number of pages indexed
	Failed     int       `json:"failed"`            // Number of pages that failed to index
	FinishedAt time.Time `json:"finished_at"`       // Timestamp when indexing finished
}

func NewIndexingStatus() *IndexingStatus {
	return &IndexingStatus{
		Active:  false,
		Indexed: 0,
		Failed:  0,
	}
}

func (s *IndexingStatus) Start() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.Active = true
	s.Aborted = false
	s.Indexed = 0
	s.Failed = 0
	s.FinishedAt = time.Time{} // Reset finished time
}

func (s *IndexingStatus) Finish() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.Active = false
	s.FinishedAt = time.Now()
}

// AbortIfActive marks an interrupted run as failed without inventing a
// failed page. Defer it inside the rebuild lock to cover cancellation,
// database errors and panics, leaving completed runs untouched.
func (s *IndexingStatus) AbortIfActive() {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.Active {
		s.Active = false
		s.Aborted = true
		s.FinishedAt = time.Now()
	}
}

func (s *IndexingStatus) Success() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.Indexed++
}

func (s *IndexingStatus) Fail() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.Failed++
}

// IsActive returns true if indexing is currently active.
func (s *IndexingStatus) IsActive() bool {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.Active
}

// IsFailed returns true if the last indexing run ended with failures.
func (s *IndexingStatus) IsFailed() bool {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return !s.Active && (s.Aborted || s.Failed > 0) && !s.FinishedAt.IsZero()
}

// IsReady returns true if indexing completed successfully.
func (s *IndexingStatus) IsReady() bool {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return !s.Active && !s.Aborted && s.Failed == 0 && !s.FinishedAt.IsZero()
}

func (s *IndexingStatus) Snapshot() *IndexingStatus {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return &IndexingStatus{
		Aborted:    s.Aborted,
		Active:     s.Active,
		Indexed:    s.Indexed,
		Failed:     s.Failed,
		FinishedAt: s.FinishedAt,
	}
}
