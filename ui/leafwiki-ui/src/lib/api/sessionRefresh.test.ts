import '@/lib/i18n'
import { useConfigStore } from '@/stores/config'
import { useSessionStore } from '@/stores/session'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ensureRefresh, fetchWithAuth, logout } from './auth'

const editor = {
  id: 'alice',
  username: 'Alice',
  role: 'editor' as const,
  email: 'alice@example.org',
  totpEnabled: false,
}
const expiry = Math.floor(Date.now() / 1000) + 3600
const viewer = { ...editor, role: 'viewer' as const }
const replacement = { ...editor, id: 'bob', username: 'Bob' }

const session = (user = editor as typeof editor | typeof viewer) =>
  Response.json(user, {
    headers: { 'X-Access-Token-Expires-At': String(expiry) },
  })

beforeEach(() => {
  useConfigStore.setState({
    authDisabled: false,
    httpRemoteUserEnabled: false,
    configLoadSucceeded: true,
  })
  useSessionStore.setState({ user: editor, accessTokenExpiresAt: null })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('rotating browser session', () => {
  it('revalidates the live role instead of reusing a stale expiry or rotating the session', async () => {
    const fetch = vi.fn(async () => session(viewer))
    vi.stubGlobal('fetch', fetch)
    await ensureRefresh()
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(useSessionStore.getState().user?.role).toBe('viewer')
    expect(useSessionStore.getState().accessTokenExpiresAt).toBe(expiry)
  })

  it('shares one rotation among simultaneous requests and keeps it alive during navigation', async () => {
    let rotations = 0
    vi.stubGlobal(
      'fetch',
      vi.fn(async (path: string, init: RequestInit) => {
        if (path.endsWith('/me')) return Response.json(null)
        if (path.endsWith('/refresh-token')) {
          rotations++
          expect(init.keepalive).toBe(true)
          return Response.json({ accessTokenExpiresAt: expiry, user: editor })
        }
        return Response.json({ ok: true })
      }),
    )
    const result = await Promise.all([
      fetchWithAuth('/api/a'),
      fetchWithAuth('/api/b'),
      fetchWithAuth('/api/c'),
    ])
    expect(result).toEqual([{ ok: true }, { ok: true }, { ok: true }])
    expect(rotations).toBe(1)
  })

  it('checks the replacement pair inside the cross-tab lock before attempting a second rotation', async () => {
    const events: string[] = []
    vi.stubGlobal('navigator', {
      locks: {
        request: async (_: string, work: () => Promise<void>) => {
          events.push('lock')
          await work()
          events.push('release')
        },
      },
    })
    vi.stubGlobal(
      'fetch',
      vi.fn(async (path: string) => {
        events.push(path)
        return session()
      }),
    )
    await ensureRefresh()
    expect(events).toEqual(['lock', '/api/auth/me', 'release'])
  })

  it('can recover from a rotating response racing navigation only after validating both replacement cookies', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json(null))
      .mockResolvedValueOnce(Response.json({}, { status: 422 }))
      .mockResolvedValueOnce(session())
    vi.stubGlobal('fetch', fetch)
    await ensureRefresh()
    expect(useSessionStore.getState().accessTokenExpiresAt).toBe(expiry)
    expect(fetch.mock.calls.map(([path]) => path)).toEqual([
      '/api/auth/me',
      '/api/auth/refresh-token',
      '/api/auth/me',
    ])
  })

  it('does not trust a surviving access token after revocation', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (path: string) => {
        if (path.endsWith('/me')) return Response.json(editor)
        return Response.json({}, { status: 422 })
      }),
    )
    await expect(fetchWithAuth('/api/a')).rejects.toMatchObject({ status: 401 })
    expect(useSessionStore.getState().user).toBeNull()
  })

  it('does not retry an old write under another account or log the new account out', async () => {
    const fetch = vi.fn(async (path: string) => {
      if (path.endsWith('/me')) return Response.json(null)
      if (path.endsWith('/refresh-token')) {
        useSessionStore.setState({
          user: replacement,
          accessTokenExpiresAt: expiry,
        })
        return Response.json({ user: editor, accessTokenExpiresAt: expiry })
      }
      throw new Error('unexpected call')
    })
    vi.stubGlobal('fetch', fetch)
    await expect(
      fetchWithAuth('/api/page', { method: 'PUT', body: '{}' }),
    ).rejects.toMatchObject({ status: 403 })
    expect(useSessionStore.getState().user).toEqual(replacement)
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('does not adopt a different account returned by a new browser session', async () => {
    const fetch = vi.fn(async () => session(replacement))
    vi.stubGlobal('fetch', fetch)
    await expect(
      fetchWithAuth('/api/page', { method: 'PUT', body: '{}' }),
    ).rejects.toMatchObject({ status: 403 })
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(useSessionStore.getState().user?.id).not.toBe(replacement.id)
  })

  it('keeps the account and never logs out on transient renewal failures', async () => {
    const fetch = vi.fn(async (path: string) =>
      path.endsWith('/me')
        ? Response.json(null)
        : Response.json({}, { status: 503 }),
    )
    vi.stubGlobal('fetch', fetch)
    await expect(fetchWithAuth('/api/page')).rejects.toMatchObject({
      status: 503,
    })
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(useSessionStore.getState().user).toEqual(editor)
  })
  it('a stale tab cannot rewrite storage, send a request or revoke the replacement account', async () => {
    const key = 'inkrill:session::generation'
    const old = localStorage.getItem(key)
    const owner = useSessionStore.persist.getOptions().name
    if (!owner) throw new Error('Missing session storage key')
    const saved = JSON.stringify({
      state: { user: replacement, accessTokenExpiresAt: expiry },
    })
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    try {
      localStorage.setItem(key, 'another-login')
      localStorage.setItem(owner, saved)
      useSessionStore.getState().setRefreshing(false)
      expect(localStorage.getItem(owner)).toBe(saved)
      await expect(
        fetchWithAuth('/api/page', { method: 'PUT', body: '{}' }),
      ).rejects.toMatchObject({ status: 403 })
      await expect(logout()).rejects.toMatchObject({ status: 403 })
      expect(fetch).not.toHaveBeenCalled()
    } finally {
      if (old === null) localStorage.removeItem(key)
      else localStorage.setItem(key, old)
    }
  })
  it.each([
    new Response('Sign in', { headers: { 'Content-Type': 'text/html' } }),
    Response.json({}, { status: 403 }),
    Response.json({}, { status: 503 }),
  ])(
    'does not clear identity on an unconfirmed logout ($status)',
    async (response) => {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response))
      await expect(logout()).rejects.toThrow()
      expect(useSessionStore.getState().user).toEqual(editor)
    },
  )

  it('only clears an expired session after confirming there is no user', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json({}, { status: 401 }))
      .mockResolvedValueOnce(Response.json({}, { status: 422 }))
      .mockResolvedValueOnce(Response.json(null))
    vi.stubGlobal('fetch', fetch)
    await logout()
    expect(fetch).toHaveBeenLastCalledWith('/api/auth/me', expect.anything())
    expect(useSessionStore.getState().user).toBeNull()
  })

  it('never retries logout against a replacement account', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json({}, { status: 401 }))
      .mockResolvedValueOnce(
        Response.json({ user: replacement, accessTokenExpiresAt: expiry }),
      )
    vi.stubGlobal('fetch', fetch)
    await expect(logout()).rejects.toMatchObject({ status: 403 })
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(useSessionStore.getState().user).toEqual(editor)
  })

  it('explicit logout with expired access revokes the surviving refresh cookie', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json({}, { status: 401 }))
      .mockResolvedValueOnce(
        Response.json({ user: editor, accessTokenExpiresAt: expiry }),
      )
      .mockResolvedValueOnce(Response.json({}))
    vi.stubGlobal('fetch', fetch)
    await logout()
    expect(fetch.mock.calls.map(([path]) => path)).toEqual([
      '/api/auth/logout',
      '/api/auth/refresh-token',
      '/api/auth/logout',
    ])
    expect(useSessionStore.getState().user).toBeNull()
  })
})
