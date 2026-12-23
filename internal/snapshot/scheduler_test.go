package snapshot

import (
	"testing"
	"time"
)

func waitForSnapshotSuccess(t *testing.T, m *Manager, timeout time.Duration) time.Time {
	t.Helper()
	return waitForSnapshotAfter(t, m, time.Time{}, timeout)
}

func waitForSnapshotAfter(t *testing.T, m *Manager, after time.Time, timeout time.Duration) time.Time {
	t.Helper()
	deadline := time.After(timeout)
	tick := time.NewTicker(50 * time.Millisecond)
	defer tick.Stop()
	for {
		select {
		case <-tick.C:
			last := m.Status().LastSnapshotAt
			if last != nil && last.After(after) {
				return *last
			}
		case <-deadline:
			t.Fatal("timeout waiting for snapshot")
		}
	}
}

func TestScheduler_TriggerNow(t *testing.T) {
	cfg := newTestConfig(t)
	cfg.Interval = 10 * time.Minute
	m := NewManager(cfg)

	scheduler := NewScheduler(m)
	defer scheduler.Stop()

	initial := waitForSnapshotSuccess(t, m, 2*time.Second)

	scheduler.TriggerNow()

	deadline := time.After(2 * time.Second)
	tick := time.NewTicker(50 * time.Millisecond)
	defer tick.Stop()
	for {
		select {
		case <-tick.C:
			if last := m.Status().LastSnapshotAt; last != nil && !last.IsZero() && !last.Equal(initial) {
				return
			}
		case <-deadline:
			t.Fatal("timeout waiting for TriggerNow")
		}
	}
}

func TestScheduler_Stop(t *testing.T) {
	cfg := newTestConfig(t)
	cfg.Interval = 10 * time.Minute
	m := NewManager(cfg)

	scheduler := NewScheduler(m)

	// Stop should block until goroutine finishes, and be safe to call twice.
	scheduler.Stop()
	scheduler.Stop()
}

func TestScheduler_NegativeInterval_ManualOnly(t *testing.T) {
	cfg := newTestConfig(t)
	cfg.Interval = -5 * time.Minute
	m := NewManager(cfg)

	scheduler := NewScheduler(m)
	defer scheduler.Stop()

	if m.cfg.Interval != 0 {
		t.Errorf("expected cfg.Interval to be clamped to 0, got %v", m.cfg.Interval)
	}
	if scheduler.ticker != nil {
		t.Error("expected no ticker in manual-only mode")
	}
}

func TestScheduler_SubMinuteInterval_ClampedToMinimum(t *testing.T) {
	cfg := newTestConfig(t)
	cfg.Interval = 10 * time.Second
	m := NewManager(cfg)

	scheduler := NewScheduler(m)
	defer scheduler.Stop()

	if m.cfg.Interval != minSnapshotInterval {
		t.Errorf("expected cfg.Interval to be clamped to %v, got %v", minSnapshotInterval, m.cfg.Interval)
	}
	if scheduler.ticker == nil {
		t.Error("expected ticker to be running at minimum interval")
	}
}

func TestScheduler_RunsOnStart(t *testing.T) {
	cfg := newTestConfig(t)
	cfg.Interval = 600 * time.Minute
	m := NewManager(cfg)

	scheduler := NewScheduler(m)
	defer scheduler.Stop()

	waitForSnapshotSuccess(t, m, 2*time.Second)
}

func TestScheduler_ManualOnlyStillRunsOnStart(t *testing.T) {
	cfg := newTestConfig(t) // Interval defaults to 0 (manual-only)
	m := NewManager(cfg)

	scheduler := NewScheduler(m)
	defer scheduler.Stop()

	if scheduler.ticker != nil {
		t.Error("expected no ticker in manual-only mode")
	}
	waitForSnapshotSuccess(t, m, 2*time.Second)
}

// Regression for #1920: a restart must not take a snapshot when the newest one
// is younger than the interval, or count-based retention prunes older
// snapshots on every restart.
func TestScheduler_NewestWithinInterval_SkipsStartupRun(t *testing.T) {
	cfg := newTestConfig(t)
	cfg.Interval = 72 * time.Hour
	if err := NewManager(cfg).RunOnce(t.Context()); err != nil {
		t.Fatalf("seed snapshot: %v", err)
	}

	m := NewManager(cfg)
	scheduler := NewScheduler(m)
	time.Sleep(300 * time.Millisecond)
	scheduler.Stop()

	entries, err := m.List()
	if err != nil {
		t.Fatalf("List: %v", err)
	}
	if len(entries) != 1 {
		t.Fatalf("expected the seeded snapshot only, got %d snapshots", len(entries))
	}
	if last := m.Status().LastSnapshotAt; last == nil || !last.Equal(entries[0].CreatedAt) {
		t.Fatalf("status should report the persisted snapshot after restart, got %v", last)
	}
}

func TestFirstRunDelay_NewestSnapshotAge_ReturnsRemainingInterval(t *testing.T) {
	now := time.Date(2026, 12, 6, 12, 0, 0, 0, time.UTC)
	interval := 72 * time.Hour

	tests := []struct {
		name   string
		newest []SnapshotEntry
		want   time.Duration
	}{
		{name: "no snapshot yet runs now", newest: nil, want: 0},
		{name: "newest older than interval runs now", newest: []SnapshotEntry{{CreatedAt: now.Add(-73 * time.Hour)}}, want: 0},
		{name: "newest exactly one interval old runs now", newest: []SnapshotEntry{{CreatedAt: now.Add(-interval)}}, want: 0},
		{name: "recent snapshot waits for the rest of the interval", newest: []SnapshotEntry{{CreatedAt: now.Add(-24 * time.Hour)}}, want: 48 * time.Hour},
		{name: "uses the first entry as the newest", newest: []SnapshotEntry{{CreatedAt: now.Add(-24 * time.Hour)}, {CreatedAt: now.Add(-100 * time.Hour)}}, want: 48 * time.Hour},
		{name: "snapshot from the future waits one interval", newest: []SnapshotEntry{{CreatedAt: now.Add(time.Hour)}}, want: interval},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := firstRunDelay(tt.newest, interval, now); got != tt.want {
				t.Errorf("firstRunDelay() = %v, want %v", got, tt.want)
			}
		})
	}
}

