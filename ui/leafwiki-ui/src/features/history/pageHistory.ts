import { mapApiError, type ApiUiError } from '@/lib/api/errors'
import i18next from '@/lib/i18n'
import {
  compareRevisions,
  getRevisionSnapshot,
  listRevisions,
  type Revision,
  type RestoreBaseline,
  type RevisionComparison,
  type RevisionSnapshot,
} from '@/lib/api/revisions'
import { useEffect } from 'react'
import { create } from 'zustand'
import { useViewerStore } from '../viewer/viewer'

export type HistoryTab = 'changes' | 'preview' | 'raw' | 'assets'
export type ComparisonMode = 'previous' | 'current'

// Keep the opening intent across list retries. A fresh visit can start one
// version back, but a successful restore must show the newly saved head.
type InitialSelection = 'previous' | 'latest' | { conflictTarget: string }

type PageHistoryState = {
  pageId: string
  loadId: number
  revisions: Revision[]
  selectedRevisionId: string | null
  latestRevisionId: string | null
  restoreBaseline: RestoreBaseline | null
  initialSelection: InitialSelection
  detailRetry: number
  snapshot: RevisionSnapshot | null
  comparison: RevisionComparison | null
  comparisonMode: ComparisonMode
  activeTab: HistoryTab
  listLoading: boolean
  previewLoading: boolean
  compareLoading: boolean
  listError: ApiUiError | null
  previewError: ApiUiError | null
  nextCursor: string
  loadingMore: boolean
}

type PageHistoryStore = PageHistoryState & {
  update: (patch: Partial<PageHistoryState>) => void
  reset: () => void
  selectRevision: (revisionId: string) => void
  retryDetail: () => void
  setActiveTab: (tab: HistoryTab) => void
  setComparisonMode: (mode: ComparisonMode) => void
}

const initialState: PageHistoryState = {
  pageId: '',
  loadId: 0,
  revisions: [],
  selectedRevisionId: null,
  latestRevisionId: null,
  restoreBaseline: null,
  initialSelection: 'previous',
  detailRetry: 0,
  snapshot: null,
  comparison: null,
  comparisonMode: 'current',
  activeTab: 'preview',
  listLoading: false,
  previewLoading: false,
  compareLoading: false,
  listError: null,
  previewError: null,
  nextCursor: '',
  loadingMore: false,
}

let nextLoadId = 0

async function loadPageHistoryState(
  pageId: string,
  defaultTab: HistoryTab,
  cancelled = () => false,
  initialSelection: InitialSelection = defaultTab === 'changes'
    ? 'latest'
    : 'previous',
) {
  const { update } = usePageHistoryStore.getState()
  const loadId = ++nextLoadId
  // Capture the page that was visible when history opened. Refreshing only
  // the version at confirmation time could authorize unseen changes.
  const page = useViewerStore.getState().page

  update({
    ...initialState,
    pageId,
    loadId,
    activeTab: defaultTab,
    comparisonMode: initialSelection === 'latest' ? 'previous' : 'current',
    initialSelection,
    listLoading: true,
  })

  const isCurrent = () =>
    !cancelled() && usePageHistoryStore.getState().loadId === loadId

  try {
    const { revisions, nextCursor } = await listRevisions(pageId)
    if (!isCurrent()) return

    // The API lists revisions newest-first, including the current version.
    const newest = revisions[0]
    // If a revision was pruned or moved beyond the first page, leave the
    // current one selected. Never silently substitute another restore target.
    let initiallySelected = newest
    if (initialSelection === 'previous') {
      initiallySelected = revisions[1] ?? newest
    } else if (typeof initialSelection === 'object') {
      initiallySelected =
        revisions.find(({ id }) => id === initialSelection.conflictTarget) ??
        newest
    }
    update({
      revisions,
      nextCursor,
      latestRevisionId: newest?.id ?? null,
      restoreBaseline:
        newest && page?.id === pageId
          ? {
              version: page.version,
              latestRevisionId: newest.id,
              assetManifestHash: newest.assetManifestHash,
            }
          : null,
      selectedRevisionId: initiallySelected?.id ?? null,
    })
  } catch (err) {
    if (!isCurrent()) return
    update({
      listError: mapApiError(
        err,
        i18next.t('errors.loadListFallback', { ns: 'history' }),
      ),
    })
  } finally {
    if (isCurrent()) update({ listLoading: false })
  }
}

