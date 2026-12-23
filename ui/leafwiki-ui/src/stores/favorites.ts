// stores/favorites.ts
// A logged-in user's private set of favorited pages. Unlike Pinned Pages
// (global, part of the tree), this is per-user server truth fetched once via
// GET /api/favorites and never persisted to localStorage — it must be
// re-fetched per session and cleared on logout so a second user on the same
// browser never sees the first user's favorites. App.tsx owns calling
// loadFavorites()/clearFavorites() as the session's logged-in state changes.

import {
  addFavorite as addFavoriteAPI,
  getFavorites,
  removeFavorite as removeFavoriteAPI,
} from '@/lib/api/favorites'
import { create } from 'zustand'
import { useSessionStore } from './session'

type FavoritesStore = {
  favoritePageIds: Set<string>
  loaded: boolean
  loadFavorites: () => Promise<void>
  addFavorite: (pageId: string) => Promise<void>
  removeFavorite: (pageId: string) => Promise<void>
  clearFavorites: () => void
}

let generation = 0
const writes = new Map<string, symbol>()

// Roll back only the affected page. A later toggle on this page or an
// account change invalidates the write without reverting other favorites.
async function toggle(pageId: string, add: boolean) {
  const ticket = Symbol()
  writes.set(pageId, ticket)
  const update = (include: boolean) =>
    useFavoritesStore.setState((state) => {
      const favoritePageIds = new Set(state.favoritePageIds)
      if (include) favoritePageIds.add(pageId)
      else favoritePageIds.delete(pageId)
      return { favoritePageIds }
    })
  const previous = useFavoritesStore.getState().favoritePageIds.has(pageId)
  update(add)
  try {
    await (add ? addFavoriteAPI : removeFavoriteAPI)(pageId)
  } catch (error) {
    if (writes.get(pageId) === ticket) update(previous)
    throw error
  } finally {
    if (writes.get(pageId) === ticket) writes.delete(pageId)
  }
}

export const useFavoritesStore = create<FavoritesStore>()((set) => ({
  favoritePageIds: new Set(),
  loaded: false,
  loadFavorites: async () => {
    const request = ++generation
    try {
      const pages = await getFavorites()
      if (request !== generation) return
      set({ favoritePageIds: new Set(pages.map((p) => p.id)), loaded: true })
    } catch (err) {
      console.warn('Failed to load favorites:', err)
    }
  },
  addFavorite: (pageId) => toggle(pageId, true),
  removeFavorite: (pageId) => toggle(pageId, false),
  clearFavorites: () => {
    generation++
    writes.clear()
    set({ favoritePageIds: new Set(), loaded: false })
  },
}))

// A direct account switch can precede the effect in App that loads the new
// favorites. Hide the old IDs immediately and invalidate outstanding reads.
useSessionStore.subscribe((current, previous) => {
  if (current.user?.id !== previous.user?.id)
    useFavoritesStore.getState().clearFavorites()
})