// The deferred first run fires once the newest snapshot is one interval old.
func TestScheduler_NewestWithinInterval_RunsWhenIntervalElapses(t *testing.T) {
	cfg := newTestConfig(t)
	cfg.Interval = minSnapshotInterval
	seeded := time.Now().UTC().Add(-minSnapshotInterval + 2*time.Second)
	writePairFixture(t, cfg.BackupsDir, SnapshotEntry{
		ID: "snapshot-seeded", SizeBytes: 1, CreatedAt: seeded,
	})
	m := NewManager(cfg)

	scheduler := NewScheduler(m)
	defer scheduler.Stop()

	if scheduler.firstRun == nil {
		t.Fatal("expected the startup run to be deferred")
	}
	// Generous: creating a snapshot alone can take over 10s on the Windows CI
	// runner; the test only needs the deferred run to happen at all.
	waitForSnapshotAfter(t, m, seeded, 30*time.Second)
}

// Recovering the last timestamp should not manufacture success or replace a
// real completion time observed by a manager already in use.
func TestSeedLastSnapshotAt_PreservesRunningAndErrorState(t *testing.T) {
	last := time.Date(2026, 12, 6, 12, 0, 0, 0, time.UTC)
	s := &Status{IsRunning: true, LastError: "creation failed", LastPruneError: "prune failed"}
	s.seedLastSnapshotAt(last)
	s.seedLastSnapshotAt(last.Add(-time.Hour))
	status := s.Snapshot()
	if status.LastSnapshotAt == nil || !status.LastSnapshotAt.Equal(last) ||
		!status.IsRunning || status.LastError != "creation failed" || status.LastPruneError != "prune failed" {
		t.Fatalf("seeding changed live status: %+v", status)
	}
}

func TestScheduler_OverdueSnapshotRunsOnStart(t *testing.T) {
	cfg := newTestConfig(t)
	cfg.Interval = 24 * time.Hour
	seeded := time.Now().UTC().Add(-48 * time.Hour)
	writePairFixture(t, cfg.BackupsDir, SnapshotEntry{ID: "snapshot-seeded", SizeBytes: 1, CreatedAt: seeded})
	m := NewManager(cfg)
	s := NewScheduler(m)
	defer s.Stop()
	if s.firstRun != nil {
		t.Fatal("overdue snapshot should not defer the first run")
	}
	waitForSnapshotAfter(t, m, seeded, 30*time.Second)
}

func TestScheduler_RecentSnapshotAllowsManualBackup(t *testing.T) {
	cfg := newTestConfig(t)
	cfg.Interval = 72 * time.Hour
	seeded := time.Now().UTC().Add(-time.Hour)
	writePairFixture(t, cfg.BackupsDir, SnapshotEntry{ID: "snapshot-seeded", SizeBytes: 1, CreatedAt: seeded})
	m := NewManager(cfg)
	s := NewScheduler(m)
	defer s.Stop()
	if s.firstRun == nil {
		t.Fatal("recent snapshot should defer the first automatic run")
	}
	// This is the manager method called by the Settings > Full Backup button.
	if err := m.TriggerSnapshot(); err != nil {
		t.Fatalf("manual backup on restart: %v", err)
	}
	waitForSnapshotAfter(t, m, seeded, 30*time.Second)
}

// Hold the consumer until after the status read to cover the gap between
// accepting a POST and actually starting the snapshot without a timing race.
func TestScheduler_QueuedBackupKeepsStatusRunning(t *testing.T) {
	m := NewManager(newTestConfig(t))
	previous := time.Now().UTC().Add(-time.Hour)
	m.status.SetSuccess(previous, "")
	s := &Scheduler{manager: m, manual: make(chan struct{}, 1), done: make(chan struct{})}
	if !s.TriggerNow() || s.TriggerNow() {
		t.Fatal("expected one accepted request and one rejected duplicate")
	}
	status := m.Status()
	if !status.IsRunning || status.LastSnapshotAt == nil || !status.LastSnapshotAt.Equal(previous) {
		t.Fatalf("queued backup exposed the previous result as final: %+v", status)
	}
	s.wg.Add(1)
	go s.run()
	defer s.Stop()
	waitForSnapshotAfter(t, m, previous, 30*time.Second)
	s.Stop()
	if m.Status().IsRunning || s.TriggerNow() {
		t.Fatal("a stopped scheduler should be idle and reject new requests")
	}
}

func TestScheduler_StopClearsQueuedSnapshot(t *testing.T) {
	m := NewManager(newTestConfig(t))
	s := &Scheduler{manager: m, manual: make(chan struct{}, 1), done: make(chan struct{})}
	if !s.TriggerNow() {
		t.Fatal("trigger not accepted")
	}
	s.Stop()
	s.Stop()
	if m.Status().IsRunning || s.TriggerNow() {
		t.Fatal("a stopped scheduler should be idle and reject new requests")
	}
}
