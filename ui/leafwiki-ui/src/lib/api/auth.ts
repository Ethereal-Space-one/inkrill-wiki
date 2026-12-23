import i18next from '@/lib/i18n'
import { useConfigStore } from '@/stores/config'
import { useSessionStore } from '@/stores/session'
import { API_BASE_URL } from '../config'
import { accountChanged, sessionGuard, withSessionLock } from './browserSession'
import { ApiLocalizedError, isApiLocalizedErrorResponse } from './errors'

const t = (key: string) => i18next.t(key, { ns: 'auth' })

export type AuthResponse = {
  accessTokenExpiresAt: number
  message: string
  user: {
    id: string
    username: string
    email: string
    role: 'admin' | 'editor' | 'viewer'
    totpEnabled: boolean
  }
}

// Returned by POST /api/auth/login instead of AuthResponse when the account
// has TOTP enabled: password was correct, but no cookies are set yet. Call
// completeTOTPLogin with loginChallengeToken and a TOTP or recovery code to
// finish logging in.
export type LoginChallenge = {
  requiresTotp: true
  loginChallengeToken: string
}

function isLoginChallenge(data: unknown): data is LoginChallenge {
  return (
    !!data &&
    typeof data === 'object' &&
    (data as { requiresTotp?: unknown }).requiresTotp === true
  )
}

const REFRESH_TIMEOUT_MS = 15000
const REFRESH_THRESHOLD_SECONDS = 60

export class ApiError extends Error {
  status: number

  constructor(message: string, status: number) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

function getCsrfTokenFromCookie(): string | null {
  if (typeof document === 'undefined') return null

  const hostMatch =
    document.cookie.match(/(?:^|;\s*)__Host-leafwiki_csrf=([^;]+)/) ??
    document.cookie.match(/(?:^|;\s*)leafwiki_csrf=([^;]+)/)

  if (!hostMatch) return null
  try {
    return decodeURIComponent(hostMatch[1])
  } catch {
    return hostMatch[1]
  }
}

async function readSession() {
  const res = await fetch(`${API_BASE_URL}/api/auth/me`, {
    credentials: 'include',
    cache: 'no-store',
    signal: AbortSignal.timeout(REFRESH_TIMEOUT_MS),
  })
  if (!res.ok) {
    throw new ApiError(`/api/auth/me returned ${res.status}`, res.status)
  }
  const user: AuthResponse['user'] | null = await res.json()
  return {
    user,
    accessTokenExpiresAt: Number(res.headers.get('X-Access-Token-Expires-At')),
  }
}

export async function fetchMe(
  requireSession = false,
): Promise<AuthResponse['user'] | null> {
  const state = await readSession()
  if (requireSession && !hasFreshAccessLifetime(state.accessTokenExpiresAt))
    return null
  return state.user
}

// Field-validation errors ({ error: 'validation_error', fields: [...] }) are
// re-thrown untouched so callers can surface per-field messages instead of
// the literal string "validation_error"; localized errors become
// ApiLocalizedError. Both are surfaced the same way by every request path.
function throwIfStructuredError(errorBody: unknown): void {
  if (
    errorBody &&
    typeof errorBody === 'object' &&
    (errorBody as { error?: unknown }).error === 'validation_error'
  ) {
    throw errorBody
  }
  if (isApiLocalizedErrorResponse(errorBody)) {
    throw new ApiLocalizedError(errorBody.error)
  }
}

// stringField returns errorBody[field] when it is a string (including "").
function stringField(
  errorBody: unknown,
  field: 'error' | 'message',
): string | undefined {
  if (!errorBody || typeof errorBody !== 'object') return undefined
  const value = (errorBody as Record<string, unknown>)[field]
  return typeof value === 'string' ? value : undefined
}

async function postLoginRequest<T>(
  path: string,
  body: object,
  signal?: AbortSignal,
): Promise<T> {
  const res = await fetch(`${API_BASE_URL}${path}`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    referrerPolicy: 'no-referrer',
    signal,
  })

