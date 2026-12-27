import { useDialogsStore } from '@/stores/dialogs'

export function restoreKeyActionFocus(id?: string) {
  return (event: Event) => {
    if (useDialogsStore.getState().isAnyDialogOpen()) return
    // A successful revoke can remove the row before the list refreshes.
    // The create button is also absent if key owners failed to load.
    const target =
      (id && document.getElementById('key-action-' + id)) ||
      document.getElementById('key-create') ||
      document.getElementById('key-heading')
    if (!target) return
    event.preventDefault()
    target.focus()
  }
}
