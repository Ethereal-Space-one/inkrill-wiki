package search

import (
	"context"
	"database/sql"
	"errors"
	"slices"
	"testing"

	"github.com/perber/wiki/internal/core/tree"
)

func TestSQLiteIndex_RebuildPublishesOnlyCompleteGenerations(t *testing.T) {
	index := newSubstringIndex(t, substringTestPage{id: "old", body: "previousgeneration"})
	fresh := IndexPageInput{PageID: "new", Path: "new", FilePath: "new.md", Kind: tree.NodeKindPage, Raw: "freshgeneration"}
	assertGeneration := func(id, term, substring string) {
		t.Helper()
		if n, m := trigramRowCount(t, index); n != 1 || m != 1 {
			t.Fatalf("pages=%d, pages_trigram=%d, want 1 each", n, m)
		}
		if ids, err := index.SearchPageIDs(t.Context(), term, nil); err != nil || !slices.Equal(ids, []string{id}) {
			t.Fatalf("text index = %v err=%v, want %q", ids, err, id)
		}
		if ids := trigramMatches(t, index, substring); !slices.Equal(ids, []string{id}) {
			t.Fatalf("substring index = %v, want %q", ids, id)
		}
	}
	assertOld := func() { t.Helper(); assertGeneration("old", "previousgeneration", "viousgen") }

	bad := IndexPageInput{PageID: "bad", Raw: "---\nleafwiki_title: [unclosed\n---\nbody\n"}
	for _, other := range []IndexPageInput{bad, fresh} {
		if err := index.Rebuild(t.Context(), []IndexPageInput{fresh, other}); err == nil {
			t.Fatalf("accepted invalid snapshot with page %q", other.PageID)
		}
		assertOld()
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if err := index.Rebuild(ctx, nil); !errors.Is(err, context.Canceled) {
		t.Fatalf("canceled empty rebuild = %v", err)
	}
	assertOld()

	// Inject failure after the new schema and both rows have actually been
	// written, without relying on goroutine timing or disk exhaustion.
	for _, cancelWrite := range []bool{false, true} {
		ctx, cancel := context.WithCancel(t.Context())
		var wrote bool
		err := index.replaceSchema(ctx, func(conn *sql.Conn) error {
			pages, _, err := preparePages(ctx, []IndexPageInput{fresh})
			if err != nil {
				return err
			}
			if err := insertPages(ctx, conn, pages, nil); err != nil {
				return err
			}
			wrote = true
			if cancelWrite {
				cancel()
				return nil
			}
			_, err = conn.ExecContext(ctx, "INSERT INTO pages(no_such_column) VALUES (1)")
			return err
		})
		cancel()
		if !wrote || err == nil || (cancelWrite && !errors.Is(err, context.Canceled)) {
			t.Fatalf("cancel=%v: wrote=%v err=%v", cancelWrite, wrote, err)
		}
		assertOld()
	}

	if err := index.Rebuild(t.Context(), []IndexPageInput{fresh}); err != nil {
		t.Fatal(err)
	}
	assertGeneration("new", "freshgeneration", "reshgen")
	if err := index.Rebuild(t.Context(), nil); err != nil {
		t.Fatal(err)
	}
	if n, m := trigramRowCount(t, index); n != 0 || m != 0 {
		t.Fatalf("empty snapshot left pages=%d, pages_trigram=%d", n, m)
	}
}