  if (!res.ok) {
    let errorBody: unknown = null
    try {
      errorBody = await res.json()
    } catch {
      throw new Error(t('login.errorFallback'))
    }

    throwIfStructuredError(errorBody)

    const message = stringField(errorBody, 'error')
    if (message !== undefined) {
      throw new Error(message)
    }

    throw new Error(t('login.errorFallback'))
  }

  return (await res.json()) as T
}

function signIn<T extends AuthResponse | LoginChallenge>(
  path: string,
  input: object,
) {
  return withSessionLock(async () => {
    const data = await postLoginRequest<T>(path, input)
    if (!isLoginChallenge(data)) {
      accountChanged()
      useSessionStore.setState({
        user: data.user,
        accessTokenExpiresAt: data.accessTokenExpiresAt,
      })
    }
    return data
  })
}

export async function login(
  identifier: string,
  password: string,
): Promise<AuthResponse | LoginChallenge> {
  return signIn<AuthResponse | LoginChallenge>('/api/auth/login', {
    identifier,
    password,
  })
}

// completeTOTPLogin finishes a login handshake started by login() when the
// account has TOTP enabled: code is either a current TOTP code or an unused
// recovery code. Only on success are cookies set.
export async function completeTOTPLogin(
  loginChallengeToken: string,
  code: string,
): Promise<AuthResponse> {
  return signIn<AuthResponse>('/api/auth/login/totp', {
    loginChallengeToken,
    code,
  })
}

// requestPasswordReset always resolves (never throws for an unknown
// identifier) — the backend deliberately returns the same response either
// way, so the UI must not try to distinguish "sent" from "no such user".
export async function requestPasswordReset(identifier: string): Promise<void> {
  await postLoginRequest<{ message: string }>('/api/auth/password/forgot', {
    identifier,
  })
}

export type EmailLinkPreview = {
  username?: string
  role?: AuthResponse['user']['role']
}

export function previewEmailLink(
  token: string,
  mode: 'reset' | 'invite',
  signal: AbortSignal,
) {
  return postLoginRequest<EmailLinkPreview>(
    '/api/auth/email-link/preview',
    {
      token,
      purpose: mode === 'invite' ? 'invite' : 'password_reset',
    },
    signal,
  )
}

export type PasswordResetConfirmResponse = {
  user: AuthResponse['user']
}

// confirmPasswordReset does NOT log the user in — a reset revokes every
// existing session for the account (see the backend's
// ConfirmPasswordResetUseCase), so the frontend sends the user to the login
// page afterward instead of signing them in.
export async function confirmPasswordReset(
  token: string,
  newPassword: string,
): Promise<PasswordResetConfirmResponse> {
  const current = sessionGuard()
  const result = await postLoginRequest<PasswordResetConfirmResponse>(
    '/api/auth/password/reset',
    { token, newPassword },
  )
  // The server revoked sessions for this account. A stale local user would
  // redirect /login back into the wiki. Leave a newer or different session alone.
  if (current() && useSessionStore.getState().user?.id === result.user.id) {
    accountChanged()
    clearLocalSession()
  }
  return result
}

// acceptInvite sets the invited user's real password and, unlike
// confirmPasswordReset, logs them straight in — a freshly invited user has
// no prior session to worry about (see the backend's ConfirmInviteUseCase).
export async function acceptInvite(
  token: string,
  newPassword: string,
): Promise<AuthResponse> {
  return signIn<AuthResponse>('/api/auth/invite/accept', {
    token,
    newPassword,
  })
}

function clearLocalSession() {
  useSessionStore.setState({ user: null, accessTokenExpiresAt: null })
}

function rotateCookies() {
  return fetch(`${API_BASE_URL}/api/auth/refresh-token`, {
    method: 'POST',
    credentials: 'include',
    keepalive: true,
    signal: AbortSignal.timeout(REFRESH_TIMEOUT_MS),
  })
}

function sendLogout() {
  const headers = new Headers()
  const csrfToken = getCsrfTokenFromCookie()
  if (csrfToken) headers.set('X-CSRF-Token', csrfToken)
  return fetch(`${API_BASE_URL}/api/auth/logout`, {
    method: 'POST',
    credentials: 'include',
    headers,
    keepalive: true,
    signal: AbortSignal.timeout(REFRESH_TIMEOUT_MS),
  }).catch(() => null)
}

