// Router paths have no deployment prefix. Never pass an authority, a login
// loop, or a path that changes its meaning when decoded to the router.
export function loginTarget(value: unknown): string {
  if (
    typeof value !== 'string' ||
    !value.startsWith('/') ||
    /[\p{Cc}\\]/u.test(value)
  )
    return '/'
  try {
    const path = decodeURIComponent(value.split(/[?#]/, 1)[0])
    if (
      path.startsWith('//') ||
      /[\p{Cc}\\]/u.test(path) ||
      path.split('/').some((part) => part === '.' || part === '..') ||
      /^\/(login|forgot-password|accept-invite|reset-password)\/*$/i.test(path)
    )
      return '/'
    return value
  } catch {
    return '/'
  }
}
