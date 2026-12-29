import type { CreationResult } from '@/lib/api/pages'
import { createNavigationVisitState } from '@/lib/navigationVisit'
import { normalizeWikiRoutePath } from '@/lib/wikiPath'
import { useConfigStore } from '@/stores/config'
import { useDialogsStore } from '@/stores/dialogs'
import { useTreeStore } from '@/stores/tree'
import type { NavigateFunction } from 'react-router'

// Resolve by ID again even for the delayed "Open" action. The original
// location may have changed or been reused by another document.
export function openCreatedPage(
  page: Pick<CreationResult, 'id' | 'path' | 'createdVersion'>,
  instanceId: number | null,
  navigate: NavigateFunction,
  focusBody = true,
) {
  const dialog = useDialogsStore.getState()
  if (instanceId === null) {
    if (dialog.dialogType) return false
  } else if (!dialog.dialogType || dialog.instanceId !== instanceId)
    return false
  const tree = useTreeStore.getState()
  const path = tree.getPathById(page.id) || (instanceId !== null && page.path)
  if (!path) return false
  const target = tree.getPageByPath(path)
  if (target && target.id !== page.id) return false

  // Close first so the dialog cannot flash back during the route change.
  if (instanceId !== null) dialog.closeDialog()
  const route = normalizeWikiRoutePath(path)
  if (useConfigStore.getState().enableInlineEditing) {
    navigate(route, {
      state: createNavigationVisitState(
        focusBody
          ? {
              leafwikiCreatedPageId: page.id,
              leafwikiCreatedPageVersion: page.createdVersion,
            }
          : undefined,
      ),
    })
  } else {
    navigate('/e' + route)
  }
  return true
}
