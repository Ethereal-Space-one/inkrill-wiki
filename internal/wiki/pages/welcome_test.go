package pages

import (
	"testing"

	"github.com/perber/wiki/internal/core/tree"
)

func TestOriginalWelcomeOnlyMatchesUnmodifiedSystemPage(t *testing.T) {
	original := func() *tree.Page {
		return &tree.Page{
			PageNode: &tree.PageNode{
				Title: "欢迎使用墨溪", Slug: "welcome-to-inkrill", Kind: tree.NodeKindPage,
				Metadata: tree.PageMetadata{CreatorID: "system", LastAuthorID: "system"},
			},
			Content: previousWelcome,
		}
	}
	if !isOriginalWelcome(original()) {
		t.Fatal("missing opt-in for seeded welcome")
	}
	for name, change := range map[string]func(*tree.Page){
		"edited":   func(p *tree.Page) { p.Content += "公司指南" },
		"new":      func(p *tree.Page) { p.Content = WelcomeMarkdown },
		"renamed":  func(p *tree.Page) { p.Title = "欢迎" },
		"moved":    func(p *tree.Page) { p.Parent = &tree.PageNode{Slug: "archive"} },
		"copy":     func(p *tree.Page) { p.Slug += "-copy" },
		"created":  func(p *tree.Page) { p.Metadata.CreatorID = "admin" },
		"restored": func(p *tree.Page) { p.Metadata.LastAuthorID = "admin" },
	} {
		p := original()
		change(p)
		if isOriginalWelcome(p) {
			t.Errorf("should not offer replacement for %s", name)
		}
	}
}
