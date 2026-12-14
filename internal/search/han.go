package search

import (
	"strings"
	"unicode"
)

// trigramText inserts a separator between adjacent Han characters, so a
// two-character search like 报销 has three code points even in 申请报销流程.
// Apply it only to the contentless index and its literal MATCH terms. The
// token index, snippets, operator syntax and displayed text stay unchanged.
// Double a separator present in the source to avoid bridging a real gap.
func trigramText(s string) string {
	const separator = '\x1f'
	var b strings.Builder
	last := 0
	prevHan := false
	for i, r := range s {
		han := r >= 0x2e80 && unicode.Is(unicode.Han, r)
		if (prevHan && han) || r == separator {
			if last == 0 {
				b.Grow(len(s))
			}
			b.WriteString(s[last:i])
			b.WriteByte(separator)
			last = i
		}
		prevHan = han
	}
	if b.Len() == 0 {
		return s
	}
	b.WriteString(s[last:])
	return b.String()
}

func trigramQuery(words []string) string {
	encoded := make([]string, len(words))
	for i, w := range words {
		encoded[i] = trigramText(w)
	}
	return quoteWords(encoded, "")
}