export const usePageHistoryStore = create<PageHistoryStore>((set) => ({
  ...initialState,
  update: (patch) => set(patch),
  reset: () => set(initialState),
  selectRevision: (revisionId) =>
    set((state) =>
      state.selectedRevisionId === revisionId
        ? state
        : {
            selectedRevisionId: revisionId,
            previewError: null,
            snapshot: null,
            comparison: null,
          },
    ),
  retryDetail: () => set((state) => ({ detailRetry: state.detailRetry + 1 })),
  setActiveTab: (activeTab) =>
    set((state) =>
      state.activeTab === activeTab ? state : { activeTab, previewError: null },
    ),
  setComparisonMode: (comparisonMode) =>
    set((state) =>
      state.comparisonMode === comparisonMode
        ? state
        : { comparisonMode, comparison: null, previewError: null },
    ),
}))

export function usePageHistory(
  pageId: string | null,
  enabled = true,
  defaultTab: HistoryTab = 'preview',
) {
  const update = usePageHistoryStore((state) => state.update)
  const reset = usePageHistoryStore((state) => state.reset)
  const statePageId = usePageHistoryStore((state) => state.pageId)
  const loadId = usePageHistoryStore((state) => state.loadId)
  const detailRetry = usePageHistoryStore((state) => state.detailRetry)
  const selectedRevisionId = usePageHistoryStore(
    (state) => state.selectedRevisionId,
  )
  const latestRevisionId = usePageHistoryStore(
    (state) => state.latestRevisionId,
  )
  const activeTab = usePageHistoryStore((state) => state.activeTab)
  const comparisonMode = usePageHistoryStore((state) => state.comparisonMode)
  const previousRevisionId = usePageHistoryStore((state) => {
    const index = state.revisions.findIndex(
      (revision) => revision.id === state.selectedRevisionId,
    )
    return index < 0 ? null : (state.revisions[index + 1]?.id ?? null)
  })
  const earlierCursor = usePageHistoryStore((state) =>
    state.revisions.at(-1)?.id === state.selectedRevisionId
      ? state.nextCursor
      : '',
  )

  useEffect(() => {
    if (!enabled) return
    if (!pageId) {
      reset()
      return
    }

    let cancelled = false
    void loadPageHistoryState(pageId, defaultTab, () => cancelled)
    return () => {
      cancelled = true
    }
  }, [defaultTab, enabled, pageId, reset])

  useEffect(() => {
    if (
      !enabled ||
      !pageId ||
      statePageId !== pageId ||
      !selectedRevisionId ||
      activeTab === 'changes'
    ) {
      return
    }

    let cancelled = false
    const isCurrent = () => {
      const state = usePageHistoryStore.getState()
      return (
        !cancelled &&
        state.loadId === loadId &&
        state.selectedRevisionId === selectedRevisionId &&
        state.activeTab === activeTab
      )
    }

    const loadSnapshot = async () => {
      update({
        previewLoading: true,
        previewError: null,
      })
      try {
        const data = await getRevisionSnapshot(pageId, selectedRevisionId)
        if (isCurrent()) update({ snapshot: data })
      } catch (err) {
        if (!isCurrent()) return
        update({
          snapshot: null,
          previewError: mapApiError(
            err,
            i18next.t('errors.loadPreviewFallback', { ns: 'history' }),
          ),
        })
      } finally {
        if (isCurrent()) update({ previewLoading: false })
      }
    }

    void loadSnapshot()
    return () => {
      cancelled = true
    }
  }, [
    activeTab,
    detailRetry,
    enabled,
    loadId,
    pageId,
    selectedRevisionId,
    statePageId,
    update,
  ])

  useEffect(() => {
    if (
      !enabled ||
      !pageId ||
      statePageId !== pageId ||
      !selectedRevisionId ||
      !latestRevisionId ||
      activeTab !== 'changes'
    ) {
      return
    }

    let cancelled = false
    const isCurrent = () => {
      const state = usePageHistoryStore.getState()
      return (
        !cancelled &&
        state.loadId === loadId &&
        state.selectedRevisionId === selectedRevisionId &&
        state.activeTab === activeTab &&
        state.comparisonMode === comparisonMode
      )
    }

    const loadComparison = async () => {
      update({ compareLoading: true, comparison: null, previewError: null })
      try {
        // Revision.parentId points to the containing page, so compare against
        // the preceding saved snapshot in this page's chronological history.
        let baseRevisionId =
          comparisonMode === 'previous'
            ? previousRevisionId
            : selectedRevisionId
        const targetRevisionId =
          comparisonMode === 'previous' ? selectedRevisionId : latestRevisionId

        if (!baseRevisionId && earlierCursor) {
          const { revisions } = await listRevisions(pageId, earlierCursor, 1)
          baseRevisionId = revisions[0]?.id ?? null
        }
        if (!isCurrent() || baseRevisionId === targetRevisionId) return
        if (!baseRevisionId) {
          // There is no preceding revision to compare with. Read the oldest
          // snapshot so restore can still show its exact attachment count.
          if (
            selectedRevisionId !== latestRevisionId &&
            !usePageHistoryStore.getState().snapshot
          ) {
            const data = await getRevisionSnapshot(pageId, selectedRevisionId)
            if (isCurrent()) update({ snapshot: data })
          }
          return
        }

        const data = await compareRevisions(
          pageId,
          baseRevisionId,
          targetRevisionId,
        )
        if (isCurrent()) update({ comparison: data })
      } catch (err) {
        if (!isCurrent()) return
        update({
          comparison: null,
          previewError: mapApiError(
            err,
            i18next.t('errors.compareFallback', { ns: 'history' }),
          ),
        })
      } finally {
        if (isCurrent()) update({ compareLoading: false })
      }
    }

    void loadComparison()
    return () => {
      cancelled = true
    }
  }, [
    activeTab,
    comparisonMode,
    detailRetry,
    earlierCursor,
    enabled,
    latestRevisionId,
    loadId,
    pageId,
    previousRevisionId,
    selectedRevisionId,
    statePageId,
    update,
  ])
}

export async function loadMorePageHistory() {
  const { loadId, pageId, nextCursor, loadingMore, update } =
    usePageHistoryStore.getState()
  if (!pageId || !nextCursor || loadingMore) return

  const isCurrent = () => usePageHistoryStore.getState().loadId === loadId
  update({ loadingMore: true, listError: null })

  try {
    const data = await listRevisions(pageId, nextCursor)
    if (!isCurrent()) return
    const currentRevisions = usePageHistoryStore.getState().revisions
    update({
      revisions: [...currentRevisions, ...data.revisions],
      nextCursor: data.nextCursor,
    })
  } catch (err) {
    if (!isCurrent()) return
    update({
      listError: mapApiError(
        err,
        i18next.t('errors.loadMoreFallback', { ns: 'history' }),
      ),
    })
  } finally {
    if (isCurrent()) update({ loadingMore: false })
  }
}

export async function reloadPageHistory(
  pageId: string,
  defaultTab: HistoryTab = 'preview',
  initialSelection?: InitialSelection,
) {
  if (usePageHistoryStore.getState().pageId !== pageId) return
  await loadPageHistoryState(pageId, defaultTab, undefined, initialSelection)
}
