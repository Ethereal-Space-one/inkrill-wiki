import {
  compareRevisions,
  getRevisionSnapshot,
  listRevisions,
  type Revision,
} from '@/lib/api/revisions'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  loadMorePageHistory,
  usePageHistory,
  usePageHistoryStore,
} from './pageHistory'

vi.mock('@/lib/api/revisions', () => ({
  compareRevisions: vi.fn(),
  getRevisionSnapshot: vi.fn(),
  listRevisions: vi.fn(),
}))

const revision = (id: string, pageId = 'document'): Revision => ({
  id,
  pageId,
  parentId: 'container-page',
  authorId: 'author',
  type: 'content_update',
  createdAt: '',
  title: id,
  slug: pageId,
  path: pageId,
  kind: 'page',
  contentHash: id,
  assetManifestHash: '',
})

const snapshot = (id: string) => ({
  revision: revision(id),
  content: id,
  assets: [],
})

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(getRevisionSnapshot).mockImplementation(async (_pageId, id) =>
    snapshot(id),
  )
  vi.mocked(compareRevisions).mockImplementation(
    async (_pageId, base, target) => ({
      base: snapshot(base),
      target: snapshot(target),
      contentChanged: true,
      assetChanges: [],
    }),
  )
})

afterEach(() => {
  cleanup()
  usePageHistoryStore.getState().reset()
})

describe('saved history comparison', () => {
  it('opens the drawer on the latest revision and compares each revision with its predecessor', async () => {
    vi.mocked(listRevisions).mockResolvedValue({
      revisions: [revision('three'), revision('two'), revision('one')],
      nextCursor: '',
    })
    renderHook(() => usePageHistory('document', true, 'changes'))

    await waitFor(() =>
      expect(compareRevisions).toHaveBeenLastCalledWith(
        'document',
        'two',
        'three',
      ),
    )
    expect(usePageHistoryStore.getState().selectedRevisionId).toBe('three')
    expect(usePageHistoryStore.getState().activeTab).toBe('changes')
    act(() => usePageHistoryStore.getState().selectRevision('two'))
    await waitFor(() =>
      expect(compareRevisions).toHaveBeenLastCalledWith(
        'document',
        'one',
        'two',
      ),
    )

    act(() => usePageHistoryStore.getState().setComparisonMode('current'))
    await waitFor(() =>
      expect(compareRevisions).toHaveBeenLastCalledWith(
        'document',
        'two',
        'three',
      ),
    )
  })

  it('keeps the full history preview and current-version comparison defaults', async () => {
    vi.mocked(listRevisions).mockResolvedValue({
      revisions: [revision('three'), revision('two'), revision('one')],
      nextCursor: '',
    })
    renderHook(() => usePageHistory('document'))

    await waitFor(() =>
      expect(getRevisionSnapshot).toHaveBeenCalledWith('document', 'two'),
    )
    await waitFor(() =>
      expect(usePageHistoryStore.getState().snapshot).toEqual(snapshot('two')),
    )
    act(() => usePageHistoryStore.getState().selectRevision('two'))
    expect(usePageHistoryStore.getState().snapshot).toEqual(snapshot('two'))
    act(() => usePageHistoryStore.getState().setActiveTab('changes'))
    await waitFor(() =>
      expect(compareRevisions).toHaveBeenLastCalledWith(
        'document',
        'two',
        'three',
      ),
    )
  })

  it('uses the opaque cursor to find the predecessor beyond the loaded list', async () => {
    vi.mocked(listRevisions)
      .mockResolvedValueOnce({
        revisions: [revision('two')],
        nextCursor: '0001-two.json',
      })
      .mockResolvedValueOnce({ revisions: [revision('one')], nextCursor: '' })
    renderHook(() => usePageHistory('document', true, 'changes'))

    await waitFor(() =>
      expect(listRevisions).toHaveBeenLastCalledWith(
        'document',
        '0001-two.json',
        1,
      ),
    )
    await waitFor(() =>
      expect(compareRevisions).toHaveBeenLastCalledWith(
        'document',
        'one',
        'two',
      ),
    )
    expect(
      usePageHistoryStore.getState().revisions.map(({ id }) => id),
    ).toEqual(['two'])
  })

  it('does not confuse a containing page with an earlier revision', async () => {
    vi.mocked(listRevisions).mockResolvedValue({
      revisions: [revision('one')],
      nextCursor: '',
    })
    renderHook(() => usePageHistory('document', true, 'changes'))

    await waitFor(() =>
      expect(usePageHistoryStore.getState().selectedRevisionId).toBe('one'),
    )
    expect(compareRevisions).not.toHaveBeenCalled()
    expect(usePageHistoryStore.getState().comparison).toBeNull()
  })

  it('ignores load-more results after opening another page', async () => {
    let completePagination: (data: {
      revisions: Revision[]
      nextCursor: string
    }) => void = () => {}
    vi.mocked(listRevisions).mockImplementation(async (pageId, cursor) => {
      if (cursor)
        return new Promise((resolve) => {
          completePagination = resolve
        })
      return {
        revisions: [revision(pageId + '-current', pageId)],
        nextCursor: pageId + '-cursor',
      }
    })
    const { rerender } = renderHook(({ pageId }) => usePageHistory(pageId), {
      initialProps: { pageId: 'first' },
    })

    await waitFor(() =>
      expect(usePageHistoryStore.getState().selectedRevisionId).toBe(
        'first-current',
      ),
    )
    let loadingMore: Promise<void> | undefined
    act(() => {
      loadingMore = loadMorePageHistory()
    })
    rerender({ pageId: 'second' })
    await waitFor(() =>
      expect(usePageHistoryStore.getState().selectedRevisionId).toBe(
        'second-current',
      ),
    )
    await act(async () => {
      completePagination({
        revisions: [revision('first-old', 'first')],
        nextCursor: '',
      })
      await loadingMore
    })
    expect(
      usePageHistoryStore.getState().revisions.map(({ id }) => id),
    ).toEqual(['second-current'])
    expect(usePageHistoryStore.getState().nextCursor).toBe('second-cursor')
  })
})
