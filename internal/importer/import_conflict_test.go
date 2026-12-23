package importer_test

import (
	"archive/zip"
	"bytes"
	"errors"
	"log/slog"
	"strings"
	"testing"
	"time"

	"github.com/perber/wiki/internal/core/tree"
	"github.com/perber/wiki/internal/importer"
	"github.com/perber/wiki/internal/test_utils"
)

func importConflictFixture(t *testing.T, files ...string) *bytes.Buffer {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for _, source := range files {
		f, err := zw.Create(source)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := f.Write([]byte("# " + source + "\n\nBody for " + source)); err != nil {
			t.Fatal(err)
		}
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	return &buf
}

func TestImportConflictingTargets(t *testing.T) {
	for _, pair := range [][2]string{
		{"My Page.md", "my-page.md"},
		{"Folder.md", "Folder/index.md"},
		{"My Folder/Note.md", "my-folder/note.md"},
	} {
		t.Run(pair[0], func(t *testing.T) {
			w := newTestWiki(t)
			defer test_utils.WrapCloseWithErrorCheck(w.Close, t)
			svc := newTestImporterService(t, w)
			probe := newImporterProbe(w)
			before := probe.TreeHash()
			plan, err := svc.CreateImportPlanFromZipUpload(importConflictFixture(t, pair[0], pair[1], "Other.md"), "docs")
			if err != nil {
				t.Fatal(err)
			}
			if len(plan.Items) != 3 {
				t.Fatalf("incomplete preview: %#v", plan.Items)
			}
			for _, item := range plan.Items {
				if item.SourcePath == "Other.md" {
					if len(item.Conflicts) != 0 || item.Action != importer.PlanActionCreate {
						t.Fatalf("unrelated item flagged: %+v", item)
					}
					continue
				}
				if len(item.Conflicts) == 0 || item.Action != importer.PlanActionSkip {
					t.Errorf("unmarked collision: %+v", item)
				}
			}
			if _, err := svc.ExecuteCurrentPlan("system"); err == nil {
				t.Error("conflicting plan executed")
			}
			if probe.TreeHash() != before {
				t.Fatal("conflicting plan changed the wiki")
			}
			if _, started, err := svc.StartCurrentPlanExecution("system"); err == nil || started {
				t.Fatal("conflicting plan started asynchronously")
			}
		})
	}
}

func TestImportRejectsDuplicateZipEntries(t *testing.T) {
	w := newTestWiki(t)
	defer test_utils.WrapCloseWithErrorCheck(w.Close, t)
	svc := newTestImporterService(t, w)
	for _, other := range []string{"file.md", "./file.md"} {
		if _, err := svc.CreateImportPlanFromZipUpload(importConflictFixture(t, "file.md", other), ""); err == nil {
			t.Errorf("accepted duplicate ZIP entry %q", other)
		}
	}
}

func TestImportPlansParentBeforeNestedIndex(t *testing.T) {
	w := newTestWiki(t)
	defer test_utils.WrapCloseWithErrorCheck(w.Close, t)
	svc := newTestImporterService(t, w)
	_, err := svc.CreateImportPlanFromZipUpload(importConflictFixture(t, "My Page/Sub/index.md", "My Page.md"), "")
	if err != nil {
		t.Fatal(err)
	}
	result, err := svc.ExecuteCurrentPlan("system")
	if err != nil {
		t.Fatal(err)
	}
	if result.ImportedCount != 2 || result.SkippedCount != 0 {
		t.Fatalf("unexpected counts: %+v", result)
	}
	for target, source := range map[string]string{"my-page": "My Page.md", "my-page/sub": "My Page/Sub/index.md"} {
		page, err := newImporterProbe(w).FindByPath(target)
		if err != nil {
			t.Fatal(err)
		}
		if page.Content != "# "+source+"\n\nBody for "+source || page.Title != source {
			t.Errorf("wrong %q title/body: %q / %q", target, page.Title, page.Content)
		}
	}
}

func TestImportDoesNotReuseExistingTargetAfterPlan(t *testing.T) {
	w := newTestWiki(t)
	defer test_utils.WrapCloseWithErrorCheck(w.Close, t)
	probe := newImporterProbe(w)
	ws := t.TempDir()
	integMustWrite(t, ws, "Note.md", "# Replacement\n\nReplacement body")
	initial := newTestImporterService(t, w)
	if _, err := initial.CreateImportPlanFromZipUpload(importConflictFixture(t, "Note.md"), ""); err != nil {
		t.Fatal(err)
	}
	if _, err := initial.ExecuteCurrentPlan("editor"); err != nil {
		t.Fatal(err)
	}
	// Simulate a persisted plan with a matching post-checkpoint hash. The
	// completed item and newly occupied target are distinct destinations.
	h := probe.TreeHash()
	plan := &importer.PlanResult{TreeHash: h, Items: []importer.PlanItem{
		{SourcePath: "Done.md", TargetPath: "done", Action: importer.PlanActionCreate},
		{SourcePath: "Note.md", TargetPath: "note", Action: importer.PlanActionCreate, Kind: tree.NodeKindPage, Title: "Replacement"},
	}}
	result, err := importer.NewExecutor(plan, &importer.PlanOptions{SourceBasePath: ws}, 0, probe, tree.NewSlugService(nil), slog.Default()).WithResumeState(1, &importer.ExecutionResult{TreeHash: h, ImportedCount: 1}).Execute("admin")
	if err != nil {
		t.Fatal(err)
	}
	if probe.TreeHash() != h || result.ImportedCount != 1 || result.SkippedCount != 1 || len(result.Items) != 1 || result.Items[0].Error == nil {
		t.Fatalf("target was reused: %+v", result)
	}
}

func TestImportDoesNotOverwriteInterveningEdit(t *testing.T) {
	w := newTestWiki(t)
	defer test_utils.WrapCloseWithErrorCheck(w.Close, t)
	probe := newImporterProbe(w)
	kind := tree.NodeKindPage
	created, err := probe.EnsurePath("admin", "note", "Note", &kind)
	if err != nil {
		t.Fatal(err)
	}
	edit := "Other editor's content"
	if _, err := probe.UpdatePage("editor", created, &edit); err != nil {
		t.Fatal(err)
	}
	replacement := "Imported content"
	if _, err := probe.UpdatePage("admin", created, &replacement); !errors.Is(err, tree.ErrVersionConflict) {
		t.Fatalf("stale import returned %v", err)
	}
	page, err := probe.FindByPath("note")
	if err != nil {
		t.Fatal(err)
	}
	if page.Content != edit {
		t.Fatalf("unexpected replacement: %q", page.Content)
	}
}

func TestImportResolveConflicts(t *testing.T) {
	w := newTestWiki(t)
	defer test_utils.WrapCloseWithErrorCheck(w.Close, t)
	svc := newTestImporterService(t, w)
	probe := newImporterProbe(w)
	kind := tree.NodeKindPage
	if _, err := probe.EnsurePath("editor", "taken", "Taken", &kind); err != nil {
		t.Fatal(err)
	}
	ws := t.TempDir()
	integMustWrite(t, ws, "My Page.md", "# One\n\n![a](logo.png)")
	integMustWrite(t, ws, "logo.png", "png-bytes")
	integMustWrite(t, ws, "my-page.md", "# Two")
	integMustWrite(t, ws, "Folder.md", "# Skipped")
	integMustWrite(t, ws, "Folder/index.md", "# Folder")
	integMustWrite(t, ws, "Other.md", "# Other\n\n[[My Page|Link]] [One](My%20Page.md) [Two](my-page.md) [Skipped](Folder.md)")
	plan, err := svc.CreateImportPlanFromFolder(ws, "")
	if err != nil {
		t.Fatal(err)
	}
	skip := importer.ConflictResolution{SourcePath: "Folder.md", Skip: true}
	rename := importer.ConflictResolution{SourcePath: "My Page.md", Slug: "New-Page"}
	for _, bad := range []importer.ExecutionChoices{
		{PlanID: "another", Resolutions: []importer.ConflictResolution{skip, rename}},
		{PlanID: plan.ID, Resolutions: []importer.ConflictResolution{skip}},
		{PlanID: plan.ID, Resolutions: []importer.ConflictResolution{skip, rename, rename}},
		{PlanID: plan.ID, Resolutions: []importer.ConflictResolution{skip, rename, {SourcePath: "Other.md", Skip: true}}},
		{PlanID: plan.ID, Resolutions: []importer.ConflictResolution{rename, {SourcePath: "Folder/index.md", Slug: "folder-x"}}},
		{PlanID: plan.ID, Resolutions: []importer.ConflictResolution{skip, {SourcePath: "My Page.md", Slug: "../evil"}}},
		{PlanID: plan.ID, Resolutions: []importer.ConflictResolution{skip, {SourcePath: "My Page.md", Slug: "taken"}}},
		{PlanID: plan.ID, Resolutions: []importer.ConflictResolution{skip, {SourcePath: "My Page.md", Slug: "Other"}}},
		{PlanID: plan.ID, Resolutions: []importer.ConflictResolution{skip, {SourcePath: "My Page.md", Slug: "assets"}}},
	} {
		if _, started, err := svc.StartWithChoices("system", &bad); !errors.Is(err, importer.ErrTargetConflict) || started {
			t.Fatalf("accepted invalid choices: %+v, %v", bad, err)
		}
	}
	if probe.TreeHash() != plan.TreeHash {
		t.Fatal("invalid choices caused a write")
	}
	_, started, err := svc.StartWithChoices("system", &importer.ExecutionChoices{PlanID: plan.ID, Resolutions: []importer.ConflictResolution{skip, rename}})
	if err != nil || !started {
		t.Fatalf("start: %v", err)
	}
	for deadline := time.Now().Add(15 * time.Second); ; {
		state, err := svc.GetCurrentPlan()
		if err != nil {
			t.Fatal(err)
		}
		if state.ExecutionStatus == importer.ExecutionStatusCompleted {
			result := state.ExecutionResult
			if result.ImportedCount != 4 || result.SkippedCount != 1 || len(result.Items) != 5 {
				t.Fatalf("counts: %+v", result)
			}
			break
		}
		if time.Now().After(deadline) || state.ExecutionStatus != importer.ExecutionStatusRunning {
			t.Fatalf("execution failed: %+v", state)
		}
		time.Sleep(10 * time.Millisecond)
	}
	for route, want := range map[string]string{"other": "[Link](/new-page) [One](/new-page) [Two](/my-page) [Skipped](Folder.md)", "new-page": "# One", "my-page": "# Two", "folder": "# Folder"} {
		page, err := probe.FindByPath(route)
		if err != nil || !strings.Contains(page.Content, want) {
			t.Fatalf("lookup %s: %+v %v", route, page, err)
		}
		if route == "new-page" && !strings.Contains(page.Content, "/assets/"+page.ID+"/logo.png") {
			t.Fatalf("asset missing: %s", page.Content)
		}
	}
}