export async function logout() {
  const config = useConfigStore.getState()
  if (config.authDisabled) return
  if (config.httpRemoteUserEnabled) {
    await sendLogout()
    return
  }
  const check = accountGuard()
  const account = useSessionStore.getState().user?.id
  await withSessionLock(async () => {
    check()
    let res = await sendLogout()
    check()
    // Revoking an expired access cookie requires a fresh access / CSRF pair.
    // A failed attempt is not evidence of sign-out, even on the retry.
    if (res?.status === 401 && account && config.configLoadSucceeded) {
      const renewed = await rotateCookies()
      check()
      if (renewed.ok) {
        const data: AuthResponse = await renewed.json()
        check(data.user.id)
        useSessionStore.setState({
          user: data.user,
          accessTokenExpiresAt: data.accessTokenExpiresAt,
        })
        res = await sendLogout()
        check()
      } else if (renewed.status === 401 || renewed.status === 422) {
        const state = await readSession()
        check(state.user?.id)
        if (!state.user) {
          accountChanged()
          clearLocalSession()
          return
        }
      }
    }
    if (
      !res?.ok ||
      res.redirected ||
      !res.headers.get('Content-Type')?.includes('application/json')
    ) {
      throw new ApiError(t('userMenu.logoutFailed'), res?.status ?? 0)
    }
    accountChanged()
    clearLocalSession()
  })
}

function accountGuard() {
  const current = sessionGuard()
  const id = useSessionStore.getState().user?.id
  return (next?: string) => {
    if (
      !current() ||
      (id &&
        (useSessionStore.getState().user?.id !== id || (next && id !== next)))
    ) {
      throw new ApiError(t('apiErrors.unauthorized'), 403)
    }
  }
}

// fetchWithAuth sends an authenticated request and resolves the parsed JSON
// body (null when the response has none). T only types the result for the
// caller; the body is not validated at runtime.
export async function fetchWithAuth<T = unknown>(
  path: string,
  {
    onUploadProgress,
    ...options
  }: RequestInit & { onUploadProgress?: (percent: number) => void } = {},
  retry = true,
): Promise<T> {
  const store = useSessionStore.getState()
  const checkAccount = accountGuard()
  const config = useConfigStore.getState()
  const authDisabled = config.authDisabled
  const httpRemoteUserEnabled = config.httpRemoteUserEnabled
  const configLoadSucceeded = config.configLoadSucceeded

  const headers = new Headers(options.headers || {})
  if (!(options.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json')
  }

  const method = (options.method || 'GET').toUpperCase()
  let originalBody = options.body
  if (
    options.body &&
    typeof options.body === 'object' &&
    !(options.body instanceof FormData)
  ) {
    originalBody = JSON.stringify(options.body)
  }

  const doFetch = async (): Promise<Response> => {
    if (!authDisabled && !httpRemoteUserEnabled) checkAccount()
    if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') {
      const csrfToken = getCsrfTokenFromCookie()
      if (csrfToken) headers.set('X-CSRF-Token', csrfToken)
    }
    const url = `${API_BASE_URL}${path}`
    if (onUploadProgress && originalBody instanceof FormData) {
      return sendUpload(url, method, headers, originalBody, onUploadProgress)
    }
    return fetch(url, {
      ...options,
      credentials: 'include',
      headers,
      body: originalBody,
    })
  }

  async function renew() {
    checkAccount()
    try {
      await ensureRefresh()
      return true
    } catch (error) {
      // Unconfirmed mode may be a reverse proxy (#1407). A speculative
      // refresh failure there says nothing about the actual request.
      if (!configLoadSucceeded) return false
      checkAccount()
      // Expiry clears only this tab. An automatic /logout could revoke the
      // valid replacement another tab just obtained. Network errors, 429
      // and 5xx do not prove the account is gone.
      if (
        error instanceof ApiError &&
        (error.status === 401 || error.status === 422)
      ) {
        clearLocalSession()
        throw new ApiError(t('apiErrors.unauthorized'), 401)
      }
      throw error
    }
  }

  if (
    shouldRefreshBeforeRequest(
      store.user,
      store.accessTokenExpiresAt,
      authDisabled,
      httpRemoteUserEnabled,
    )
  ) {
    await renew()
  }
  let res = await doFetch()
  if (
    res.status === 401 &&
    retry &&
    !authDisabled &&
    !httpRemoteUserEnabled &&
    (await renew())
  ) {
    res = await doFetch()
  }
  if (!authDisabled && !httpRemoteUserEnabled) checkAccount()

  if (!res.ok) {
    const errorText = await res.text()
    let errorBody: unknown = null
    try {
      errorBody = errorText ? JSON.parse(errorText) : null
    } catch {
      throw new ApiError(errorText || t('apiErrors.requestFailed'), res.status)
    }

    throwIfStructuredError(errorBody)

    const message =
      stringField(errorBody, 'error') ?? stringField(errorBody, 'message')
    if (message !== undefined) {
      throw new ApiError(message, res.status)
    }

    throw new ApiError(t('apiErrors.requestFailed'), res.status)
  }

  try {
    return (await res.json()) as T
  } catch {
    return null as T
  }
}

