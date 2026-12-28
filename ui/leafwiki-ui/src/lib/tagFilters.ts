// Match Go's strings.TrimSpace and per-rune strings.ToLower. Whole-string
// lowercasing would change a final Greek sigma or expand a dotted capital I,
// making the saved selection different from the server's facet.
function normalizeTag(tag: string) {
  const trimmed = tag.replace(/^\p{White_Space}+|\p{White_Space}+$/gu, '')
  return Array.from(trimmed, (rune) =>
    rune === '\u0130' ? 'i' : rune.toLowerCase(),
  ).join('')
}

// A saved URL without a mode predates literal tags. URLSearchParams
// decodes %2C, so encoding alone cannot distinguish a comma from CSV.
export function readTagFilters(params: URLSearchParams): string[] {
  const values = params.getAll('tags')
  const tags =
    params.get('tag_mode') === 'exact'
      ? values
      : values.flatMap((value) => value.split(','))
  return [...new Set(tags.map(normalizeTag).filter(Boolean))]
}

export function setTagFilters(
  params: URLSearchParams,
  tags: readonly string[],
) {
  params.delete('searchPage')
  params.delete('tags')
  params.delete('tag_mode')
  if (tags.some((tag) => tag.includes(','))) params.set('tag_mode', 'exact')
  for (const tag of tags) params.append('tags', tag)
}

// A browser normally collapses line breaks and spaces to the same label.
export function tagLabel(tag: string) {
  return tag.replace(/\r\n?|\n/g, ' ↵ ')
}
