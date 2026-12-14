package markdown

import (
	"errors"
	"fmt"
	"math"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"unicode"

	yaml "gopkg.in/yaml.v3"
)

// FrontmatterField describes a custom YAML property for the editor. Path contains
// literal mapping keys; a dot inside a key does not introduce a path segment.
type FrontmatterField struct {
	Path     []string
	Type     string
	Value    string
	Editable bool
}

// FrontmatterChange sets or removes a custom scalar property. Value is text to
// preserve numeric precision on the wire. Type and value are required for set.
type FrontmatterChange struct {
	Op    string
	Path  []string
	Type  string
	Value *string
}

var ErrInvalidFrontmatterChange = errors.New("invalid change to page properties")

const maxPropertyPathDepth = 20

var decimalInteger = regexp.MustCompile(`^-?(0|[1-9][0-9]*)$`)
var decimalNumber = regexp.MustCompile(`^-?(0|[1-9][0-9]*)(\.[0-9]+([eE][+-]?[0-9]+)?|[eE][+-]?[0-9]+)$`)

func parseFrontmatterMapping(raw string) *yaml.Node {
	part, _, has := splitFrontmatter(raw)
	if !has {
		return nil
	}
	var doc yaml.Node
	if yaml.Unmarshal([]byte(part), &doc) != nil || len(doc.Content) != 1 || doc.Content[0].Kind != yaml.MappingNode {
		return nil
	}
	return doc.Content[0]
}

// ReadPropertyMapping returns a validated YAML tree for indexing. Reading the
// scalar nodes directly retains numeric spelling and precision. Parse the
// complete document first to reject duplicate keys and unsafe alias graphs.
// Older repaired documents have no raw mapping, so use their recovered data.
func ReadPropertyMapping(raw string) *yaml.Node {
	file, err := NewMarkdownFileFromRaw("", raw)
	if err != nil || len(file.fm.ExtraFields) == 0 {
		return nil
	}
	if file.mapping != nil {
		return file.mapping
	}
	node, err := toYAMLNode(file.fm.ExtraFields)
	if err != nil {
		return nil
	}
	return node
}

// ReadFrontmatterFields exposes scalar leaves of normal mappings. Other YAML
// nodes are shown as read-only so editing a sibling never replaces them.
func ReadFrontmatterFields(raw string) []FrontmatterField {
	fields := []FrontmatterField{}
	if root := parseFrontmatterMapping(raw); root != nil {
		collectFrontmatterFields(root, nil, plainPropertyMapping(root), &fields)
	}
	return fields
}

func collectFrontmatterFields(root *yaml.Node, prefix []string, editable bool, fields *[]FrontmatterField) {
	for i := 0; i < len(root.Content); i += 2 {
		key, value := root.Content[i], root.Content[i+1]
		if key.Kind != yaml.ScalarNode || reservedPropertyKey(key.Value, len(prefix)) {
			continue
		}
		path := append(slices.Clone(prefix), key.Value)
		canEdit := editable && plainPropertyKey(key) && validPropertyKey(key.Value)
		if canEdit && len(path) < maxPropertyPathDepth && plainPropertyMapping(value) && len(value.Content) > 0 {
			collectFrontmatterFields(value, path, true, fields)
			continue
		}
		kind, scalar := frontmatterFieldType(value)
		text := value.Value
		if kind == "boolean" {
			text = strings.ToLower(text)
		}
		if !scalar {
			if display, err := yaml.Marshal(value); err == nil {
				text = strings.TrimSuffix(string(display), "\n")
			}
		}
		*fields = append(*fields, FrontmatterField{Path: path, Type: kind, Value: text, Editable: canEdit && scalar})
	}
}

func frontmatterFieldType(node *yaml.Node) (kind string, editable bool) {
	switch node.Kind {
	case yaml.MappingNode:
		return "object", false
	case yaml.SequenceNode:
		return "list", false
	case yaml.ScalarNode:
		// An explicitly tagged or anchored node is shown as YAML so its
		// annotation and references stay visible and cannot be changed here.
		if node.Anchor != "" || node.Style&yaml.TaggedStyle != 0 {
			return "other", false
		}
		switch node.ShortTag() {
		case "!!str":
			return "text", true
		case "!!int", "!!float":
			return "number", numberTag(node.Value) == node.ShortTag()
		case "!!bool":
			return "boolean", true
		case "!!null":
			return "null", false
		}
	}
	return "other", false
}

