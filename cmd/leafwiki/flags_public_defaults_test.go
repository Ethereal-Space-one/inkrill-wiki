package main

import (
	"testing"
	"time"
)

func TestRootCommand_EditorAndRevisionDefaults(t *testing.T) {
	for _, name := range []string{
		"LEAFWIKI_ENABLE_VISUAL_EDITOR",
		"LEAFWIKI_ENABLE_COLLABORATION",
		"LEAFWIKI_ENABLE_INLINE_EDITING",
		"LEAFWIKI_ENABLE_REVISION",
		"LEAFWIKI_REVISION_COALESCE_WINDOW",
	} {
		t.Setenv(name, "")
	}
	runRootCommand(t, nil, func(cfg *serverConfig) {
		if cfg.frontend.enableCollaboration || cfg.frontend.enableInlineEditing {
			t.Fatal("collaboration and inline editing must be opt-in")
		}
		if !cfg.frontend.enableVisualEditor || !cfg.frontend.enableRevision || cfg.frontend.revisionCoalesceWindow != 0 {
			t.Fatalf("unexpected defaults: visual=%t revision=%t coalesce=%v",
				cfg.frontend.enableVisualEditor, cfg.frontend.enableRevision, cfg.frontend.revisionCoalesceWindow)
		}
	})
	runRootCommand(t, []string{"--enable-collaboration", "--enable-visual-editor=false", "--enable-revision=false", "--revision-coalesce-window=2m"}, func(cfg *serverConfig) {
		if !cfg.frontend.enableCollaboration || cfg.frontend.enableInlineEditing {
			t.Fatal("collaboration alone must keep the separate editor")
		}
		if cfg.frontend.enableVisualEditor || cfg.frontend.enableRevision || cfg.frontend.revisionCoalesceWindow != 2*time.Minute {
			t.Fatalf("unexpected overrides: visual=%t revision=%t coalesce=%v",
				cfg.frontend.enableVisualEditor, cfg.frontend.enableRevision, cfg.frontend.revisionCoalesceWindow)
		}
	})
}

func TestRootCommand_InlineEditing(t *testing.T) {
	t.Setenv("LEAFWIKI_ENABLE_COLLABORATION", "true")
	t.Setenv("LEAFWIKI_ENABLE_INLINE_EDITING", "true")
	runRootCommand(t, nil, func(cfg *serverConfig) {
		if !cfg.frontend.enableInlineEditing {
			t.Fatal("inline editing was not enabled by the environment")
		}
	})
	runRootCommand(t, []string{"--enable-inline-editing=false"}, func(cfg *serverConfig) {
		if cfg.frontend.enableInlineEditing || !cfg.frontend.enableCollaboration {
			t.Fatal("disabling inline editing must leave collaboration available")
		}
	})
}
