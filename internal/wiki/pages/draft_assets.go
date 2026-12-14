package pages

import (
	"bytes"
	"html"
	"net/url"
	"regexp"
	"slices"
	"strings"

	"github.com/perber/wiki/internal/core/assets"
	"github.com/perber/wiki/internal/core/markdown"
	"github.com/yuin/goldmark"
	"github.com/yuin/goldmark/ast"
	"github.com/yuin/goldmark/text"
	"github.com/yuin/goldmark/util"
	xhtml "golang.org/x/net/html"
)

type draftAssetLinks struct {
	names   map[string]struct{}
	offsets []int
}

// Inspect only real destinations, never code examples, prose or frontmatter.
// Goldmark keeps link/image destinations as slices of the input (including
// reference-style definitions). Map those slices to exact source locations so
// identical text in labels, titles or examples is left alone.
func findDraftAssets(body, pageID string) (draftAssetLinks, error) {
	var links draftAssetLinks
	prefix := markdown.AssetLinkPrefix + pageID + "/"
	if !strings.Contains(body, prefix) {
		return links, nil
	}
	source := append([]byte(body), '\n')
	positions := make(map[*byte]int)
	for base := 0; base < len(body); {
		found := strings.Index(body[base:], prefix)
		if found < 0 {
			break
		}
		base += found
		positions[&source[base]] = base + len(markdown.AssetLinkPrefix)
		base += len(prefix)
	}
	links.names = make(map[string]struct{})
	record := func(destination []byte) error {
		raw := bytes.TrimPrefix(destination, []byte("/"))
		if !bytes.HasPrefix(raw, []byte(prefix)) {
			return nil
		}
		offset, ok := positions[&raw[0]]
		if !ok {
			return assets.ErrAssetNotFound
		}
		path := string(util.UnescapePunctuations(raw[len(prefix):]))
		if i := strings.IndexAny(path, "?#"); i >= 0 {
			path = path[:i]
		}
		name, err := url.PathUnescape(html.UnescapeString(path))
		if err != nil || name == "" || name == "." || name == ".." || strings.ContainsAny(name, "/\\\x00") {
			return assets.ErrAssetNotFound
		}
		links.names[name] = struct{}{}
		links.offsets = append(links.offsets, offset)
		return nil
	}
	doc := goldmark.DefaultParser().Parse(text.NewReader(source))
	err := ast.Walk(doc, func(node ast.Node, enter bool) (ast.WalkStatus, error) {
		if !enter {
			return ast.WalkContinue, nil
		}
		var err error
		switch n := node.(type) {
		case *ast.Link:
			err = record(n.Destination)
		case *ast.Image:
			err = record(n.Destination)
		case *ast.RawHTML:
			err = recordDraftMedia(n.Segments, source, record)
		case *ast.HTMLBlock:
			err = recordDraftMedia(n.Lines(), source, record)
		}
		return ast.WalkContinue, err
	})
	slices.Sort(links.offsets)
	links.offsets = slices.Compact(links.offsets)
	return links, err
}

// The editor inserts audio and video as HTML. Tokenize first to exclude
// comments and raw text, then walk complete attributes (including quoted
// values) in the original bytes so rewriting does not reformat the tag.
var draftAttribute = regexp.MustCompile(`(?i)\s+([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))`)

func recordDraftMedia(lines *text.Segments, source []byte, record func([]byte) error) error {
	if lines.Len() == 0 {
		return nil
	}
	data := source[lines.At(0).Start:lines.At(lines.Len()-1).Stop]
	z := xhtml.NewTokenizer(bytes.NewReader(data))
	for {
		kind := z.Next()
		if kind == xhtml.ErrorToken {
			return nil
		}
		tag := data[:len(z.Raw())]
		data = data[len(tag):]
		if kind != xhtml.StartTagToken && kind != xhtml.SelfClosingTagToken {
			continue
		}
		name, _ := z.TagName()
		switch string(name) {
		case "video", "audio", "source", "img", "a", "track":
		default:
			continue
		}
		for _, match := range draftAttribute.FindAllSubmatch(tag, -1) {
			switch strings.ToLower(string(match[1])) {
			case "src", "href", "poster":
				for _, val := range match[2:] {
					if len(val) > 0 {
						if err := record(val); err != nil {
							return err
						}
					}
				}
			}
		}
	}
}

func (a draftAssetLinks) rewrite(body, oldID, newID string) string {
	if len(a.offsets) == 0 {
		return body
	}
	var result strings.Builder
	from := 0
	for _, offset := range a.offsets {
		result.WriteString(body[from:offset])
		result.WriteString(newID)
		from = offset + len(oldID)
	}
	result.WriteString(body[from:])
	return result.String()
}
