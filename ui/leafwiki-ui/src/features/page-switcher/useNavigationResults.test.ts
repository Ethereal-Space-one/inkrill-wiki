import type { Page } from '@/lib/api/pages'
import {
  getSearchStatus,
  searchPages,
  type SearchResult,
} from '@/lib/api/search'
import { buildFlatPageSearchItems } from '@/lib/pageSearch'
import { useFavoritesStore } from '@/stores/favorites'
import { useSessionStore } from '@/stores/session'
import { useTreeStore } from '@/stores/tree'
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useViewerStore } from '../viewer/viewer'
import {
  useNavigationResults,
  useTrackNavigationPages,
} from './useNavigationResults'

vi.mock('@/lib/api/search', () => ({
  searchPages: vi.fn(),
  getSearchStatus: vi.fn(),
}))

const account = (id: string) => ({
  id,
  username: id,
  email: '',
  role: 'viewer' as const,
  totpEnabled: false,
})
const page = (id: string, title = id): Page => ({
  id,
  title,
  slug: id,
  path: id,
  version: 'v1',
  content: '',
  kind: 'page',
})
const tree = (pages: Page[]) =>
  buildFlatPageSearchItems({
    ...page('root'),
    path: '',
    kind: 'section',
    children: pages.map((p) => ({ ...p, children: null })),
  })
const pages = [
  page('plan', '计划'),
  page('check', '复核'),
  page('note', '记录'),
]
const response = (...ids: string[]): SearchResult => ({
  count: ids.length,
  offset: 0,
  limit: 20,
  tag_facets: [],
  items: ids.map((id) => ({
    page_id: id,
    title: '<b>计划</b> &amp; &lt;预算&gt;',
    path: 'office/' + id,
    excerpt: '年度<b>计划</b>',
    kind: 'page',
    rank: 1,
    tags: [],
  })),
})

function renderSearch() {
  return renderHook(
    ({ query, active }) => useNavigationResults(query, active),
    { initialProps: { query: '计划', active: true } },
  )
}
async function advance(ms = 250) {
  await act(() => vi.advanceTimersByTimeAsync(ms))
}

const complete = {
  active: false,
  indexed: 3,
  failed: 0,
  finished_at: '2026-12-10T13:40:00Z',
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.mocked(searchPages).mockReset()
  vi.mocked(getSearchStatus).mockReset().mockResolvedValue(complete)
  useSessionStore.getState().setUser(account('one'))
  useFavoritesStore.getState().clearFavorites()
  useViewerStore.getState().clear()
  useTreeStore.setState({ flatPages: tree(pages) })
})

afterEach(() => {
  vi.useRealTimers()
  useSessionStore.getState().setUser(null)
})

it('suggests the latest accessible pages and favorites once, without persisting titles across sessions', () => {
  const { result } = renderHook(() => {
    useTrackNavigationPages()
    return useNavigationResults(' ', true)
  })
  expect(result.current.groups.map((g) => g.kind)).toEqual(['pages'])
  const visit = (page: Page) => act(() => useViewerStore.setState({ page }))
  visit(pages[0])
  visit(pages[1])
  visit(pages[2])
  visit(pages[0])
  act(() =>
    useFavoritesStore.setState({
      favoritePageIds: new Set(['check', 'missing']),
    }),
  )
  const items = () =>
    result.current.groups.map((g) => [g.kind, g.items.map((p) => p.title)])
  expect(items()).toEqual([
    ['recent', ['计划', '记录']],
    ['favorites', ['复核']],
  ])
  act(() =>
    useTreeStore.setState({
      flatPages: tree([page('plan', '修订计划'), pages[1]]),
    }),
  )
  expect(items()).toEqual([
    ['recent', ['修订计划']],
    ['favorites', ['复核']],
  ])
  act(() => useSessionStore.getState().setUser(account('two')))
  expect(items()).toEqual([['pages', ['修订计划', '复核']]])
  expect(searchPages).not.toHaveBeenCalled()
})

