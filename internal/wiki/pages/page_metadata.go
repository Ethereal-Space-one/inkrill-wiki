package pages

import (
	"strings"

	"github.com/perber/wiki/internal/core/markdown"
	"github.com/perber/wiki/internal/core/tree"
)

// readPageMetadata reads the page's frontmatter and returns its tags and
// custom string properties, and optionally the richer editor fields. Empty
// frontmatter and read failures return non-nil empty collections.
func readPageMetadata(t *tree.TreeService, pageID string, includeFrontmatter bool) ([]string, map[string]string, []markdown.FrontmatterField) {
	fields := []markdown.FrontmatterField{}

	raw, err := t.ReadPageRaw(pageID)
	if err != nil {
		return []string{}, map[string]string{}, fields
	}

	fm, _, has, err := markdown.ParseFrontmatter(raw)
	if err != nil || !has || len(fm.ExtraFields) == 0 {
		return []string{}, map[string]string{}, fields
	}

	if includeFrontmatter {
		fields = markdown.ReadFrontmatterFields(raw)
	}
	tags, properties := extractPageMetadata(fm.ExtraFields)
	return tags, properties, fields
}

func extractPageMetadata(fields map[string]interface{}) ([]string, map[string]string) {
	tags := []string{}
	for key, value := range fields {
		if strings.EqualFold(strings.TrimSpace(key), "tags") {
			tags = normalizeMetadataTags(value)
			break
		}
	}
	return tags, markdown.LegacyTextProperties(fields)
}

func normalizeMetadataTags(value interface{}) []string {
	list, ok := value.([]interface{})
	if !ok {
		return []string{}
	}

	rawTags := make([]string, 0, len(list))
	for _, item := range list {
		tag, ok := item.(string)
		if !ok {
			continue
		}
		rawTags = append(rawTags, tag)
	}

	return normalizeTagInputs(rawTags)
}
