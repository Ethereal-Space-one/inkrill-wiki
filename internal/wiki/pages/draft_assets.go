package pages

import (
	"bytes"
	"html"
	"net/url"
	"regexp"
	"slices"
	"strings"

	"github.com/perber/wiki/internal/core/markdown"
	"github.com/yuin/goldmark"
	"github.com/yuin/goldmark/ast"
	"github.com/yuin/goldmark/text"
	"github.com/yuin/goldmark/util"
	xhtml "golang.org/x/net/html"
)

type copyAssetLinks struct {
	names   map[string]struct{}
	offsets []int
	invalid bool
}

// Inspect only real destinations, never code examples, prose or frontmatter.
// Goldmark keeps link/image destinations as slices of the input (including
// reference-style definitions). Map those slices to exact source locations so
// identical text in labels, titles or examples is left alone.
// Only draft copies require every local reference to be valid. A malformed
// link in a saved page must not prevent rewriting the remaining destinations.
func findCopyAssets(body, pageID string) copyAssetLinks {
	var links copyAssetLinks
	prefix := markdown.AssetLinkPrefix + pageID + "/"
	if !strings.Contains(body, prefix) {
		return links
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
	record := func(destination []byte) {
		raw := bytes.TrimPrefix(destination, []byte("/"))
		if !bytes.HasPrefix(raw, []byte(prefix)) {
			return
		}
		offset, ok := positions[&raw[0]]
		if !ok {
			links.invalid = true
			return
		}
		path := string(util.UnescapePunctuations(raw[len(prefix):]))
		if i := strings.IndexAny(path, "?#"); i >= 0 {
			path = path[:i]
		}
		name, err := url.PathUnescape(html.UnescapeString(path))
		if err != nil || name == "" || name == "." || name == ".." || strings.ContainsAny(name, "/\\\x00") {
			links.invalid = true
			return
		}
		links.names[name] = struct{}{}
		links.offsets = append(links.offsets, offset)
	}
	doc := goldmark.DefaultParser().Parse(text.NewReader(source))
	_ = ast.Walk(doc, func(node ast.Node, enter bool) (ast.WalkStatus, error) {
		if !enter {
			return ast.WalkContinue, nil
		}
		switch n := node.(type) {
		case *ast.Link:
			record(n.Destination)
		case *ast.Image:
			record(n.Destination)
		case *ast.RawHTML:
			recordCopyMedia(n.Segments, source, record)
		case *ast.HTMLBlock:
			recordCopyMedia(n.Lines(), source, record)
		}
		return ast.WalkContinue, nil
	})
	slices.Sort(links.offsets)
	links.offsets = slices.Compact(links.offsets)
	return links
}

// The editor inserts audio and video as HTML. Tokenize first to exclude
// comments and raw text, then walk complete attributes (including quoted
// values) in the original bytes so rewriting does not reformat the tag.
var mediaAttribute = regexp.MustCompile(`(?i)\s+([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))`)

func recordCopyMedia(lines *text.Segments, source []byte, record func([]byte)) {
	if lines.Len() == 0 {
		return
	}
	data := source[lines.At(0).Start:lines.At(lines.Len()-1).Stop]
	z := xhtml.NewTokenizer(bytes.NewReader(data))
	for {
		kind := z.Next()
		if kind == xhtml.ErrorToken {
			return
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
		for _, match := range mediaAttribute.FindAllSubmatch(tag, -1) {
			switch strings.ToLower(string(match[1])) {
			case "src", "href", "poster":
				for _, val := range match[2:] {
					if len(val) > 0 {
						record(val)
					}
				}
			}
		}
	}
}

func (a copyAssetLinks) rewrite(body, oldID, newID string) string {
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
