// useAppMode returns the current application mode.
import { isUnderRouteSegment } from '@/lib/routePath'
import { matchPath, useLocation } from 'react-router'

export type AppMode = 'edit' | 'history' | 'view' | 'dialog' | 'settings'

// based on the current route it will return the app mode
export function useAppMode(): AppMode {
  // React Router already removed the basename, even if it is "/settings".
  const { pathname } = useLocation()

  if (pathname.startsWith('/e/')) {
    return 'edit'
  }

  if (isUnderRouteSegment(pathname, 'history')) {
    return 'history'
  }

  if (matchPath('/settings/*', pathname)) {
    return 'settings'
  }

  return 'view'
}
