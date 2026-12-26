import { useDialogsStore } from '@/stores/dialogs'

export function restoreUserActionFocus(trigger?: HTMLButtonElement) {
  return (event: Event) => {
    if (!trigger?.isConnected || useDialogsStore.getState().isAnyDialogOpen())
      return
    event.preventDefault()
    trigger.focus({ preventScroll: true })
  }
}