func validPropertyKey(key string) bool {
	return key != "" && key == strings.TrimSpace(key) && strings.IndexFunc(key, unicode.IsControl) < 0
}

func reservedPropertyKey(key string, depth int) bool {
	if depth == 0 {
		return IsSystemKey(key)
	}
	return strings.HasPrefix(strings.ToLower(strings.TrimSpace(key)), "leafwiki_")
}

func plainPropertyKey(key *yaml.Node) bool {
	return key.Kind == yaml.ScalarNode && key.ShortTag() == "!!str" && key.Anchor == "" && key.Style&yaml.TaggedStyle == 0
}

func plainPropertyMapping(node *yaml.Node) bool {
	return propertyIndexes(node) != nil
}

func propertyIndexes(node *yaml.Node) map[string]int {
	if node.Kind != yaml.MappingNode || node.ShortTag() != "!!map" || node.Anchor != "" || node.Style&yaml.TaggedStyle != 0 {
		return nil
	}
	keys := make(map[string]int, len(node.Content)/2)
	for i := 0; i < len(node.Content); i += 2 {
		key := node.Content[i]
		if _, duplicate := keys[key.Value]; duplicate || !plainPropertyKey(key) {
			return nil
		}
		keys[key.Value] = i
	}
	return keys
}

func numberTag(value string) string {
	if decimalInteger.MatchString(value) {
		if _, err := strconv.ParseInt(value, 10, 64); err == nil {
			return "!!int"
		}
		if _, err := strconv.ParseUint(value, 10, 64); err == nil {
			return "!!int"
		}
		return ""
	}
	if decimalNumber.MatchString(value) {
		if f, err := strconv.ParseFloat(value, 64); err == nil && !math.IsInf(f, 0) {
			mantissa, _, _ := strings.Cut(strings.ToLower(value), "e")
			if f != 0 || !strings.ContainsAny(mantissa, "123456789") {
				return "!!float"
			}
		}
	}
	return ""
}

func scalarForChange(change FrontmatterChange) (*yaml.Node, error) {
	if change.Op == "delete" && change.Value == nil && change.Type == "" {
		return nil, nil
	}
	if change.Op != "set" || change.Value == nil {
		return nil, errors.New("use set with a type and value, or delete with only a path")
	}
	value := *change.Value
	var tag string
	switch change.Type {
	case "text":
		tag = "!!str"
	case "number":
		tag = numberTag(value)
	case "boolean":
		if value == "true" || value == "false" {
			tag = "!!bool"
		}
	}
	if tag == "" {
		return nil, errors.New("the value does not match an editable property type")
	}
	return &yaml.Node{Kind: yaml.ScalarNode, Tag: tag, Value: value}, nil
}

func propertyIndex(root *yaml.Node, key string) int {
	for i := 0; i < len(root.Content); i += 2 {
		candidate := root.Content[i]
		if candidate.Kind == yaml.ScalarNode && candidate.ShortTag() == "!!str" {
			if candidate.Value == key {
				return i
			}
			continue
		}
		if candidate.ShortTag() == "!!merge" || candidate.Kind != yaml.ScalarNode && candidate.Kind != yaml.AliasNode {
			continue
		}
		// Resolve aliases and tagged keys before matching their actual value.
		var decoded interface{}
		if candidate.Decode(&decoded) == nil {
			if name, ok := decoded.(string); ok && name == key {
				return i
			}
		}
	}
	return -1
}

// Decode just the root's merge entries, so explicit keys cannot hide values
// that would be inherited after removing a managed field.
func mergedFrontmatterValues(root *yaml.Node) map[string]interface{} {
	merge := &yaml.Node{Kind: yaml.MappingNode, Tag: "!!map"}
	for i := 0; i < len(root.Content); i += 2 {
		if root.Content[i].ShortTag() == "!!merge" {
			merge.Content = append(merge.Content, root.Content[i:i+2]...)
		}
	}
	if len(merge.Content) == 0 {
		return nil
	}
	var inherited map[string]interface{}
	if merge.Decode(&inherited) != nil {
		return nil
	}
	return inherited
}

func appendPropertyNode(root *yaml.Node, key string, value *yaml.Node) {
	root.Content = append(root.Content, &yaml.Node{Kind: yaml.ScalarNode, Tag: "!!str", Value: key}, value)
}

func samePropertyScalar(old, next *yaml.Node) bool {
	return old.ShortTag() == next.ShortTag() && old.Kind == yaml.ScalarNode && next.Kind == yaml.ScalarNode &&
		(old.Value == next.Value || old.ShortTag() == "!!bool" && strings.EqualFold(old.Value, next.Value))
}

