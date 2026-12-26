// stores/sidebar.ts
// This store manages sidebar state: visibility and active mode (tree/search).
// Only desktop visibility is a preference. A mobile drawer always starts closed.

import { sidebarPreferences } from '@/lib/navigationStorage'
import { SIDEBAR_TREE_PANEL_ID } from '@/lib/registries'
import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'

export const DEFAULT_SIDEBAR_WIDTH = 345
export const MIN_SIDEBAR_WIDTH = 220
export const MAX_SIDEBAR_WIDTH = 800

type SidebarStore = {
  sidebarMode: string
  setSidebarMode: (mode: string) => void

  sidebarVisible: boolean
  setSidebarVisible: (visible: boolean) => void
  desktopVisibility: boolean | null
  setMobileLayout: (mobile: boolean) => void

  sidebarWidth: number
  // Legacy stores persisted 345 even if the user never moved the divider.
  sidebarWidthCustomized: boolean
  setSidebarWidth: (width: number) => void

  // Bumped whenever the search shortcut is triggered while the search panel
  // is already open, so Search.tsx can refocus its input even though
  // sidebarVisible/sidebarMode don't change value (no re-render otherwise).
  searchFocusRequestId: number
  requestSearchFocus: () => void
}

export const useSidebarStore = create<SidebarStore>()(
  persist(
    (set, get) => ({
      sidebarMode: SIDEBAR_TREE_PANEL_ID,
      setSidebarMode: (mode) => set({ sidebarMode: mode }),

      sidebarVisible: true,
      setSidebarVisible: (visible) => set({ sidebarVisible: visible }),
      // A non-null snapshot means the shared controls are driving the drawer.
      desktopVisibility: null,
      setMobileLayout: (mobile) => {
        const { desktopVisibility, sidebarVisible } = get()
        if (mobile && desktopVisibility === null) {
          set({ desktopVisibility: sidebarVisible, sidebarVisible: false })
        } else if (!mobile && desktopVisibility !== null) {
          set({ desktopVisibility: null, sidebarVisible: desktopVisibility })
        }
      },

      sidebarWidth: DEFAULT_SIDEBAR_WIDTH,
      sidebarWidthCustomized: false,
      setSidebarWidth: (width) => {
        const clamped = Math.min(
          MAX_SIDEBAR_WIDTH,
          Math.max(MIN_SIDEBAR_WIDTH, width),
        )
        set({ sidebarWidth: clamped, sidebarWidthCustomized: true })
      },

      searchFocusRequestId: 0,
      requestSearchFocus: () =>
        set((state) => ({
          searchFocusRequestId: state.searchFocusRequestId + 1,
        })),
    }),
    {
      name: 'leafwiki-sidebar',
      storage: createJSONStorage(() => sidebarPreferences),
      partialize: (state) => ({
        sidebarVisible: state.desktopVisibility ?? state.sidebarVisible,
        sidebarMode: state.sidebarMode,
        sidebarWidth: state.sidebarWidth,
        sidebarWidthCustomized: state.sidebarWidthCustomized,
      }),
    },
  ),
)
