// Safari can send the CSRF cookie with requests while hiding it from
// document.cookie on IPv6 hosts. The server also returns the same token
// when issuing cookies. Keep that fallback in this document's memory only.
let issuedToken: string | null = null

let authRevision = 0

function issued(response: Response) {
  if (!response.ok || response.redirected) return null
  return response.headers?.get('X-CSRF-Token')
}

export function rememberCsrfToken(response: Response) {
  const token = issued(response)
  if (token) {
    authRevision++
    issuedToken = token
  }
}

// A config request (e.g. from the permalink dialog) can finish after
// login, refresh or logout. Never replace a newer session's fallback.
export function configTokenReceiver() {
  const revision = authRevision
  return (response: Response) => {
    if (revision !== authRevision) return
    const token = issued(response)
    if (token) issuedToken = token
  }
}

export function clearCsrfToken() {
  authRevision++
  issuedToken = null
}

export function csrfToken(): string | null {
  if (typeof document === 'undefined') return null

  const cookies = document.cookie
  const match =
    cookies.match(/(?:^|;\s*)__Host-leafwiki_csrf=([^;]+)/) ??
    cookies.match(/(?:^|;\s*)leafwiki_csrf=([^;]+)/)

  if (!match) return issuedToken
  try {
    return decodeURIComponent(match[1])
  } catch {
    return match[1]
  }
}
