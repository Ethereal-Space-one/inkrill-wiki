// store to manage the viewer state
// f.g. loading, error, page data

import { getPageById, getPageByPath, Page } from '@/lib/api/pages'
import i18next from '@/lib/i18n'
import { isPageNotFoundError } from '@/lib/api/errors'
import { toWikiLookupPath } from '@/lib/wikiPath'
import { create } from 'zustand'
import { useProgressbarStore } from '../progressbar/progressbarStore'

export type DocumentTool =
  'find' | 'details' | 'source' | 'preview' | 'download'

// Routes load by path. A background refresh may only update the same record.
type LoadTarget = string | { pageId: string }

interface ViewerState {
  documentTools?: {
    id: string
    open: (tool: DocumentTool) => void
    refreshMetadata: () => void
  }
  error: string | null
  isLoading: boolean
  notFound: boolean
  lookupPath: string | null
  page: Page | null
  beforePageAction?: (id: string) => Promise<boolean>
  setError: (error: string | null) => void
  clear: () => void
  loadPageData: (target: LoadTarget) => Promise<void>
}

const emptyDocument = {
  page: null,
  documentTools: undefined,
  beforePageAction: undefined,
}

let loadController: AbortController | null = null

export const useViewerStore = create<ViewerState>((set, get) => ({
  error: null,
  isLoading: false,
  notFound: false,
  lookupPath: null,
  ...emptyDocument,
  setError: (error) => set({ error }),
  clear: () => {
    loadController?.abort()
    loadController = null
    set({
      error: null,
      isLoading: false,
      notFound: false,
      lookupPath: null,
      ...emptyDocument,
    })
  },
  loadPageData: async (target) => {
    const path = typeof target === 'string' ? toWikiLookupPath(target) : null
    const refreshId = typeof target === 'string' ? undefined : target.pageId
    if (refreshId !== undefined && get().page?.id !== refreshId) return
    const lookupPath = path ?? get().lookupPath
    loadController?.abort()
    loadController = new AbortController()
    const { signal } = loadController

    useProgressbarStore.getState().setLoading(true)
    // Keep a live session on a same-page refresh, never across destinations.
    set((state) => ({
      ...(state.lookupPath === lookupPath ? {} : emptyDocument),
      lookupPath,
      error: null,
      isLoading: true,
      notFound: false,
    }))
    try {
      const page =
        refreshId !== undefined
          ? await getPageById(refreshId, signal)
          : await getPageByPath(lookupPath ?? '', signal)
      if (signal.aborted) return
      if (
        refreshId !== undefined &&
        (get().page?.id !== refreshId || page.id !== refreshId)
      )
        return
      set({ page, notFound: false })
    } catch (err) {
      if (signal.aborted) return

      if (isPageNotFoundError(err)) {
        set({ error: null, notFound: true, ...emptyDocument })
      } else if (err instanceof Error) {
        set({ error: err.message, notFound: false })
      } else {
        set({
          error: i18next.t('common.unknownError', { ns: 'page' }),
          notFound: false,
        })
      }
    } finally {
      if (!signal.aborted) {
        set({ isLoading: false })
        useProgressbarStore.getState().setLoading(false)
      }
    }
  },
}))
