package wiki

import (
	"errors"
	"path/filepath"
	"testing"

	"github.com/perber/wiki/internal/core/tree"
	"github.com/perber/wiki/internal/test_utils"
	"github.com/perber/wiki/internal/wiki/pages"
)

func TestRecursiveDeleteRejectsStaleParentConfirmation(t *testing.T) {
	w := createWikiTestInstance(t)
	defer test_utils.WrapCloseWithErrorCheck(w.Close, t)
	par := createPageForTest(t, w, "alice", nil, "Policies", "policies", pageNodeKind())
	ch := createPageForTest(t, w, "alice", &par.ID, "Travel", "travel", pageNodeKind())
	parent, err := w.tree.GetPage(par.ID)
	if err != nil {
		t.Fatal(err)
	}
	uc := pages.NewDeletePageUseCase(w.tree, w.revision, w.asset, w.favorites, w.newPageOrchestrator(), w.log, nil)
	in := pages.DeletePageInput{UserID: "alice", ID: par.ID, Version: parent.Version(), Recursive: true}
	before, err := uc.Preview(par.ID)
	if err != nil {
		t.Fatal(err)
	}
	body := "bob's new content"
	updatePageForTest(t, w, "bob", ch.ID, ch.Title, ch.Slug, &body, pageNodeKind())
	if err := uc.Execute(t.Context(), in); !errors.Is(err, tree.ErrVersionRequired) {
		t.Fatalf("parent token alone must be rejected, got %v", err)
	}

	in.SubtreeToken = before.Token
	if err := uc.Execute(t.Context(), in); !errors.Is(err, tree.ErrVersionConflict) {
		t.Fatalf("stale preview: %v", err)
	}
	test_utils.WriteFile(t, filepath.Join(w.storageDir, "assets", ch.ID), "proof.txt", "one")
	fresh, err := uc.Preview(par.ID)
	if err != nil || fresh.Pages != 2 || fresh.Assets != 1 {
		t.Fatalf("preview %#v, %v", fresh, err)
	}
	in.SubtreeToken = fresh.Token
	test_utils.WriteFile(t, filepath.Join(w.storageDir, "assets", ch.ID), "proof.txt", "two")
	if err := uc.Execute(t.Context(), in); !errors.Is(err, tree.ErrVersionConflict) {
		t.Fatalf("stale asset: %v", err)
	}
	current, err := w.tree.GetPage(ch.ID)
	if err != nil || current.Content != body {
		t.Fatalf("child lost: %#v %v", current, err)
	}
	fresh, err = uc.Preview(par.ID)
	if err != nil {
		t.Fatal(err)
	}
	in.SubtreeToken = fresh.Token
	if err := uc.Execute(t.Context(), in); err != nil {
		t.Fatal(err)
	}
}
