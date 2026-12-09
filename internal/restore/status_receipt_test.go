package restore

import (
	"strings"
	"testing"
	"time"
)

func TestStatusReceiptExpiresAndIsLimitedToOneJob(t *testing.T) {
	job := NewJob()
	token, receipt, err := newStatusReceipt()
	if err != nil {
		t.Fatal(err)
	}
	if err := job.start(receipt, false); err != nil {
		t.Fatal(err)
	}
	job.SetPhase(PhaseInvalidatingSessions)
	job.SetVersionWarning("input from /private/backup/metadata")
	job.requireLogin()
	job.FinishNeedsIntervention(errTest("rollback failed for /private/backup/users.db"))
	status, ok := job.receiptStatus(token, receipt.expiresAt.Add(-time.Second))
	if !ok || !status.Done || status.Running || !status.RequiresLogin || !status.NeedsIntervention {
		t.Fatalf("unexpected scoped progress: %+v, authorized=%t", status, ok)
	}
	if status.Error == "" || status.VersionWarning == "" || strings.Contains(status.Error+status.VersionWarning, "/private/") {
		t.Fatalf("scoped progress lost error or exposed storage details: %+v", status)
	}
	if !strings.Contains(job.Status().Error, "/private/") {
		t.Fatal("administrator status should retain the full diagnostic")
	}
	if _, ok := job.receiptStatus(token, receipt.expiresAt); ok {
		t.Fatal("receipt still works at expiry")
	}
	if !job.Start() {
		t.Fatal("could not start the next job")
	}
	if _, ok := job.receiptStatus(token, time.Now()); ok {
		t.Fatal("receipt was accepted for the next job")
	}
	if job.Status().RequiresLogin {
		t.Fatal("next job inherited the previous session-rotation marker")
	}
}

func TestStatusReceiptFollowsResyncAfterSuccessfulSwap(t *testing.T) {
	progress := ResyncProgress{Running: true, Phase: "tree"}
	m := NewManager(Config{ReadResyncProgress: func() ResyncProgress {
		return progress
	}})
	token, receipt, err := newStatusReceipt()
	if err != nil {
		t.Fatal(err)
	}
	if err := m.job.start(receipt, false); err != nil {
		t.Fatal(err)
	}
	m.job.requireLogin()
	m.job.Finish(nil)
	status, ok := m.ReceiptStatus(token)
	if !ok || !status.Running || status.Done || status.Phase != "tree" || !status.RequiresLogin {
		t.Fatalf("receipt stopped before indexing: %+v", status)
	}
	if legacy := m.Status(); legacy.Running || !legacy.Done || legacy.IndexingIncomplete {
		t.Fatalf("receipt projection changed the legacy status: %+v", legacy)
	}
	progress = ResyncProgress{Failed: true}
	status, ok = m.ReceiptStatus(token)
	if !ok || !status.Done || status.Running || !status.IndexingIncomplete || status.Error != "" {
		t.Fatalf("receipt confused a rebuild failure with a swap failure: %+v", status)
	}
}
