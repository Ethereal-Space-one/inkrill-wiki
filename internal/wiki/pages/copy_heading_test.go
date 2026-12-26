package pages

import (
	"errors"
	"testing"

	"github.com/perber/wiki/internal/core/tree"
)

func TestCopyHeadingRequiresReviewedPlainTitle(t *testing.T) {
	p := &tree.Page{PageNode: &tree.PageNode{ID: "source", Title: "团队纪要", Kind: tree.NodeKindPage}}
	for _, separator := range []string{"", "\r\n正文\r\n# 团队纪要", "\n\n> 旧文档\n"} {
		p.Content = "# 团队纪要" + separator
		in := CopyPageInput{Title: "团队纪要的副本", SyncHeadingVersion: p.Version()}
		got, err := syncCopyHeading(p, in)
		if err != nil || got != "# 团队纪要的副本"+separator {
			t.Fatalf("%q: %v", got, err)
		}
	}
	for _, body := range []string{"# 自写标题", "# 团队纪要 2", "## 团队纪要", "\n# 团队纪要", "\x60\x60\x60\n# 团队纪要\n\x60\x60\x60", "# 团队纪要\rX"} {
		p.Content = body
		if _, err := syncCopyHeading(p, CopyPageInput{Title: "新标题", SyncHeadingVersion: p.Version()}); err == nil {
			t.Errorf("replaced %q", body)
		}
	}
	p.Content = "# 团队纪要"
	for _, in := range []CopyPageInput{{Title: "改名\n正文"}, {Title: "[链接](test)"}, {Title: "副本", Draft: &CopyDraft{}}} {
		in.SyncHeadingVersion = p.Version()
		if _, err := syncCopyHeading(p, in); err == nil {
			t.Errorf("unexpected rewrite for %+v", in)
		}
	}
	if _, err := syncCopyHeading(p, CopyPageInput{Title: "新标题", SyncHeadingVersion: "stale"}); !errors.Is(err, tree.ErrVersionConflict) {
		t.Fatal(err)
	}
}
