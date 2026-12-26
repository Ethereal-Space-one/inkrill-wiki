import { type Revision } from '@/lib/api/revisions'
import { DIALOG_RESTORE_REVISION_CONFIRMATION } from '@/lib/registries'
import { useDialogsStore } from '@/stores/dialogs'

export function confirmRestoreRevision(
  revision: Revision,
  currentSlug: string,
  assetCount?: number,
  returnFocus?: () => void,
): Promise<boolean | null> {
  return new Promise((resolve) => {
    useDialogsStore
      .getState()
      .openDialog(DIALOG_RESTORE_REVISION_CONFIRMATION, {
        revision,
        currentSlug,
        assetCount,
        returnFocus,
        onResolve: (confirmed: boolean | null) => {
          resolve(confirmed)
        },
      })
  })
}
