import { getPageById, getPageByPath, type Page } from '@/lib/api/pages'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { canApplyPageUpdate, isPagePathUpdate, useViewerStore } from './viewer'

vi.mock('@/lib/api/pages', () => ({
  getPageById: vi.fn(),
  getPageByPath: vi.fn(),
}))

function page(id: string): Page {
  return {
    id,
    path: '/' + id,
    slug: id,
    title: id,
    kind: 'page',
    content: id,
    version: '1',
  }
}

const viewer = useViewerStore.getState
const load = viewer().loadPageData

async function openFirstPage() {
  vi.mocked(getPageByPath).mockResolvedValueOnce(page('a'))
  await load('a')
  const tools = {
    documentTools: {
      id: 'a',
      open: vi.fn(),
      focusEditor: vi.fn(),
      refreshMetadata: vi.fn(),
    },
    beforePageAction: vi.fn(),
  }
  useViewerStore.setState(tools)
  return tools
}

afterEach(() => {
  viewer().clear()
  vi.resetAllMocks()
})

describe('document loading', () => {
  it('drops the previous page and its actions immediately, even when loading fails', async () => {
    await openFirstPage()
    vi.mocked(getPageByPath).mockRejectedValueOnce(new Error('offline'))
    const pending = load('b')
    expect(viewer()).toMatchObject({
      page: null,
      isLoading: true,
      documentTools: undefined,
      beforePageAction: undefined,
    })
    await pending
    expect(viewer()).toMatchObject({
      page: null,
      isLoading: false,
      error: 'offline',
    })
  })

  it('retries a failed destination without reloading the previous document', async () => {
    await openFirstPage()
    vi.mocked(getPageByPath)
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(page('b'))
    await load('b')
    expect(viewer()).toMatchObject({
      page: null,
      lookupPath: 'b',
      notFound: false,
    })
    await load(viewer().lookupPath!)
    expect(getPageByPath).toHaveBeenLastCalledWith('b', expect.any(AbortSignal))
    expect(viewer()).toMatchObject({
      page: page('b'),
      error: null,
      notFound: false,
      isLoading: false,
    })
  })

  it('ignores a late result even if the earlier request resolves after cancellation', async () => {
    await openFirstPage()
    let resolveB!: (value: Page) => void
    vi.mocked(getPageByPath)
      .mockReturnValueOnce(
        new Promise<Page>((resolve) => {
          resolveB = resolve
        }),
      )
      .mockResolvedValueOnce(page('c'))
    const pending = load('b')
    await load('c')
    resolveB(page('b'))
    await pending
    expect(viewer()).toMatchObject({
      lookupPath: 'c',
      page: page('c'),
      isLoading: false,
      error: null,
    })
  })

  it('refreshes the same ID after a move without taking over the active route', async () => {
    const tools = await openFirstPage()
    const moved = { ...page('a'), path: '/archive/a' }
    vi.mocked(getPageById).mockResolvedValueOnce(moved)
    await load({ pageId: 'a' })
    expect(viewer()).toMatchObject({
      ...tools,
      lookupPath: 'a',
      page: moved,
      isLoading: false,
    })
    expect(getPageByPath).toHaveBeenCalledTimes(1)
  })

  it('ignores a late rename after another update or ancestor move', () => {
    const original = page('a')
    const renamed = { ...original, path: 'b', version: '2' }
    expect(canApplyPageUpdate(original, original, renamed)).toBe(true)
    expect(
      canApplyPageUpdate({ ...original, path: '/b' }, original, renamed),
    ).toBe(true)
    expect(
      canApplyPageUpdate({ ...renamed, path: 'c' }, original, renamed),
    ).toBe(false)
    expect(
      canApplyPageUpdate({ ...renamed, version: '3' }, original, renamed),
    ).toBe(false)
    expect(canApplyPageUpdate(page('b'), original, renamed)).toBe(false)
  })

  it('only transfers a live document to its confirmed path with the same ID', async () => {
    await openFirstPage()
    useViewerStore.setState({ page: { ...page('a'), path: '/archive/a' } })
    expect(isPagePathUpdate(viewer(), 'archive/a', 'a')).toBe(true)
    expect(isPagePathUpdate(viewer(), 'archive/a', 'b')).toBe(false)
    expect(isPagePathUpdate(viewer(), 'archive/a', undefined)).toBe(false)
    expect(isPagePathUpdate(viewer(), 'archive/b', 'a')).toBe(false)
    expect(isPagePathUpdate(viewer(), 'a', 'a')).toBe(false)
  })

  it('does not let a delayed ID refresh undo a newer move with the same file version', async () => {
    const tools = await openFirstPage()
    vi.mocked(getPageById).mockResolvedValueOnce(page('a'))
    const pending = load({ pageId: 'a' })
    const changed = { ...page('a'), path: 'new/a' }
    useViewerStore.setState({ page: changed })
    await pending
    expect(viewer()).toMatchObject({
      ...tools,
      page: changed,
      isLoading: false,
    })
  })

  it('does not let a stale background action interrupt a navigation', async () => {
    await openFirstPage()
    vi.mocked(getPageByPath).mockResolvedValueOnce(page('b'))
    const pending = load('b')
    await load({ pageId: 'a' })
    await pending
    expect(getPageById).not.toHaveBeenCalled()
    expect(viewer()).toMatchObject({
      lookupPath: 'b',
      page: page('b'),
      isLoading: false,
    })
  })

  it('keeps the live editor connected during a same-document refresh', async () => {
    const tools = await openFirstPage()
    const refreshed = { ...page('a'), version: '2' }
    vi.mocked(getPageByPath).mockResolvedValueOnce(refreshed)
    const pending = load('/a/')
    expect(viewer()).toMatchObject({
      ...tools,
      page: page('a'),
      isLoading: true,
    })
    await pending
    expect(viewer()).toMatchObject({
      ...tools,
      page: refreshed,
      isLoading: false,
    })
  })
})
