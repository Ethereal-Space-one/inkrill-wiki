import * as authAPI from '@/lib/api/auth'
import { isCurrentSession } from '@/lib/api/browserSession'
import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'

type UserInfo = {
  id: string
  username: string
  email: string
  role: 'admin' | 'editor' | 'viewer'
  totpEnabled: boolean
}

// Unix timestamp in seconds, matching the backend's use of time.Now().Unix().
type UnixTimestampSeconds = number

type SessionState = {
  isRefreshing: boolean
  accessTokenExpiresAt: UnixTimestampSeconds | null
  user: UserInfo | null
  setAccessTokenExpiresAt: (value: UnixTimestampSeconds | null) => void
  setUser: (user: UserInfo | null) => void
  setRefreshing: (value: boolean) => void
  logout: () => Promise<void>
}

export const useSessionStore = create<SessionState>()(
  persist(
    (set) => ({
      user: null,
      isRefreshing: false,
      accessTokenExpiresAt: null,
      setAccessTokenExpiresAt: (value) => set({ accessTokenExpiresAt: value }),
      setRefreshing: (value) => set({ isRefreshing: value }),
      setUser: (user) => set({ user }),
      logout: async () => authAPI.logout(),
    }),
    {
      name: 'session-storage',
      storage: createJSONStorage(() => ({
        getItem: (key) => {
          try {
            return localStorage.getItem(key)
          } catch {
            return null
          }
        },
        removeItem: (key) => localStorage.removeItem(key),
        // Zustand persists even when only isRefreshing changes. A stale tab
        // must never write the previous owner over a newer login.
        setItem: (key, value) => {
          if (!isCurrentSession()) return
          try {
            localStorage.setItem(key, value)
          } catch {
            // Keep the server-confirmed identity in memory even when the
            // browser blocks persistence or has run out of space.
          }
        },
      })),
      partialize: (state) => ({
        accessTokenExpiresAt: state.accessTokenExpiresAt,
        user: state.user,
      }),
    },
  ),
)
