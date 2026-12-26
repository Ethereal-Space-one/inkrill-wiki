import { useSidebarStore } from '@/stores/sidebar'
import { useEffectEvent, useLayoutEffect, useRef } from 'react'
import { useLocation } from 'react-router'

export function useAutoCloseSidebarOnMobile(isMobile: boolean) {
  const location = useLocation()
  const previous = useRef(location)
  const printing = useRef(false)
  const setMobileLayout = useSidebarStore((s) => s.setMobileLayout)
  const restoreLayout = useEffectEvent(() => setMobileLayout(isMobile))

  // Print preview can briefly cross the mobile breakpoint. Keep the user's
  // current drawer or pane until the normal viewport is restored.
  useLayoutEffect(() => {
    let frame: number | undefined
    const beforePrint = () => {
      if (frame !== undefined) cancelAnimationFrame(frame)
      printing.current = true
    }
    const afterPrint = () => {
      if (frame !== undefined) cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        printing.current = false
        restoreLayout()
      })
    }
    window.addEventListener('beforeprint', beforePrint)
    window.addEventListener('afterprint', afterPrint)
    return () => {
      window.removeEventListener('beforeprint', beforePrint)
      window.removeEventListener('afterprint', afterPrint)
      if (frame !== undefined) cancelAnimationFrame(frame)
      // Layouts can remount on login or when changing route groups.
      setMobileLayout(false)
    }
  }, [setMobileLayout])

  useLayoutEffect(() => {
    if (!printing.current) setMobileLayout(isMobile)
  }, [isMobile, setMobileLayout])

  useLayoutEffect(() => {
    const last = previous.current
    previous.current = location
    if (!isMobile || printing.current) return
    // Search filters also update the URL. Close only for navigation, including
    // a search result that jumps to a match inside the current article.
    const pickedPage =
      (location.state?.searchResult === true ||
        location.state?.treeNavigation === true) &&
      location.key !== last.key
    if (last.pathname !== location.pathname || pickedPage) {
      useSidebarStore.getState().setSidebarVisible(false)
    }
  }, [location, isMobile])
}
