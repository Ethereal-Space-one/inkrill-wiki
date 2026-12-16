package main

import (
	"testing"
	"time"
)

func TestRootCommand_EditorAndRevisionDefaults(t *testing.T) {
	for _, name := range []string{
		"LEAFWIKI_ENABLE_VISUAL_EDITOR",
		"LEAFWIKI_ENABLE_COLLABORATION",
		"LEAFWIKI_ENABLE_REVISION",
		"LEAFWIKI_REVISION_COALESCE_WINDOW",
	} {
		t.Setenv(name, "")
	}
	runRootCommand(t, nil, func(cfg *serverConfig) {
		if cfg.frontend.enableCollaboration {
			t.Fatal("collaboration must be opt-in")
		}
		if !cfg.frontend.enableVisualEditor || !cfg.frontend.enableRevision || cfg.frontend.revisionCoalesceWindow != 0 {
			t.Fatalf("unexpected defaults: visual=%t revision=%t coalesce=%v",
				cfg.frontend.enableVisualEditor, cfg.frontend.enableRevision, cfg.frontend.revisionCoalesceWindow)
		}
	})
	runRootCommand(t, []string{"--enable-collaboration", "--enable-visual-editor=false", "--enable-revision=false", "--revision-coalesce-window=2m"}, func(cfg *serverConfig) {
		if !cfg.frontend.enableCollaboration {
			t.Fatal("collaboration was not enabled")
		}
		if cfg.frontend.enableVisualEditor || cfg.frontend.enableRevision || cfg.frontend.revisionCoalesceWindow != 2*time.Minute {
			t.Fatalf("unexpected overrides: visual=%t revision=%t coalesce=%v",
				cfg.frontend.enableVisualEditor, cfg.frontend.enableRevision, cfg.frontend.revisionCoalesceWindow)
		}
	})
}
