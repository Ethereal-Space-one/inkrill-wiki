// Records the current route into useLastWikiLocationStore whenever the app is
// not on a Settings page. Mounted once from AppLayout, which stays mounted
// across view/edit/history/settings navigations, so by the time SettingsLayout
// reads the store it holds the location the user came from.

import { useLastWikiLocationStore } from '@/stores/lastWikiLocation'
import { useAppMode } from '@/lib/useAppMode'
import { useEffect } from 'react'
import { useLocation } from 'react-router'

export function useTrackLastWikiLocation() {
  const location = useLocation()
  const inSettings = useAppMode() === 'settings'
  const setLocation = useLastWikiLocationStore((s) => s.setLocation)

  useEffect(() => {
    if (inSettings) return
    setLocation({
      pathname: location.pathname,
      search: location.search,
      hash: location.hash,
      state: location.state,
    })
  }, [
    inSettings,
    location.pathname,
    location.search,
    location.hash,
    location.state,
    setLocation,
  ])
}
