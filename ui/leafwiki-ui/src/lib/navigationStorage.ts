// These keys hold UI preferences and reading positions only. Zustand keeps
// navigation working in memory even when the browser refuses persistence.
// Never use this best-effort adapter for drafts or document writes.
function optionalStorage(getStorage: () => Storage) {
  return {
    getItem(key: string) {
      try {
        return getStorage().getItem(key)
      } catch {
        return null
      }
    },
    setItem(key: string, value: string) {
      try {
        getStorage().setItem(key, value)
      } catch {
        // Quota or privacy settings may prevent writing this preference.
      }
    },
    removeItem(key: string) {
      try {
        getStorage().removeItem(key)
      } catch {
        // Storage may have been disabled since the page was opened.
      }
    },
  }
}

export const sidebarPreferences = optionalStorage(() => localStorage)
export const readingPositions = optionalStorage(() => sessionStorage)
