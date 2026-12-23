import { useDialogsStore } from '@/stores/dialogs'
import { useRef } from 'react'

// The attachment list and document open a shared dialog without a Radix
// trigger. Return to the original control without moving the reading position.
export function usePreviewFocus() {
  const origin = useRef<HTMLElement | null>(null)
  return {
    onOpenAutoFocus() {
      const active = document.activeElement
      origin.current =
        active instanceof HTMLElement && active !== document.body
          ? active
          : null
    },
    onCloseAutoFocus(event: Event) {
      const control = origin.current
      origin.current = null
      if (!control?.isConnected || useDialogsStore.getState().isAnyDialogOpen())
        return
      event.preventDefault()
      control.focus({ preventScroll: true })
    },
  }
}
