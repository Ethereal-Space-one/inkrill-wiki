package backup

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"

	"github.com/go-git/go-git/v5/plumbing"
	"github.com/perber/wiki/internal/core/markdown"
)

// A server configured via Settings has already seeded its first page before
// Git gets to see the backup. Treat only this exact pair of generated files
// as a disposable base, and only when there are actual pages to restore.
// A user edit, additional file, attachment or nonstandard order is local work.
func pristineWelcome(cfg Config, remote map[string]plumbing.Hash) map[string]plumbing.Hash {
	const page = "welcome-to-inkrill.md"
	const order = ".order.json"
	hasPage := false
	for name := range remote {
		if strings.EqualFold(filepath.Ext(name), ".md") {
			hasPage = true
			break
		}
	}
	if !hasPage {
		return nil
	}

	entries, err := os.ReadDir(cfg.RootDir)
	if err != nil || len(entries) != 2 || entries[0].Name() != order || entries[1].Name() != page {
		return nil
	}
	for _, entry := range entries {
		info, err := entry.Info()
		if err != nil || !info.Mode().IsRegular() || info.Size() > int64(len(markdown.WelcomeMarkdown)+1024) {
			return nil
		}
	}
	assets, err := os.ReadDir(cfg.AssetsDir)
	if (err != nil && !os.IsNotExist(err)) || len(assets) != 0 {
		return nil
	}

	raw, err := os.ReadFile(filepath.Join(cfg.RootDir, page))
	if err != nil {
		return nil
	}
	fm, _, ok, err := markdown.ParseFrontmatter(string(raw))
	if err != nil || !ok || fm.LeafWikiID == "" || fm.LeafWikiCreatedAt == "" || fm.LeafWikiUpdatedAt == "" {
		return nil
	}
	// Round-trip only system fields so custom frontmatter, comments, edits
	// outside InkRill and even a pinned welcome page are never discarded.
	canonical, err := markdown.BuildMarkdownWithFrontmatter(markdown.Frontmatter{
		LeafWikiID:           fm.LeafWikiID,
		LeafWikiTitle:        "欢迎使用墨溪",
		LeafWikiCreatorID:    "system",
		LeafWikiLastAuthorID: "system",
		LeafWikiCreatedAt:    fm.LeafWikiCreatedAt,
		LeafWikiUpdatedAt:    fm.LeafWikiUpdatedAt,
	}, markdown.WelcomeMarkdown)
	if err != nil || string(raw) != canonical {
		return nil
	}

	// Match NodeStore.SaveChildOrder, including its trailing newline.
	expectedOrder, err := json.MarshalIndent(map[string][]string{"ordered_ids": {fm.LeafWikiID}}, "", "  ")
	if err != nil {
		return nil
	}
	ids, err := os.ReadFile(filepath.Join(cfg.RootDir, order))
	if err != nil || string(ids) != string(expectedOrder)+"\n" {
		return nil
	}
	return map[string]plumbing.Hash{
		page:  plumbing.ComputeHash(plumbing.BlobObject, raw),
		order: plumbing.ComputeHash(plumbing.BlobObject, ids),
	}
}
