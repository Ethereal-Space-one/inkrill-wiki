package markdown

import (
	"errors"
	"fmt"
	"os"
	"path"
	"path/filepath"
	"strings"

	"github.com/perber/wiki/internal/core/shared"
	yaml "gopkg.in/yaml.v3"
)

// MarkdownFile is the path-aware abstraction for markdown files that may need
// title extraction, frontmatter updates, and writes back to disk.
type MarkdownFile struct {
	path    string
	content string
	fm      Frontmatter
	mapping *yaml.Node
	// Keep the original body for metadata-only writes and history restores.
	// GetContent continues to expose the parser's normalized view.
	originalBody string
}

// LoadMarkdownFile reads a markdown file from disk and returns a MarkdownFile.
// Use this when file path semantics matter, for example title fallback from the
// filename or later write-back to the same path.
func LoadMarkdownFile(filePath string) (*MarkdownFile, error) {
	if !strings.EqualFold(filepath.Ext(filePath), ".md") {
		return nil, errors.New("file is not a markdown file")
	}

	raw, err := os.ReadFile(filePath)
	if err != nil {
		return nil, err
	}

	return NewMarkdownFileFromRaw(filePath, string(raw))
}

// NewMarkdownFileFromRaw builds a MarkdownFile from already loaded content.
// Use this when the caller already has the raw markdown string and wants the
// MarkdownFile behavior without a second filesystem read.
func NewMarkdownFileFromRaw(filePath string, raw string) (*MarkdownFile, error) {
	fm, content, has, err := ParseFrontmatter(raw)
	if err != nil {
		return nil, err
	}
	if !has {
		fm = Frontmatter{}
	}

	file := &MarkdownFile{
		path:    filePath,
		fm:      fm,
		mapping: parseFrontmatterMapping(raw),
	}
	file.setParsedContent(raw, content)
	return file, nil
}

// NewMarkdownFile constructs a MarkdownFile from explicit content and parsed
// frontmatter, typically for new files or callers that already control both.
func NewMarkdownFile(filePath string, content string, fm Frontmatter) *MarkdownFile {
	return &MarkdownFile{
		path:    filePath,
		content: content,
		fm:      fm,
	}
}

// WriteToFile serializes frontmatter and body and writes them back atomically
// to the MarkdownFile path.
func (mf *MarkdownFile) WriteToFile() error {
	return mf.WriteToPath(mf.path)
}

// WriteToPath serializes to a destination when a page has just been renamed.
func (mf *MarkdownFile) WriteToPath(filePath string) error {
	fmContent, err := mf.Render()
	if err != nil {
		return err
	}

	mode := os.FileMode(0o644)
	if st, err := os.Stat(filePath); err == nil {
		mode = st.Mode()
	}

	return shared.WriteFileAtomic(filePath, []byte(fmContent), mode)
}

// Render serializes the same YAML and body as WriteToPath, without touching disk.
func (mf *MarkdownFile) Render() (string, error) {
	body := mf.content
	if mf.originalBody != "" {
		body = mf.originalBody
	}
	if mf.mapping == nil {
		return BuildMarkdownWithFrontmatter(mf.fm, body)
	}
	mf.syncManagedMapping()
	return buildMarkdownFromMapping(mf.mapping, body)
}

