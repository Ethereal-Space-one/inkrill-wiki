import { useDialogsStore } from '@/stores/dialogs'

export function restoreUserActionFocus(trigger?: HTMLButtonElement) {
  return (event: Event) => {
    if (!trigger || useDialogsStore.getState().isAnyDialogOpen()) return
    // A rename, role change or deletion can remove the filtered row.
    const target = trigger.isConnected
      ? trigger
      : document.getElementById('user-list-filter')
    if (!target) return
    event.preventDefault()
    target.focus({ preventScroll: trigger.isConnected })
  }
}
