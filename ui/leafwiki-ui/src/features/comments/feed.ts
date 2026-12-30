import { useCallback, useEffect, useRef, useState } from 'react'
import type { Inbox } from './types'
import { ApiError, fetchWithAuth } from '@/lib/api/auth'
import { sessionMatches } from '../editor/editorSession'

export function failureKey(error: unknown) {
  if (error instanceof ApiError) {
    if (error.status === 401 || error.status === 403) return 'discussion.denied'
    if (error.status === 404) return 'discussion.missing'
    if (error.status === 400) return 'discussion.invalid'
    if (error.status === 409) return 'discussion.stale'
  }
  return 'discussion.failure'
}

export async function commentRequest<T>(
  userId: string,
  path: string,
  options: RequestInit = {},
) {
  if (!sessionMatches(userId)) throw new ApiError('account', 403)
  const data = await fetchWithAuth<T>(path, {
    cache: 'no-store',
    signal: AbortSignal.timeout(15000),
    ...options,
  })
  if (!sessionMatches(userId)) throw new ApiError('account', 403)
  return data
}

// The owner is keyed by page and account. Ignore reads overtaken by a write,
// a later refresh or unmount. Never let a background refresh reset a draft.
export function useFeed<T extends { userId: string }>(
  userId: string,
  load: () => Promise<T>,
  interval: number,
  enabled = true,
) {
  const [data, setData] = useState<T>()
  const [error, setError] = useState<ReturnType<typeof failureKey>>()
  const serial = useRef(0)
  const apply = useCallback(
    (next: T) => {
      ++serial.current
      if (next.userId !== userId || !sessionMatches(userId)) {
        setData(undefined)
        setError('discussion.denied')
        return
      }
      setData(next)
      setError(undefined)
    },
    [userId],
  )
  const refresh = useCallback(async () => {
    if (!enabled) return
    const n = ++serial.current
    try {
      const result = await load()
      if (serial.current === n) apply(result)
    } catch (e) {
      if (serial.current !== n) return
      const reason = failureKey(e)
      if (reason === 'discussion.denied' || reason === 'discussion.missing')
        setData(undefined)
      setError(reason)
    }
  }, [apply, load, enabled])
  useEffect(() => {
    if (!enabled) return
    let running = false
    let disposed = false
    let timer: number | undefined
    const sync = async () => {
      if (running || disposed) return
      running = true
      clearTimeout(timer)
      if (!document.hidden) await refresh()
      running = false
      if (!disposed) timer = window.setTimeout(sync, interval)
    }
    void sync()
    window.addEventListener('focus', sync)
    document.addEventListener('visibilitychange', sync)
    return () => {
      disposed = true
      serial.current += 1
      clearTimeout(timer)
      window.removeEventListener('focus', sync)
      document.removeEventListener('visibilitychange', sync)
    }
  }, [refresh, interval, enabled])
  return { data: enabled ? data : undefined, error, refresh, apply }
}

export const inboxPath = '/api/comment-notifications'
export const inboxChanged = 'inkrill:inbox-changed'
export function markNotices(userId: string, ids: string[]) {
  return commentRequest<Inbox>(userId, inboxPath + '/read', {
    method: 'PUT',
    body: JSON.stringify({ userId, ids }),
  })
}
