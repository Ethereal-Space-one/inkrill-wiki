/**
 * The zustand store and logic for design mode (light/dark).
 * It contains the state and actions to toggle between light and dark modes and also manages persistence.
 * per default if no mode is set, the system preference is used.
 */

import { BASE_PATH } from '@/lib/config'
import { create } from 'zustand'

type Mode = 'light' | 'dark' | 'system'

type DesignModeStore = {
  mode: Mode
  storageKey: string
  loadMode: (userId: string | null) => void
  setMode: (mode: Mode) => void
}

function keyFor(userId: string | null) {
  return `design-mode:${encodeURIComponent(BASE_PATH)}:${userId === null ? 'guest' : 'user:' + userId}`
}

function readMode(key: string): Mode {
  try {
    // Preserve the old browser default as a read-only fallback on upgrade.
    const stored =
      localStorage.getItem(key) ?? localStorage.getItem('design-mode')
    if (stored === 'light' || stored === 'dark') return stored
  } catch {
    // Storage can be unavailable in a restricted browsing context.
  }
  return 'system'
}

export const useDesignModeStore = create<DesignModeStore>((set, get) => ({
  storageKey: keyFor(null),
  mode: readMode(keyFor(null)),
  loadMode: (userId) => {
    const storageKey = keyFor(userId)
    set({ storageKey, mode: readMode(storageKey) })
  },

  setMode: (mode) => {
    try {
      localStorage.setItem(get().storageKey, mode)
    } catch {
      // Keep the current session usable when the browser is out of space.
    }
    set({ mode })
  },
}))
