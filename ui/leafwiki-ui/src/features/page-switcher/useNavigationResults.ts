import { sessionGuard } from '@/lib/api/browserSession'
import { searchPages, type SearchResult } from '@/lib/api/search'
import { MIN_SEARCH_QUERY_LENGTH } from '@/lib/scrollToSearchQuery'
import { useFavoritesStore } from '@/stores/favorites'
import { useSessionStore } from '@/stores/session'
import { useTreeStore } from '@/stores/tree'
import { useEffect, useMemo, useReducer, useState } from 'react'
import { create } from 'zustand'
import { useSearchIndex } from '../search/useSearchIndex'
import { plainSearchText } from '../search/decodeSearchText'
import { useViewerStore } from '../viewer/viewer'
import {
  searchQuickSwitcherItems,
  type QuickSwitcherItem,
} from './pageQuickSwitcher'

export type NavigationItem = Pick<
  QuickSwitcherItem,
  'id' | 'path' | 'title' | 'kind' | 'breadcrumb'
> & { excerpt?: string; highlightedTitle?: string }

export type NavigationGroup = {
  kind: 'recent' | 'favorites' | 'pages' | 'titles' | 'content'
  items: NavigationItem[]
}

const limit = 6
const useRecent = create<{ owner?: string; ids: string[] }>(() => ({ ids: [] }))

// The trigger stays mounted between navigations. Keep IDs only in this tab,
// resolving current titles and paths from the visible tree when searching.
export function useTrackNavigationPages() {
  const owner = useSessionStore((s) => s.user?.id)
  const id = useViewerStore((s) =>
    !s.isLoading && !s.error && !s.notFound ? s.page?.id : undefined,
  )
  useEffect(() => {
    if (useRecent.getState().owner !== owner)
      useRecent.setState({ owner, ids: [] })
  }, [owner])
  useEffect(() => {
    if (!id || id === 'root') return
    useRecent.setState(({ ids }) => ({
      ids: [id, ...ids.filter((page) => page !== id)].slice(0, limit),
    }))
  }, [id])
}

function suggestions(
  byId: Map<string, QuickSwitcherItem>,
  recent: string[],
  favorites: Set<string>,
) {
  const groups: NavigationGroup[] = []
  const starred: NavigationItem[] = []
  for (const id of favorites) {
    const item = byId.get(id)
    if (item) starred.push(item)
    if (starred.length === limit) break
  }
  const latest = recent.flatMap((id) =>
    starred.some((p) => p.id === id) ? [] : (byId.get(id) ?? []),
  )
  if (latest.length) groups.push({ kind: 'recent', items: latest })
  if (starred.length) groups.push({ kind: 'favorites', items: starred })
  return groups
}

type Request = { term: string; owner?: string; attempt: number }

export function useNavigationResults(query: string, active: boolean) {
  const term = query.trim()
  const owner = useSessionStore((s) => s.user?.id)
  const pages = useTreeStore((s) => s.flatPages)
  const favorites = useFavoritesStore((s) => s.favoritePageIds)
  const recent = useRecent()
  const [attempt, retry] = useReducer((n: number) => n + 1, 0)
  const [reply, setReply] = useState<{
    request: Request
    revision: number
    data?: SearchResult
  }>()
  // Identity changes on close, retry and account changes, even if the same
  // text is entered again before an earlier response completes.
  const request = useMemo(
    () =>
      active && Array.from(term).length >= MIN_SEARCH_QUERY_LENGTH
        ? { term, owner, attempt }
        : null,
    [term, owner, attempt, active],
  )
  const result = reply?.request === request ? reply : null
  // Wait for the debounced lookup before starting the index watcher. Keep
  // watching through a refresh, but discard hits from the previous revision.
  const index = useSearchIndex(!!result?.data, request ?? attempt)
  const { revision } = index
  const current = result?.revision === revision ? result : null
  const data = current?.data
  useEffect(() => {
    if (!request) return
    let cancelled = false
    const current = sessionGuard()
    const timer = window.setTimeout(async () => {
      if (!current()) return
      try {
        const data = await searchPages(request.term, 0, 20)
        if (!cancelled && current()) setReply({ request, revision, data })
      } catch {
        if (!cancelled && current()) setReply({ request, revision })
      }
    }, 250)
    return () => {
      window.clearTimeout(timer)
      cancelled = true
    }
  }, [request, revision])
  const byId = useMemo(() => new Map(pages.map((p) => [p.id, p])), [pages])
  const titles = useMemo(
    () => (active && term ? searchQuickSwitcherItems(pages, term) : []),
    [active, pages, term],
  )
  const groups = useMemo<NavigationGroup[]>(() => {
    if (!active) return []
    if (!term) {
      const list = suggestions(
        byId,
        recent.owner === owner ? recent.ids : [],
        favorites,
      )
      if (!list.length && pages.length)
        list.push({ kind: 'pages', items: pages.slice(0, 20) })
      return list
    }
    const list: NavigationGroup[] = []
    // Preserve the local order and the selection as the index catches up.
    // A title match can also carry a body hit worth showing and locating.
    if (titles.length) {
      const hits = new Map(data?.items?.map((hit) => [hit.page_id, hit]))
      const items = titles.map((page) => {
        const hit = hits.get(page.id)
        if (!hit) return page
        return {
          ...page,
          highlightedTitle:
            plainSearchText(hit.title) === page.title ? hit.title : undefined,
          excerpt: hit.excerpt?.includes('<b>') ? hit.excerpt : undefined,
        }
      })
      list.push({ kind: 'titles', items })
    }
    const seen = new Set(titles.map((item) => item.id))
    const content: NavigationItem[] = []
    for (const hit of data?.items ?? []) {
      if (seen.has(hit.page_id)) continue
      seen.add(hit.page_id)
      const page = byId.get(hit.page_id)
      content.push({
        id: hit.page_id,
        title: page?.title ?? plainSearchText(hit.title),
        highlightedTitle:
          !page || plainSearchText(hit.title) === page.title
            ? hit.title
            : undefined,
        kind: page?.kind ?? hit.kind,
        path: page?.path ?? hit.path,
        breadcrumb:
          page?.breadcrumb ?? hit.path.split('/').filter(Boolean).join(' / '),
        excerpt: hit.excerpt,
      })
    }
    if (content.length) list.push({ kind: 'content', items: content })
    return list
  }, [active, term, byId, owner, recent, favorites, pages, titles, data])
  return {
    groups,
    index,
    pending: !!request && (!current || (data?.count === 0 && index.pending)),
    failed: !!current && !data,
    retry,
    total: data?.count ?? 0,
  }
}
