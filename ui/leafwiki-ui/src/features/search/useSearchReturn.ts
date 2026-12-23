import { sessionGuard } from '@/lib/api/browserSession'
import { type SearchResultItem } from '@/lib/api/search'
import { SIDEBAR_SEARCH_PANEL_ID } from '@/lib/registries'
import { useSidebarStore } from '@/stores/sidebar'
import { type MouseEvent, type RefObject, useEffect, useRef } from 'react'
import { useLocation, useNavigationType } from 'react-router'

type ReturnTarget = {
  id: string
  scrollTop: number
  current: () => boolean
}

// The URL owns filters and pagination. Keep the selected card and scroll
// position local to this tab and history entry, including repeated queries.
export function useSearchReturn(
  active: boolean,
  input: RefObject<HTMLInputElement | null>,
  cards: RefObject<(HTMLAnchorElement | null)[]>,
  results: SearchResultItem[] | undefined,
) {
  const { key, state } = useLocation()
  const origin = useRef<string | undefined>(undefined)
  const action = useNavigationType()
  const visits = useRef(new Map<string, ReturnTarget>())
  const pending = useRef<ReturnTarget | null>(null)
  const requestFocus = useSidebarStore((s) => s.searchFocusRequestId)

  useEffect(() => {
    // A plain link followed by Back, or Forward to another result, is
    // not a return to this list. Editing filters replaces the current URL.
    const from = origin.current
    if (action !== 'REPLACE') origin.current = state?.searchOriginKey
    if (action !== 'POP' || from !== key) return
    const target = visits.current.get(key)
    if (!target?.current()) return
    pending.current = target
    const sidebar = useSidebarStore.getState()
    if (sidebar.sidebarMode !== SIDEBAR_SEARCH_PANEL_ID)
      sidebar.setSidebarMode(SIDEBAR_SEARCH_PANEL_ID)
    if (!sidebar.sidebarVisible) sidebar.setSidebarVisible(true)

    // A delayed reply must not take focus back after a new interaction.
    const cancel = () => {
      pending.current = null
    }
    window.addEventListener('pointerdown', cancel, true)
    window.addEventListener('keydown', cancel, true)
    return () => {
      cancel()
      window.removeEventListener('pointerdown', cancel, true)
      window.removeEventListener('keydown', cancel, true)
    }
  }, [action, key, state])

  useEffect(() => {
    if (active && !pending.current) input.current?.focus()
  }, [active, input, requestFocus])

  useEffect(() => {
    const target = pending.current
    if (!target || !active || !results) return
    pending.current = null
    if (!target.current()) return
    const index = results.findIndex((item) => item.page_id === target.id)
    const card = cards.current[index]
    if (!card) {
      // A deletion or reindex may have removed the original item.
      input.current?.focus()
      return
    }
    const panel = card.closest('.custom-scrollbar')
    if (panel) panel.scrollTop = target.scrollTop
    card.focus({ preventScroll: true })
    card.scrollIntoView({ block: 'nearest' })
  }, [active, input, cards, results, key])

  return (event: MouseEvent<HTMLAnchorElement>, id: string) => {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.ctrlKey ||
      event.altKey ||
      event.metaKey ||
      event.shiftKey
    )
      return
    const entries = visits.current
    if (entries.size >= 32) entries.delete(entries.keys().next().value!)
    entries.set(key, {
      id,
      scrollTop:
        event.currentTarget.closest('.custom-scrollbar')?.scrollTop ?? 0,
      current: sessionGuard(),
    })
  }
}
