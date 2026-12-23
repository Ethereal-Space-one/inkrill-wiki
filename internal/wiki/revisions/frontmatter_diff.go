package revisions

import (
	"encoding/json"
	"slices"
	"strconv"
	"strings"
)

// FrontmatterDiff is absent for snapshots without a metadata capture. An
// empty changes array means equality only if truncated is false.
type FrontmatterDiff struct {
	Changes []FrontmatterChange `json:"changes"`
	// Only an empty, non-truncated diff confirms equality. The whole diff is
	// omitted if either snapshot predates metadata capture.
	Truncated bool `json:"truncated"`
}

type FrontmatterChange struct {
	// RFC 6901 JSON Pointer into the captured frontmatter.
	Path   string           `json:"path"`
	Before FrontmatterValue `json:"before"`
	After  FrontmatterValue `json:"after"`
}

type FrontmatterValue struct {
	Type string `json:"type" enums:"missing,null,boolean,string,integer,number,array,object"`
	// JSON literal as display text (empty for missing). Do not parse it as
	// a JavaScript number or send it back as a restore payload.
	Value string `json:"value"`
}

const (
	maxMetadataChanges = 100
	maxMetadataDepth   = 32
	maxMetadataPath    = 1024
	maxMetadataLiteral = 4096
)

var escapePointer = strings.NewReplacer("~", "~0", "/", "~1")

func compareFrontmatter(base, target *RevisionSnapshotResponse) *FrontmatterDiff {
	if base == nil || target == nil || base.Frontmatter == nil || target.Frontmatter == nil {
		return nil
	}
	diff := &FrontmatterDiff{Changes: []FrontmatterChange{}}
	diff.walk("", 0, *base.Frontmatter, true, *target.Frontmatter, true)
	return diff
}

// Walk shared objects by key (not serialization order) and arrays by position.
// An added/removed subtree or a type switch is one change at its own path.
// Limits apply only to the preview, never to stored or restored snapshots.
func (d *FrontmatterDiff) walk(path string, depth int, a any, hasA bool, b any, hasB bool) {
	if depth > maxMetadataDepth || len(path) > maxMetadataPath {
		d.Truncated = true
		return
	}

	switch left := a.(type) {
	case string:
		// Unchanged long strings need no preview or allocation.
		if right, ok := b.(string); ok && left == right {
			return
		}
	case map[string]any:
		if right, ok := b.(map[string]any); ok {
			keys := make([]string, 0, len(left)+len(right))
			for k := range left {
				keys = append(keys, k)
			}
			for k := range right {
				if _, present := left[k]; !present {
					keys = append(keys, k)
				}
			}
			slices.Sort(keys)
			for _, k := range keys {
				old, had := left[k]
				next, has := right[k]
				d.walk(path+"/"+escapePointer.Replace(k), depth+1, old, had, next, has)
				if d.Truncated && len(d.Changes) == maxMetadataChanges {
					return
				}
			}
			return
		}
	case []any:
		if right, ok := b.([]any); ok {
			for i := range max(len(left), len(right)) {
				var old, next any
				if i < len(left) {
					old = left[i]
				}
				if i < len(right) {
					next = right[i]
				}
				d.walk(path+"/"+strconv.Itoa(i), depth+1, old, i < len(left), next, i < len(right))
				if d.Truncated && len(d.Changes) == maxMetadataChanges {
					return
				}
			}
			return
		}
	}

	before, exactA := metadataLiteral(a, hasA)
	after, exactB := metadataLiteral(b, hasB)
	if !exactA || !exactB {
		d.Truncated = true
		return
	}
	if before == after {
		return
	}
	if len(d.Changes) == maxMetadataChanges {
		d.Truncated = true
		return
	}
	d.Changes = append(d.Changes, FrontmatterChange{Path: path, Before: before, After: after})
}

func metadataLiteral(v any, present bool) (FrontmatterValue, bool) {
	if !present {
		return FrontmatterValue{Type: "missing"}, true
	}
	var kind string
	switch value := v.(type) {
	case nil:
		kind = "null"
	case bool:
		kind = "boolean"
	case string:
		if len(value) > maxMetadataLiteral {
			return FrontmatterValue{}, false
		}
		kind = "string"
	case int, int64, uint64:
		kind = "integer"
	case float64:
		kind = "number"
	case []any:
		kind = "array"
	case map[string]any:
		kind = "object"
	default:
		return FrontmatterValue{}, false
	}
	var text strings.Builder
	enc := json.NewEncoder(&text)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(v); err != nil || text.Len()-1 > maxMetadataLiteral {
		return FrontmatterValue{}, false
	}
	return FrontmatterValue{Type: kind, Value: strings.TrimSuffix(text.String(), "\n")}, true
}
