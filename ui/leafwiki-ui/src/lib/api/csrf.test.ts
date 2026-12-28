import { useConfigStore } from '@/stores/config'
import { useSessionStore } from '@/stores/session'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ensureRefresh, fetchWithAuth, login, logout } from './auth'
import { getConfig } from './config'
import { clearCsrfToken, csrfToken, rememberCsrfToken } from './csrf'

const session = {
  user: { id: 'tester', username: 'tester' },
  accessTokenExpiresAt: Math.floor(Date.now() / 1000) + 600,
}

function reply(token: string, body: unknown = {}) {
  return Response.json(body, { headers: { 'X-CSRF-Token': token } })
}

beforeEach(() => {
  useSessionStore.setState({ user: null, accessTokenExpiresAt: null })
  useConfigStore.setState({
    authDisabled: false,
    httpRemoteUserEnabled: false,
    configLoadSucceeded: false,
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  clearCsrfToken()
  document.cookie = 'leafwiki_csrf=; Max-Age=0'
})

it('uses the config token for writes when Safari hides cookies, never for reads', async () => {
  const fetchMock = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(reply('first'))
    .mockResolvedValueOnce(reply('unrelated'))
    .mockResolvedValueOnce(Response.json({}))
  vi.stubGlobal('fetch', fetchMock)
  await getConfig()
  await fetchWithAuth('/api/pages')
  await fetchWithAuth('/api/pages', { method: 'PUT', body: '{}' })
  const [config, read, write] = fetchMock.mock.calls
  expect(config[1]?.cache).toBe('no-store')
  expect(new Headers(read[1]?.headers).has('X-CSRF-Token')).toBe(false)
  expect(new Headers(write[1]?.headers).get('X-CSRF-Token')).toBe('first')
})

it('prefers the current cookie and ignores errors and redirects', () => {
  rememberCsrfToken(reply('first'))
  rememberCsrfToken(
    new Response('', {
      status: 403,
      headers: { 'X-CSRF-Token': 'invalid' },
    }),
  )
  const redirected = reply('other')
  Object.defineProperty(redirected, 'redirected', { value: true })
  rememberCsrfToken(redirected)
  expect(csrfToken()).toBe('first')
  document.cookie = 'leafwiki_csrf=current'
  expect(csrfToken()).toBe('current')
})

it('tracks login and refresh tokens, then forgets the fallback on logout', async () => {
  const fetchMock = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(reply('login', session))
    .mockResolvedValueOnce(reply('renewed', session))
    .mockResolvedValueOnce(Response.json({}))
  vi.stubGlobal('fetch', fetchMock)
  await login('tester', 'test-password')
  expect(csrfToken()).toBe('login')
  await ensureRefresh()
  expect(csrfToken()).toBe('renewed')
  await logout()
  const headers = new Headers(fetchMock.mock.calls[2][1]?.headers)
  expect(headers.get('X-CSRF-Token')).toBe('renewed')
  expect(csrfToken()).toBeNull()
})

it.each(['logout', 'switch', 'refresh'] as const)(
  'ignores a config response from before %s',
  async (change) => {
    let finish!: (value: Response) => void
    const pending = new Promise<Response>((resolve) => {
      finish = resolve
    })
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(reply('first', session))
      .mockReturnValueOnce(pending)
    vi.stubGlobal('fetch', fetchMock)
    await login('tester', 'test-password')
    const loading = getConfig()
    if (change === 'refresh') {
      fetchMock.mockResolvedValueOnce(reply('current', session))
      await ensureRefresh()
    } else {
      fetchMock.mockResolvedValueOnce(Response.json({}))
      await logout()
      if (change === 'switch') {
        fetchMock.mockResolvedValueOnce(
          reply('current', { ...session, user: { id: 'other' } }),
        )
        await login('other', 'test-password')
      }
    }
    finish(reply('first'))
    await loading
    expect(csrfToken()).toBe(change === 'logout' ? null : 'current')
  },
)

it('does not adopt the token of a rejected account refresh', async () => {
  const fetchMock = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(reply('first', session))
    .mockResolvedValueOnce(
      reply('other', { ...session, user: { id: 'other' } }),
    )
  vi.stubGlobal('fetch', fetchMock)
  await login('tester', 'test-password')
  await expect(ensureRefresh()).rejects.toMatchObject({ status: 403 })
  expect(csrfToken()).toBe('first')
})
