import { fetchWithAuth } from './auth'

export type IndexingStatus = {
  aborted?: boolean
  active: boolean
  indexed: number
  failed: number
  finished_at: string
}

export type SearchResultItem = {
  page_id: string
  path: string
  title: string
  kind: 'page' | 'section'
  excerpt: string
  rank: number
  tags: string[]
}

export type SearchTagFacet = {
  tag: string
  count: number
}

export type SearchResult = {
  count: number
  items: SearchResultItem[] | null
  limit: number
  offset: number
  tag_facets: SearchTagFacet[]
}

export const searchFilterKeys = [
  'section',
  'owner',
  'status',
  'review_date',
] as const
export type SearchFilters = Partial<
  Record<(typeof searchFilterKeys)[number], string>
>

export function readSearchFilters(params: URLSearchParams) {
  const filters: SearchFilters = {}
  for (const key of searchFilterKeys) {
    const value = params.get(key)
    if (value?.trim()) filters[key] = value
  }
  return filters
}

export async function searchPages(
  query: string,
  offset: number,
  limit: number,
  tags: string[] = [],
  filters: SearchFilters = {},
): Promise<SearchResult> {
  if (offset < 0) offset = 0
  if (limit < 1 || limit > 100) limit = 10

  if (
    !query &&
    tags.length === 0 &&
    !searchFilterKeys.some((key) => filters[key]?.trim())
  ) {
    return { count: 0, items: [], limit: 10, offset: 0, tag_facets: [] }
  }

  const params = new URLSearchParams({
    offset: String(offset),
    limit: String(limit),
  })
  for (const key of searchFilterKeys) {
    const value = filters[key]
    if (value?.trim()) params.set(key, value)
  }
  if (query) params.set('q', query)
  // A comma is valid in one imported tag; opt out of legacy CSV parsing.
  if (tags.some((tag) => tag.includes(','))) params.set('tag_mode', 'exact')
  for (const tag of tags) {
    params.append('tags', tag)
  }

  return await fetchWithAuth<SearchResult>(`/api/search?${params}`)
}

export async function getSearchStatus(): Promise<IndexingStatus> {
  return await fetchWithAuth<IndexingStatus>('/api/search/status')
}