func setPropertyNode(root *yaml.Node, key string, next *yaml.Node) {
	index := propertyIndex(root, key)
	if index < 0 {
		if next != nil {
			appendPropertyNode(root, key, next)
		}
		return
	}
	old := root.Content[index+1]
	if next != nil && samePropertyScalar(old, next) {
		return
	}
	preserveRemovedAliases(root, old)
	if next == nil {
		preserveRemovedAliases(root, root.Content[index])
		root.Content = slices.Delete(root.Content, index, index+2)
		return
	}
	setCommentedPropertyValue(root, index, old, next)
}

func setCommentedPropertyValue(root *yaml.Node, index int, old, next *yaml.Node) {
	next.HeadComment, next.LineComment, next.FootComment = old.HeadComment, old.LineComment, old.FootComment
	root.Content[index+1] = next
}

// Cache property positions per touched mapping. Defer compaction until all
// operations succeed so removing one key never shifts another key's index.
type propertyEdit struct {
	indexes map[*yaml.Node]map[string]int
	removed map[*yaml.Node]bool
}

func (edit propertyEdit) change(root *yaml.Node, path []string, value *yaml.Node) error {
	indexes, cached := edit.indexes[root]
	if !cached {
		indexes = propertyIndexes(root)
		edit.indexes[root] = indexes
	}
	if indexes == nil {
		return errors.New("the containing mapping is read-only")
	}
	key := path[0]
	index, found := indexes[key]
	if !found {
		if value == nil {
			return nil
		}
		indexes[key] = len(root.Content)
		if len(path) == 1 {
			appendPropertyNode(root, key, value)
			return nil
		}
		child := &yaml.Node{Kind: yaml.MappingNode, Tag: "!!map"}
		appendPropertyNode(root, key, child)
		return edit.change(child, path[1:], value)
	}
	old := root.Content[index+1]
	if len(path) != 1 {
		return edit.change(old, path[1:], value)
	}
	if _, editable := frontmatterFieldType(old); !editable {
		return errors.New("the selected property is read-only")
	}
	if value == nil {
		root.Content[index+1] = nil
		edit.removed[root] = true
	} else if !samePropertyScalar(old, value) {
		setCommentedPropertyValue(root, index, old, value)
	}
	return nil
}

func (edit propertyEdit) compactDeleted() {
	for root := range edit.removed {
		remaining := root.Content[:0]
		for i := 0; i < len(root.Content); i += 2 {
			if root.Content[i+1] != nil {
				remaining = append(remaining, root.Content[i:i+2]...)
			}
		}
		clear(root.Content[len(remaining):])
		root.Content = remaining
	}
}

func applyFrontmatterChanges(root *yaml.Node, changes []FrontmatterChange) error {
	order := make([]int, len(changes))
	for i, change := range changes {
		if len(change.Path) == 0 || len(change.Path) > maxPropertyPathDepth {
			return fmt.Errorf("%w: property %d has an invalid path length", ErrInvalidFrontmatterChange, i+1)
		}
		for depth, key := range change.Path {
			if !validPropertyKey(key) || reservedPropertyKey(key, depth) {
				return fmt.Errorf("%w: property %d has a reserved or invalid key", ErrInvalidFrontmatterChange, i+1)
			}
		}
		order[i] = i
	}
	// Sorting segmented paths places duplicates and ancestor/descendant pairs
	// next to one another. A key containing a literal dot is independent.
	slices.SortFunc(order, func(a, b int) int { return slices.Compare(changes[a].Path, changes[b].Path) })
	for i := 1; i < len(order); i++ {
		previous, next := changes[order[i-1]].Path, changes[order[i]].Path
		if len(previous) <= len(next) && slices.Equal(previous, next[:len(previous)]) {
			return fmt.Errorf("%w: property %d overlaps another change", ErrInvalidFrontmatterChange, order[i]+1)
		}
	}
	edit := propertyEdit{indexes: map[*yaml.Node]map[string]int{}, removed: map[*yaml.Node]bool{}}
	for i, change := range changes {
		value, err := scalarForChange(change)
		if err == nil {
			err = edit.change(root, change.Path, value)
		}
		if err != nil {
			return fmt.Errorf("%w: property %d: %v", ErrInvalidFrontmatterChange, i+1, err)
		}
	}
	edit.compactDeleted()
	return nil
}
