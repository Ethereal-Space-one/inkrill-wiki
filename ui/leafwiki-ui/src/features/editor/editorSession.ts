import { useSessionStore } from '@/stores/session'

export function activeEditorUser() {
  return useSessionStore.getState().user?.id ?? 'local'
}

function owner(raw: string | null) {
  return raw ? (JSON.parse(raw)?.state?.user?.id ?? 'local') : 'local'
}

// The session cookie is shared between tabs, but the in-memory store is not.
// Check storage immediately before a write as well as on the async event.
export function sessionMatches(userId: string) {
  if (userId !== activeEditorUser()) return false
  const key = useSessionStore.persist?.getOptions().name
  if (!key) return true
  try {
    return owner(localStorage.getItem(key)) === userId
  } catch {
    // Storage may be disabled. Cookie authentication still applies.
    return true
  }
}

export function watchEditorSession(userId: string, invalidate: () => void) {
  const key = useSessionStore.persist?.getOptions().name
  const onStorage = (event: StorageEvent) => {
    if (event.key !== key && event.key !== null) return
    try {
      if (owner(event.newValue) === userId) return
    } catch {
      // Close the stale editor if the new session cannot be identified.
    }
    invalidate()
  }
  window.addEventListener('storage', onStorage)
  return () => window.removeEventListener('storage', onStorage)
}
