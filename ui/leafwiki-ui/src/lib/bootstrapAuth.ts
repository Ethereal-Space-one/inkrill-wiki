import { useConfigStore } from '@/stores/config'
import { useSessionStore } from '@/stores/session'
import { useEffect, useState } from 'react'
import {
  ApiError,
  ensureRefresh,
  fetchMe,
  hasFreshAccessLifetime,
} from './api/auth'
import { sessionGuard, watchAccountChange } from './api/browserSession'

export function useBootstrapAuth(enabled = true) {
  // On a public site the first render can otherwise redirect a bookmarked
  // admin URL as anonymous before the cookie check has even started.
  const [settled, setSettled] = useState(false)
  const setUser = useSessionStore((s) => s.setUser)
  const setRefreshing = useSessionStore((s) => s.setRefreshing)
  const httpRemoteUserEnabled = useConfigStore((s) => s.httpRemoteUserEnabled)
  const configLoadSucceeded = useConfigStore((s) => s.configLoadSucceeded)

  useEffect(() => {
    if (!enabled || !configLoadSucceeded || httpRemoteUserEnabled) return
    return watchAccountChange(() => {
      useSessionStore.setState({ user: null, accessTokenExpiresAt: null })
    })
  }, [enabled, configLoadSucceeded, httpRemoteUserEnabled])

  useEffect(() => {
    if (!enabled) {
      setRefreshing(false)
      setSettled(false)
      return
    }
    let cancelled = false
    const current = sessionGuard()

    ;(async () => {
      setRefreshing(true)
      try {
        if (httpRemoteUserEnabled || !configLoadSucceeded) {
          // Proxy manages the session — resolve the current user via /api/auth/me.
          // Token refresh does not apply in this mode. Also used when the auth
          // mode isn't confirmed yet (config failed to load): /api/auth/me
          // works regardless of mode, so it's a safe way to check identity
          // without risking a wrong-mode refresh-token call.
          const user = await fetchMe()
          if (!cancelled) setUser(user)
        } else {
          // Reopening a page need not rotate a still-valid session cookie. A
          // second navigation could discard the rotating response. Always ask
          // the server who is signed in; the persisted expiry is only a hint.
          const expiry = useSessionStore.getState().accessTokenExpiresAt
          if (hasFreshAccessLifetime(expiry)) {
            const user = await fetchMe(true)
            if (cancelled || !current()) return
            if (user) {
              setUser(user)
              return
            }
            // The server explicitly returned anonymous. A later transient
            // refresh failure must not leave the cached identity active.
            setUser(null)
          }
          await ensureRefresh()
        }
      } catch (err) {
        // A temporary outage or rate limit does not revoke the account.
        const isAuthFailure =
          err instanceof ApiError && [401, 403, 422].includes(err.status)
        if (!cancelled && current() && isAuthFailure) setUser(null)
        console.debug('[bootstrapAuth] Auth bootstrap failed:', err)
      } finally {
        if (!cancelled) {
          setRefreshing(false)
          setSettled(true)
        }
      }
    })()

    return () => {
      cancelled = true
    }
  }, [
    setUser,
    setRefreshing,
    enabled,
    httpRemoteUserEnabled,
    configLoadSucceeded,
  ])
  return !enabled || settled
}
