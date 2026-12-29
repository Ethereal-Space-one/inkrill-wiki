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
  reloadPageHistory,
  usePageHistory,
  usePageHistoryStore,
} from './pageHistory'

import { useViewerStore } from '../viewer/viewer'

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
  useViewerStore.getState().clear()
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

  it('previews the new head after restore, including a retry, without changing the next page’s default', async () => {
    const state = usePageHistoryStore.getState
    vi.mocked(listRevisions)
      .mockResolvedValueOnce({
        revisions: [revision('before'), revision('old')],
        nextCursor: '',
      })
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({
        revisions: [revision('restored'), revision('before'), revision('old')],
        nextCursor: '',
      })
      .mockResolvedValueOnce({
        revisions: [revision('new', 'other'), revision('previous', 'other')],
        nextCursor: '',
      })
    const { rerender } = renderHook(({ id }) => usePageHistory(id), {
      initialProps: { id: 'document' },
    })
    await waitFor(() => expect(state().snapshot).toEqual(snapshot('old')))
    await act(async () => reloadPageHistory('document', 'preview', 'latest'))
    expect(state().listError).toBeTruthy()
    expect(state().snapshot).toBeNull()
    expect(state().selectedRevisionId).toBeNull()
    await act(async () =>
      reloadPageHistory(
        'document',
        state().activeTab,
        state().initialSelection,
      ),
    )
    await waitFor(() => expect(state().snapshot).toEqual(snapshot('restored')))
    expect(state()).toMatchObject({
      selectedRevisionId: 'restored',
      latestRevisionId: 'restored',
      activeTab: 'preview',
    })
    expect(getRevisionSnapshot).not.toHaveBeenCalledWith('document', 'before')
    rerender({ id: 'other' })
    await waitFor(() => expect(state().selectedRevisionId).toBe('previous'))
  })

  it('clears stale detail when a post-restore list is empty', async () => {
    vi.mocked(listRevisions)
      .mockResolvedValueOnce({
        revisions: [revision('before'), revision('old')],
        nextCursor: '',
      })
      .mockResolvedValueOnce({ revisions: [], nextCursor: '' })
    renderHook(() => usePageHistory('document'))
    const state = usePageHistoryStore.getState
    await waitFor(() => expect(state().snapshot).toEqual(snapshot('old')))
    await act(async () => reloadPageHistory('document', 'preview', 'latest'))
    expect(state()).toMatchObject({
      selectedRevisionId: null,
      latestRevisionId: null,
      snapshot: null,
      restoreBaseline: null,
    })
  })

  it('retries the selected snapshot and comparison without resetting the baseline or the comparison direction', async () => {
    vi.mocked(listRevisions).mockResolvedValue({
      revisions: [revision('three'), revision('two'), revision('one')],
      nextCursor: '',
    })
    vi.mocked(getRevisionSnapshot).mockRejectedValueOnce(
      new Error('unavailable'),
    )
    vi.mocked(compareRevisions).mockRejectedValueOnce(new Error('unavailable'))
    renderHook(() => usePageHistory('document'))
    const state = usePageHistoryStore.getState
    await waitFor(() => expect(state().previewError).toBeTruthy())
    act(() => state().setActiveTab('preview'))
    expect(state().previewError).toBeTruthy()
    act(() => state().retryDetail())
    await waitFor(() => expect(state().snapshot).toEqual(snapshot('two')))
    act(() => {
      state().setActiveTab('changes')
      state().setComparisonMode('previous')
    })
    await waitFor(() => expect(state().previewError).toBeTruthy())
    act(() => state().retryDetail())
    await waitFor(() =>
      expect(state().comparison?.base.revision.id).toBe('one'),
    )
    expect(state().comparison?.target.revision.id).toBe('two')
    expect(state().previewError).toBeNull()
    expect(listRevisions).toHaveBeenCalledOnce()
  })

  it('keeps the observed baseline until a conflict refresh compares the same target against the new head', async () => {
    const page = {
      id: 'document',
      title: 'Title',
      path: 'doc',
      slug: 'doc',
      content: 'body',
      kind: 'page' as const,
      version: 'seen',
    }
    useViewerStore.setState({ page })
    vi.mocked(listRevisions)
      .mockResolvedValueOnce({
        revisions: [
          { ...revision('two'), assetManifestHash: 'old-assets' },
          revision('one'),
        ],
        nextCursor: '',
      })
      .mockResolvedValueOnce({
        revisions: [
          { ...revision('three'), assetManifestHash: 'new-assets' },
          revision('two'),
          revision('one'),
        ],
        nextCursor: '',
      })
      .mockResolvedValueOnce({
        revisions: [revision('four'), revision('three')],
        nextCursor: '',
      })
    renderHook(() => usePageHistory('document'))
    await waitFor(() =>
      expect(usePageHistoryStore.getState().selectedRevisionId).toBe('one'),
    )
    useViewerStore.setState({ page: { ...page, version: 'fresh' } })
    expect(usePageHistoryStore.getState().restoreBaseline).toEqual({
      version: 'seen',
      latestRevisionId: 'two',
      assetManifestHash: 'old-assets',
    })
    const selection = { conflictTarget: 'one' }
    await act(async () => reloadPageHistory('document', 'changes', selection))
    await waitFor(() =>
      expect(compareRevisions).toHaveBeenLastCalledWith(
        'document',
        'one',
        'three',
      ),
    )
    expect(usePageHistoryStore.getState()).toMatchObject({
      restoreBaseline: {
        version: 'fresh',
        latestRevisionId: 'three',
        assetManifestHash: 'new-assets',
      },
      initialSelection: selection,
      comparisonMode: 'current',
      selectedRevisionId: 'one',
    })
    await act(async () => reloadPageHistory('document', 'changes', selection))
    expect(usePageHistoryStore.getState().selectedRevisionId).toBe('four')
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

  it('loads an oldest target without a predecessor and ignores a late response after changing revisions', async () => {
    vi.mocked(listRevisions).mockResolvedValue({
      revisions: [revision('three'), revision('two'), revision('one')],
      nextCursor: '',
    })
    let resolveOldest!: (value: ReturnType<typeof snapshot>) => void
    vi.mocked(getRevisionSnapshot).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveOldest = resolve
        }),
    )
    renderHook(() => usePageHistory('document', true, 'changes'))
    const state = usePageHistoryStore.getState
    await waitFor(() =>
      expect(state().comparison?.target.revision.id).toBe('three'),
    )
    act(() => state().selectRevision('one'))
    await waitFor(() =>
      expect(getRevisionSnapshot).toHaveBeenCalledWith('document', 'one'),
    )
    act(() => state().selectRevision('two'))
    await waitFor(() =>
      expect(state().comparison?.target.revision.id).toBe('two'),
    )
    await act(async () => resolveOldest(snapshot('one')))
    expect(state().snapshot).toBeNull()
    expect(state().comparison?.target.revision.id).toBe('two')
    act(() => state().selectRevision('one'))
    await waitFor(() => expect(state().snapshot).toEqual(snapshot('one')))
    expect(state().comparison).toBeNull()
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
