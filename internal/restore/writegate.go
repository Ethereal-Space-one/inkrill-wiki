package restore

import (
	"sync"
	"sync/atomic"
	"time"
)

// WriteGate blocks mutating HTTP requests while a restore is swapping live
// data out from under the running server. It has no HTTP dependency itself —
// internal/http/middleware/maintenance wraps it as gin middleware.
type WriteGate struct {
	mu             sync.Mutex
	engaged        bool
	restoreStarted chan struct{}
	// atomic.Int64 rather than a raw int64: it is guaranteed 64-bit aligned,
	// so this doesn't panic on 32-bit platforms (linux/386).
	inflight atomic.Int64
}

func NewWriteGate() *WriteGate {
	return &WriteGate{}
}

// Engage blocks new mutating requests (via TryEnter) starting now.
func (g *WriteGate) Engage() {
	g.mu.Lock()
	if !g.engaged && g.restoreStarted != nil {
		close(g.restoreStarted)
	}
	g.engaged = true
	g.mu.Unlock()
}

// Disengage allows mutating requests again.
func (g *WriteGate) Disengage() {
	g.mu.Lock()
	if g.engaged {
		g.restoreStarted = nil
	}
	g.engaged = false
	g.mu.Unlock()
}

// RestoreStarted closes when this gate is engaged. An old subscription stays
// closed after Disengage, even if a fast restore finished between two polls.
// A server without online restore has no gate and no signal.
func (g *WriteGate) RestoreStarted() <-chan struct{} {
	if g == nil {
		return nil
	}
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.restoreStarted == nil {
		g.restoreStarted = make(chan struct{})
		if g.engaged {
			close(g.restoreStarted)
		}
	}
	return g.restoreStarted
}

// Engaged reports whether the gate currently blocks new mutating requests.
func (g *WriteGate) Engaged() bool {
	g.mu.Lock()
	defer g.mu.Unlock()
	return g.engaged
}

// TryEnter admits one in-flight mutating request, returning ok=false if the
// gate is engaged. On success, the caller must call leave exactly once when
// the request finishes.
func (g *WriteGate) TryEnter() (leave func(), ok bool) {
	g.mu.Lock()
	if g.engaged {
		g.mu.Unlock()
		return nil, false
	}
	g.inflight.Add(1)
	g.mu.Unlock()
	return func() { g.inflight.Add(-1) }, true
}

// WaitForDrain blocks until every request admitted by TryEnter before Engage
// was called has finished, or timeout elapses (returns false in that case,
// so the restore can abort before swapping any files). Intended to be
// called right after Engage(), so no new requests can be admitted while this
// waits for requests that started just before Engage() to finish.
func (g *WriteGate) WaitForDrain(timeout time.Duration) bool {
	deadline := time.Now().Add(timeout)
	for {
		if g.inflight.Load() == 0 {
			return true
		}
		if time.Now().After(deadline) {
			return false
		}
		time.Sleep(20 * time.Millisecond)
	}
}
