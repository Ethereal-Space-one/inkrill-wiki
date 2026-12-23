package properties

import (
	"context"
	"encoding/json"
	"strings"

	"github.com/perber/wiki/internal/core/markdown"
	yaml "gopkg.in/yaml.v3"
)

type PropertiesService struct {
	store *PropertiesStore
}

func NewPropertiesService(store *PropertiesStore) *PropertiesService {
	return &PropertiesService{store: store}
}

func (s *PropertiesService) Close() error {
	return s.store.Close()
}

func (s *PropertiesService) ClearIndex() error {
	return s.store.Clear()
}

func (s *PropertiesService) IndexPageContent(pageID, rawContent string) error {
	props := ExtractPropertiesFromContent(rawContent)
	return s.store.SetPropertiesForPage(pageID, props)
}

func (s *PropertiesService) SetPropertiesForPage(pageID string, props map[string]PropertyEntry) error {
	return s.store.SetPropertiesForPage(pageID, props)
}

func (s *PropertiesService) DeletePropertiesForPage(pageID string) error {
	return s.store.DeletePropertiesForPage(pageID)
}

func (s *PropertiesService) GetAllPropertyKeys(filter string, limit int) ([]PropertyKeyCount, error) {
	return s.store.GetAllPropertyKeys(filter, limit)
}

func (s *PropertiesService) GetPageIDsByProperty(key, value string) ([]string, error) {
	return s.store.GetPageIDsByProperty(key, value)
}

func (s *PropertiesService) GetPropertiesForPages(pageIDs []string) (map[string]map[string]PropertyEntry, error) {
	return s.store.GetPropertiesForPages(pageIDs)
}

// GetPageIDsByProperties requires every key to match, with exact list
// membership for list-valued fields. An empty result is always non-nil.
func (s *PropertiesService) GetPageIDsByProperties(ctx context.Context, filters map[string]string) ([]string, error) {
	return s.store.GetPageIDsByProperties(ctx, filters)
}

// ExtractPropertiesFromContent indexes single-line values and scalar lists.
// A dot separates nested keys; literal dots and backslashes are escaped within
// each segment so paths never compete for the same row during a rebuild.
func ExtractPropertiesFromContent(content string) map[string]PropertyEntry {
	root := markdown.ReadPropertyMapping(content)
	if root == nil {
		return nil
	}
	result := make(map[string]PropertyEntry)
	extractMapping(root, "", 0, result)
	if len(result) == 0 {
		return nil
	}
	return result
}

const maxNestedPropertyDepth = 20

var escapeSegment = strings.NewReplacer(`\`, `\\`, `.`, `\.`)

func extractMapping(node *yaml.Node, prefix string, depth int, result map[string]PropertyEntry) {
	if depth >= maxNestedPropertyDepth {
		return
	}
	// Decode just one level. yaml.v3 resolves merge keys while retaining
	// the original YAML tokens instead of rounding numbers to float64.
	var fields map[string]yaml.Node
	if err := node.Decode(&fields); err != nil {
		return
	}
	for key, child := range fields {
		name := strings.TrimSpace(key)
		if name == "" || strings.HasPrefix(strings.ToLower(name), "leafwiki_") || depth == 0 && markdown.IsSystemKey(name) {
			continue
		}
		path := prefix + escapeSegment.Replace(key)
		value := propertyTarget(&child)
		if value.Kind == yaml.MappingNode {
			extractMapping(value, path+".", depth+1, result)
			continue
		}
		if entry, ok := toPropertyEntry(value); ok {
			result[path] = entry
		}
	}
}

func propertyTarget(node *yaml.Node) *yaml.Node {
	if node.Kind == yaml.AliasNode && node.Alias != nil {
		return node.Alias
	}
	return node
}

func toPropertyEntry(node *yaml.Node) (PropertyEntry, bool) {
	if node.Kind != yaml.SequenceNode {
		return scalarEntry(node)
	}
	// Preserve order, duplicates, and per-item types in a JSON string to keep
	// the existing (value, type) response shape. Never stringify nested objects.
	values := make([]PropertyEntry, 0, len(node.Content))
	for _, child := range node.Content {
		if entry, ok := scalarEntry(propertyTarget(child)); ok {
			values = append(values, entry)
		}
	}
	if len(values) == 0 {
		return PropertyEntry{}, false
	}
	raw, err := json.Marshal(values)
	if err != nil {
		return PropertyEntry{}, false
	}
	return PropertyEntry{Value: string(raw), Type: "list"}, true
}

func scalarEntry(node *yaml.Node) (PropertyEntry, bool) {
	if node.Kind != yaml.ScalarNode {
		return PropertyEntry{}, false
	}
	value := strings.TrimSpace(node.Value)
	if value == "" || strings.ContainsAny(value, "\n\r") {
		return PropertyEntry{}, false
	}
	switch node.ShortTag() {
	case "!!str":
		return PropertyEntry{Value: value, Type: "text"}, true
	case "!!int", "!!float":
		return PropertyEntry{Value: value, Type: "number"}, true
	case "!!bool":
		return PropertyEntry{Value: strings.ToLower(value), Type: "boolean"}, true
	case "!!timestamp":
		return PropertyEntry{Value: value, Type: "date"}, true
	default:
		return PropertyEntry{}, false
	}
}