it('searches titles immediately and requests full text only after two characters and a pause', async () => {
  vi.mocked(searchPages).mockResolvedValue(response('plan', 'check', 'new'))
  const { result, rerender } = renderSearch()
  rerender({ query: '计', active: true })
  expect(result.current.groups[0].items[0].id).toBe('plan')
  expect(result.current.pending).toBe(false)
  await advance()
  rerender({ query: '📃', active: true })
  await advance()
  rerender({ query: ' 计划 ', active: true })
  const first = result.current.groups
  rerender({ query: '计划', active: true })
  expect(result.current.groups).toBe(first)
  expect(result.current.pending).toBe(true)
  await advance(249)
  expect(getSearchStatus).not.toHaveBeenCalled()
  expect(searchPages).not.toHaveBeenCalled()
  await advance(1)
  expect(searchPages).toHaveBeenCalledExactlyOnceWith('计划', 0, 20)
  expect(result.current.total).toBe(3)
  expect(result.current.pending).toBe(false)
  expect(
    result.current.groups.map((g) => [g.kind, g.items.map((i) => i.id)]),
  ).toEqual([
    ['titles', ['plan']],
    ['content', ['check', 'new']],
  ])
  expect(result.current.groups[0].items[0]).toMatchObject({
    id: 'plan',
    excerpt: '年度<b>计划</b>',
  })
  expect(result.current.groups[1].items[0]).toMatchObject({
    title: '复核',
    path: 'check',
    excerpt: '年度<b>计划</b>',
  })
  expect(result.current.groups[1].items[1]).toMatchObject({
    title: '计划 & <预算>',
    breadcrumb: 'office / new',
  })
})

it.each(['query', 'close', 'account'])(
  'ignores a delayed reply after a %s change and a matching new request',
  async (change) => {
    let resolveOld!: (result: SearchResult) => void
    vi.mocked(searchPages)
      .mockReturnValueOnce(
        new Promise((resolve) => {
          resolveOld = resolve
        }),
      )
      .mockResolvedValueOnce(response('note'))
    const { result, rerender } = renderSearch()
    await advance()
    if (change === 'account')
      act(() => useSessionStore.getState().setUser(account('two')))
    else
      rerender({
        query: change === 'query' ? '计' : '计划',
        active: change !== 'close',
      })
    if (change === 'close') expect(result.current.groups).toEqual([])
    rerender({ query: '计划', active: true })
    await advance()
    expect(result.current.groups[1].items[0].id).toBe('note')
    await act(async () => resolveOld(response('check')))
    expect(result.current.groups[1].items[0].id).toBe('note')
  },
)

it('keeps local matches after a failed request and can retry the same text', async () => {
  vi.mocked(searchPages)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(response())
  const { result } = renderSearch()
  await advance()
  expect(result.current.failed).toBe(true)
  expect(result.current.groups[0].items[0].id).toBe('plan')
  act(() => result.current.retry())
  expect(result.current.pending).toBe(true)
  await advance()
  expect(result.current.failed).toBe(false)
  expect(result.current.total).toBe(0)
  expect(searchPages).toHaveBeenCalledTimes(2)
})

it('checks an empty response, then refreshes after indexing finishes', async () => {
  vi.mocked(searchPages)
    .mockResolvedValueOnce(response())
    .mockResolvedValueOnce(response('note'))
  vi.mocked(getSearchStatus).mockResolvedValueOnce({
    ...complete,
    active: true,
  })
  const { result } = renderSearch()
  await advance()
  expect(result.current.index.building).toBe(true)
  expect(result.current.index.incomplete).toBe(true)
  await advance(1500)
  expect(result.current.pending).toBe(true)
  await advance()
  expect(result.current.index.incomplete).toBe(false)
  expect(result.current.total).toBe(1)
  expect(result.current.groups[1].items[0].id).toBe('note')
  expect(searchPages).toHaveBeenCalledTimes(2)
})

it('stops checking the index on close and offers a retry when status fails', async () => {
  vi.mocked(searchPages).mockResolvedValue(response())
  vi.mocked(getSearchStatus)
    .mockRejectedValueOnce(new Error('unavailable'))
    .mockResolvedValueOnce({ ...complete, active: true })
  const { result, rerender } = renderSearch()
  await advance()
  expect(result.current.index.unavailable).toBe(true)
  act(() => result.current.retry())
  await advance()
  expect(result.current.index.building).toBe(true)
  rerender({ query: '计划', active: false })
  await advance(2000)
  expect(getSearchStatus).toHaveBeenCalledTimes(2)
})
