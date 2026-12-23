import { fetchLinkStatus, type LinkStatusResult } from '@/lib/api/links'
import i18next from '@/lib/i18n'
import { create } from 'zustand'

type LinkStatusStore = {
  status: LinkStatusResult | null
  loading: boolean
  error: string | null
  fetchLinkStatusForPage: (pageId: string) => Promise<void>
  clear: () => void
}

let request = 0

export const useLinkStatusStore = create<LinkStatusStore>((set) => ({
  status: null,
  loading: false,
  error: null,

  clear: () => {
    request++
    set({ status: null, loading: false, error: null })
  },

  fetchLinkStatusForPage: async (pageId: string) => {
    const current = ++request
    if (!pageId) {
      set({
        status: null,
        loading: false,
        error: i18next.t('backlinks.pageIdRequired', { ns: 'viewer' }),
      })
      return
    }
    set({ loading: true, error: null })
    try {
      const data = await fetchLinkStatus(pageId)
      if (current !== request) return
      set({ status: data, loading: false })
    } catch (err: unknown) {
      if (current !== request) return
      const msg =
        err instanceof Error
          ? err.message
          : i18next.t('backlinks.fetchFailedFallback', { ns: 'viewer' })
      set({ error: msg, loading: false })
    }
  },
}))
