package restore

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"fmt"
	"time"
)

const statusReceiptTTL = 30 * time.Minute

type statusReceipt struct {
	digest    [sha256.Size]byte
	expiresAt time.Time
}

func newStatusReceipt() (string, *statusReceipt, error) {
	var secret [32]byte
	if _, err := rand.Read(secret[:]); err != nil {
		return "", nil, fmt.Errorf("generate restore status receipt: %w", err)
	}
	token := base64.RawURLEncoding.EncodeToString(secret[:])
	return token, &statusReceipt{
		digest:    sha256.Sum256([]byte(token)),
		expiresAt: time.Now().Add(statusReceiptTTL),
	}, nil
}

// ReceiptStatus returns sanitized progress for the one restore that issued token.
func (m *Manager) ReceiptStatus(token string) (JobStatus, bool) {
	status, authorized := m.job.receiptStatus(token, time.Now())
	if !authorized || !status.Done || status.Error != "" || !status.RequiresLogin || m.cfg.ReadResyncProgress == nil {
		return status, authorized
	}
	progress := m.cfg.ReadResyncProgress()
	// Fetching index progress does not hold the restore job lock. Recheck
	// the receipt before returning the result in case another restore started.
	if _, stillAuthorized := m.job.receiptStatus(token, time.Now()); !stillAuthorized {
		return JobStatus{}, false
	}
	if progress.Running {
		status.Done = false
		status.Running = true
		status.Phase = progress.Phase
	} else {
		status.IndexingIncomplete = progress.Failed
	}
	return status, true
}

func (j *Job) receiptStatus(token string, now time.Time) (JobStatus, bool) {
	if len(token) != base64.RawURLEncoding.EncodedLen(32) {
		return JobStatus{}, false
	}
	digest := sha256.Sum256([]byte(token))
	j.mu.RLock()
	defer j.mu.RUnlock()
	if j.receipt == nil || !now.Before(j.receipt.expiresAt) || subtle.ConstantTimeCompare(digest[:], j.receipt.digest[:]) != 1 {
		return JobStatus{}, false
	}
	status := j.statusLocked()
	if status.Error != "" {
		switch {
		case status.NeedsIntervention:
			status.Error = "The restore needs administrator attention."
		case status.Phase == string(PhaseValidating):
			status.Error = "The backup could not be validated."
		default:
			status.Error = "The restore could not be completed."
		}
	}
	if status.VersionWarning != "" && status.VersionWarning != legacyWarning {
		status.VersionWarning = "The backup was created by a different version."
	}
	return status, true
}
