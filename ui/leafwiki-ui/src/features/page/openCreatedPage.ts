import type { Page } from '@/lib/api/pages'
import { normalizeWikiRoutePath } from '@/lib/wikiPath'
import { useConfigStore } from '@/stores/config'
import { useDialogsStore } from '@/stores/dialogs'
import { useTreeStore } from '@/stores/tree'
import type { NavigateFunction } from 'react-router'

// The parent may have moved while the dialog was open. Resolve the ID from
// the refreshed tree instead of reconstructing a path from the old preview.
export function openCreatedPage(
  page: Pick<Page, 'id' | 'path'>,
  instanceId: number,
  navigate: NavigateFunction,
) {
  const dialog = useDialogsStore.getState()
  if (!dialog.dialogType || dialog.instanceId !== instanceId) return
  const tree = useTreeStore.getState()
  const path = tree.getPathById(page.id) || page.path
  if (!path) return
  const target = tree.getPageByPath(path)
  if (target && target.id !== page.id) return
  // Close first so the dialog cannot flash back during the route change.
  dialog.closeDialog()
  const route = normalizeWikiRoutePath(path)
  navigate(useConfigStore.getState().enableInlineEditing ? route : '/e' + route)
}
