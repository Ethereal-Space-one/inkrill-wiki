import { withBasePath } from '@/lib/routePath'
import { useSessionStore } from '@/stores/session'

const storageKey = 'inkrill.restoreLoginNotice'

type RestoreLoginNotice =
  | { outcome: 'completed'; indexingIncomplete?: boolean }
  | { outcome: 'unconfirmed' }
  | { outcome: 'failed'; detail: string }

export function signInAfterRestore(notice: RestoreLoginNotice) {
  try {
    sessionStorage.setItem(storageKey, JSON.stringify(notice))
  } catch {
    // Sign-in must still work when the browser blocks storage.
  }
  useSessionStore.setState({ user: null, accessTokenExpiresAt: null })
  window.location.replace(withBasePath('/login'))
}

export function readRestoreLoginNotice(): RestoreLoginNotice | null {
  try {
    const raw = sessionStorage.getItem(storageKey)
    if (!raw) return null
    const notice = JSON.parse(raw) as Partial<RestoreLoginNotice> | null
    if (notice?.outcome === 'completed') {
      return {
        outcome: notice.outcome,
        indexingIncomplete: notice.indexingIncomplete === true,
      }
    }
    if (notice?.outcome === 'unconfirmed') {
      return { outcome: notice.outcome }
    }
    if (notice?.outcome === 'failed' && typeof notice.detail === 'string') {
      return { outcome: notice.outcome, detail: notice.detail }
    }
  } catch {
    // A missing or invalid notice does not affect sign-in.
  }
  return null
}

export function removeRestoreLoginNotice() {
  try {
    sessionStorage.removeItem(storageKey)
  } catch {
    // The warning is informational and the user can always sign in.
  }
}