function sendUpload(
  url: string,
  method: string,
  headers: Headers,
  body: FormData,
  onProgress: (percent: number) => void,
): Promise<Response> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest()
    request.open(method, url)
    request.withCredentials = true
    headers.forEach((value, name) => request.setRequestHeader(name, value))
    let lastPercent = 0
    request.upload.addEventListener(
      'progress',
      ({ lengthComputable, loaded, total }) => {
        if (!lengthComputable || total === 0) return
        const percent = Math.floor((loaded / total) * 100)
        if (percent === lastPercent) return
        lastPercent = percent
        onProgress(percent)
      },
    )
    request.onload = () => {
      resolve(
        new Response(request.responseText || null, { status: request.status }),
      )
    }
    request.onerror = request.onabort = () => {
      reject(new ApiError(t('apiErrors.requestFailed'), request.status))
    }
    onProgress(0)
    request.send(body)
  })
}

let pendingRefresh: Promise<void> | undefined

// A local expiry is only a hint about when to refresh, never proof of identity.
export function hasFreshAccessLifetime(expiresAt: number | null): boolean {
  return (
    expiresAt !== null &&
    expiresAt - Math.floor(Date.now() / 1000) > REFRESH_THRESHOLD_SECONDS
  )
}

function shouldRefreshBeforeRequest(
  user: AuthResponse['user'] | null,
  accessTokenExpiresAt: number | null,
  authDisabled: boolean,
  httpRemoteUserEnabled: boolean,
): boolean {
  if (authDisabled || httpRemoteUserEnabled || user === null) {
    return false
  }

  return !hasFreshAccessLifetime(accessTokenExpiresAt)
}

export function ensureRefresh(): Promise<void> {
  const { authDisabled, httpRemoteUserEnabled, configLoadSucceeded } =
    useConfigStore.getState()
  if (authDisabled || httpRemoteUserEnabled) return Promise.resolve()
  if (!pendingRefresh) {
    const check = accountGuard()
    pendingRefresh = withSessionLock(async () => {
      check()
      if (configLoadSucceeded) {
        const state = await readSession()
        check(state.user?.id)
        // Fresh cookies can come from initial API login or a different tab's
        // completed refresh. The header requires a live refresh session too.
        if (state.user && hasFreshAccessLifetime(state.accessTokenExpiresAt)) {
          useSessionStore.setState(state)
          return
        }
      }
      const res = await rotateCookies()
      check()
      if (!res.ok) {
        // A navigation can release a Web Lock while its keepalive response
        // is still in flight. Only accept an independently verified pair.
        if (res.status === 422 && configLoadSucceeded) {
          const state = await readSession()
          check(state.user?.id)
          if (state.user && state.accessTokenExpiresAt > 0) {
            useSessionStore.setState(state)
            return
          }
        }
        throw new ApiError(t('apiErrors.refreshFailed'), res.status)
      }
      const data: AuthResponse = await res.json()
      check(data.user.id)
      useSessionStore.setState({
        user: data.user,
        accessTokenExpiresAt: data.accessTokenExpiresAt,
      })
    }).finally(() => {
      pendingRefresh = undefined
    })
  }
  return pendingRefresh
}