// GetTitle resolves the effective title from leafwiki_title first, then from
// the first markdown heading, and finally from the file name.
func (mf *MarkdownFile) GetTitle() (string, error) {
	if mf.fm.LeafWikiTitle != "" {
		return strings.TrimSpace(mf.fm.LeafWikiTitle), nil
	}

	title, err := mf.extractTitleFromFirstHeading()
	if err == nil && title != "" {
		return title, nil
	}

	base := path.Base(strings.ReplaceAll(mf.path, `\`, "/"))
	name := strings.TrimSuffix(base, path.Ext(base))
	return name, nil
}

func (mf *MarkdownFile) extractTitleFromFirstHeading() (string, error) {
	lines := strings.Split(mf.content, "\n")
	for _, line := range lines {
		line = strings.TrimSpace(line)
		if strings.HasPrefix(line, "# ") {
			return strings.TrimSpace(strings.TrimPrefix(line, "# ")), nil
		}
	}
	return "", errors.New("no heading found")
}

func (mf *MarkdownFile) GetContent() string {
	return mf.content
}

func (mf *MarkdownFile) SetContent(content string) {
	mf.content = content
	mf.originalBody = ""
}

func (mf *MarkdownFile) setParsedContent(raw, body string) {
	mf.SetContent(body)
	if strings.Contains(raw, "\r") {
		mf.originalBody = OriginalBody(raw)
	}
}

func (mf *MarkdownFile) SetExtraFields(fields map[string]interface{}) {
	mf.fm.ExtraFields = fields
	mf.mapping = nil
}

// UpdateFrontmatter changes tags or custom scalar properties on the authored
// YAML mapping. Nothing is written until the complete update has validated.
func (mf *MarkdownFile) UpdateFrontmatter(tags []string, changes []FrontmatterChange) error {
	if mf.fm.WasRepaired() && len(changes) > 0 {
		return fmt.Errorf("%w: the existing YAML requires repair", ErrInvalidFrontmatterChange)
	}
	if mf.mapping == nil {
		var err error
		mf.mapping, err = buildExtraFieldsMapping(mf.fm.ExtraFields)
		if err != nil {
			return err
		}
	}
	if err := applyFrontmatterChanges(mf.mapping, changes); err != nil {
		return err
	}
	if tags != nil {
		value, err := toYAMLNode(tags)
		if err != nil {
			return err
		}
		setPropertyNode(mf.mapping, "tags", value)
	}
	return nil
}

// syncManagedMapping updates the actual server fields and leaves the existing
// custom YAML nodes, styles, anchors and ordering in place.
func (mf *MarkdownFile) syncManagedMapping() {
	nodes := managedFrontmatterNodes(mf.fm)
	desired := make(map[string]*yaml.Node, len(nodes)/2)
	for i := 0; i < len(nodes); i += 2 {
		desired[nodes[i].Value] = nodes[i+1]
	}
	// Removing a direct key can reveal a value from a YAML merge. Override
	// inherited managed values only when they would change the page state.
	inherited := mergedFrontmatterValues(mf.mapping)
	for _, key := range knownLeafWikiStringFrontmatterKeys {
		value := desired[key]
		if value == nil && mf.fm.stripSingleAndDoubleQuotes(strings.TrimSpace(valueToString(inherited[key]))) != "" {
			value = &yaml.Node{Kind: yaml.ScalarNode, Tag: "!!str", Value: ""}
		}
		setPropertyNode(mf.mapping, key, value)
	}
	pinned := desired["leafwiki_pinned"]
	if inheritedPin, _ := inherited["leafwiki_pinned"].(bool); pinned == nil && inheritedPin {
		pinned = &yaml.Node{Kind: yaml.ScalarNode, Tag: "!!bool", Value: "false"}
	}
	setPropertyNode(mf.mapping, "leafwiki_pinned", pinned)
}

func (mf *MarkdownFile) SetRawContentPreservingManagedFrontmatter(raw string) error {
	incomingFM, body, has, err := ParseFrontmatter(raw)
	if err != nil {
		return err
	}

	if !has {
		mf.SetContent(raw)
		return nil
	}

	mf.setParsedContent(raw, body)
	mf.fm.ExtraFields = incomingFM.ExtraFields
	mf.mapping = parseFrontmatterMapping(raw)
	return nil
}

func (mf *MarkdownFile) GetPath() string {
	return mf.path
}

func (mf *MarkdownFile) GetFrontmatter() Frontmatter {
	return mf.fm
}

func (mf *MarkdownFile) setFrontmatterID(id string) {
	mf.fm.LeafWikiID = id
}

func (mf *MarkdownFile) setFrontmatterTitle(title string) {
	mf.fm.LeafWikiTitle = title
}

func (mf *MarkdownFile) SetLeafWikiFrontmatter(id string, title string) {
	mf.setFrontmatterID(id)
	mf.setFrontmatterTitle(title)
}

func (mf *MarkdownFile) SetLeafWikiMetadata(createdAt string, updatedAt string, creatorID string, lastAuthorID string) {
	mf.fm.LeafWikiCreatedAt = strings.TrimSpace(createdAt)
	mf.fm.LeafWikiUpdatedAt = strings.TrimSpace(updatedAt)
	mf.fm.LeafWikiCreatorID = strings.TrimSpace(creatorID)
	mf.fm.LeafWikiLastAuthorID = strings.TrimSpace(lastAuthorID)
}

func (mf *MarkdownFile) SetLeafWikiPinned(pinned bool) {
	mf.fm.LeafWikiPinned = pinned
}
