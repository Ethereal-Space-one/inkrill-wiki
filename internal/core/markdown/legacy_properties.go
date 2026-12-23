package markdown

import (
	"fmt"
	"maps"
	"slices"
	"strings"
)

// The legacy API exposes single-line strings by dotted name. Remember their
// real YAML paths so saving an old form cannot flatten or drop other fields.
type legacyField struct {
	path      []string
	value     string
	ambiguous bool
	readOnly  bool
}
type legacyProjection struct {
	fields   map[string]legacyField
	occupied map[string]bool
}

func projectLegacyText(extra map[string]any) legacyProjection {
	p := legacyProjection{map[string]legacyField{}, map[string]bool{}}
	var walk func([]string, string, any, bool)
	walk = func(path []string, name string, v any, validPath bool) {
		p.occupied[name] = true
		if len(path) > maxPropertyPathDepth {
			return
		}
		switch val := v.(type) {
		case string:
			if strings.ContainsAny(val, "\r\n") {
				return
			}
			display := strings.TrimSpace(val)
			if display == "" {
				return
			}
			f, exists := p.fields[name]
			// A literal dotted key (or less deeply nested value) wins on read.
			// Other ties use sorted raw keys so the public value is repeatable.
			if !exists || len(path) < len(f.path) {
				f = legacyField{path: slices.Clone(path), value: display, readOnly: !validPath}
			}
			f.ambiguous = f.ambiguous || exists
			p.fields[name] = f
		case map[string]any:
			for _, k := range slices.Sorted(maps.Keys(val)) {
				part := strings.TrimSpace(k)
				if part == "" || reservedPropertyKey(part, len(path)) {
					continue
				}
				walk(append(path, k), name+"."+part, val[k], validPath && validPropertyKey(k))
			}
		}
	}
	for _, k := range slices.Sorted(maps.Keys(extra)) {
		name := strings.TrimSpace(k)
		if name != "" && !IsSystemKey(name) {
			walk([]string{k}, name, extra[k], validPropertyKey(k))
		}
	}
	return p
}

// LegacyTextProperties returns the same flattened string view that legacy
// saves own; all other YAML values remain the responsibility of the typed API.
func LegacyTextProperties(extra map[string]any) map[string]string {
	p := projectLegacyText(extra)
	out := make(map[string]string, len(p.fields))
	for k, f := range p.fields {
		out[k] = f.value
	}
	return out
}

// UpdateLegacyProperties treats the supplied map as a replacement of the
// visible text view, not of the whole frontmatter. Empty explicitly clears
// unambiguous visible strings. Fields outside that view are preserved.
func (mf *MarkdownFile) UpdateLegacyProperties(tags []string, incoming map[string]string) error {
	p := projectLegacyText(mf.fm.ExtraFields)
	var changes []FrontmatterChange
	for _, name := range slices.Sorted(maps.Keys(p.fields)) {
		f := p.fields[name]
		val, sent := incoming[name]
		// Leave authored whitespace and styles intact for an unchanged echo.
		if sent && val == f.value {
			continue
		}
		if f.ambiguous {
			return fmt.Errorf("%w: %q is ambiguous; use frontmatterChanges", ErrInvalidFrontmatterChange, name)
		}
		// A normalized read alias for an otherwise invalid YAML path is still
		// readable by older clients but cannot be deleted by omission.
		if f.readOnly {
			if sent {
				return fmt.Errorf("%w: %q is a read-only legacy field", ErrInvalidFrontmatterChange, name)
			}
			continue
		}
		if !sent {
			changes = append(changes, FrontmatterChange{Op: "delete", Path: f.path})
			continue
		}
		changes = append(changes, FrontmatterChange{Op: "set", Path: f.path, Type: "text", Value: &val})
	}
	for _, name := range slices.Sorted(maps.Keys(incoming)) {
		if _, known := p.fields[name]; known {
			continue
		}
		if p.occupied[name] {
			return fmt.Errorf("%w: %q is not an editable legacy text field; use frontmatterChanges", ErrInvalidFrontmatterChange, name)
		}
		val := incoming[name]
		changes = append(changes, FrontmatterChange{Op: "set", Path: []string{name}, Type: "text", Value: &val})
	}
	return mf.UpdateFrontmatter(tags, changes)
}
