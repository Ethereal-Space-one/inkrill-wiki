package revision

import (
	"bytes"
	"encoding/json"
	"errors"
	"strconv"
	"strings"
)

// Decode only revision records with UseNumber. Passing a number through
// float64 can round an integer; passing json.Number on to YAML can quote it.
func (r *Revision) UnmarshalJSON(data []byte) error {
	type plain Revision
	dec := json.NewDecoder(bytes.NewReader(data))
	dec.UseNumber()
	if err := dec.Decode((*plain)(r)); err != nil {
		return err
	}
	_, err := decodeFrontmatterNumbers(r.ExtraFrontmatter)
	return err
}

func decodeFrontmatterNumbers(value any) (any, error) {
	switch v := value.(type) {
	case json.Number:
		if strings.ContainsAny(v.String(), ".eE") || v == "-0" {
			return v.Float64()
		}
		if i, err := v.Int64(); err == nil {
			return i, nil
		}
		if u, err := strconv.ParseUint(v.String(), 10, 64); err == nil {
			return u, nil
		}
		// Older records can contain large floats serialized without an
		// exponent (e.g. 1e20). Never silently substitute different digits.
		if f, err := v.Float64(); err == nil && strconv.FormatFloat(f, 'f', -1, 64) == v.String() {
			return f, nil
		}
		return nil, errors.New("revision frontmatter integer out of range")
	case map[string]any:
		for key, item := range v {
			decoded, err := decodeFrontmatterNumbers(item)
			if err != nil {
				return nil, err
			}
			v[key] = decoded
		}
	case []any:
		for i, item := range v {
			decoded, err := decodeFrontmatterNumbers(item)
			if err != nil {
				return nil, err
			}
			v[i] = decoded
		}
	}
	return value, nil
}
