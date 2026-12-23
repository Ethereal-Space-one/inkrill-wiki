import { useLayoutPortalsStore } from '@/stores/layoutPortals'
import { useSidebarStore } from '@/stores/sidebar'
import { useLayoutEffect } from 'react'

function setFocused(documentFocused: boolean) {
  useLayoutPortalsStore.setState({ documentFocused })
}

// Presentation only. Never persist panel preferences or remount the editor.
export function useDocumentFocus(visit: string, inline: boolean) {
  const focused = useLayoutPortalsStore((s) => s.documentFocused)
  useLayoutEffect(() => () => setFocused(false), [visit, inline])

  useLayoutEffect(() => {
    if (!focused) return
    const unsubscribe = useSidebarStore.subscribe((next, prev) => {
      if (
        next.sidebarVisible &&
        (!prev.sidebarVisible ||
          next.sidebarMode !== prev.sidebarMode ||
          next.searchFocusRequestId !== prev.searchFocusRequestId)
      )
        setFocused(false)
    })
    function escape(event: KeyboardEvent) {
      if (
        event.key !== 'Escape' ||
        event.isComposing ||
        event.keyCode === 229 ||
        event.defaultPrevented ||
        document.querySelector(
          '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], .inline-find',
        )
      )
        return
      setFocused(false)
    }
    window.addEventListener('keydown', escape)
    return () => {
      unsubscribe()
      window.removeEventListener('keydown', escape)
    }
  }, [focused])
  return { focused: inline && focused, setFocused }
}
