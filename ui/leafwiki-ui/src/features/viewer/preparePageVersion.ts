import { useTreeStore } from '@/stores/tree'
import { useViewerStore } from './viewer'

// The tree row may still hold the version it had when the menu opened.
// Read the index after autosave, without updating the editor from the tree.
export async function preparePageVersion(id: string, version: string) {
  const prepare = useViewerStore.getState().beforePageAction
  if (prepare && !(await prepare(id))) return
  return useTreeStore.getState().byId[id]?.version ?? version
}

// Pinning or renaming can change the file version without changing its body.
// Refresh a clean session before the next keystroke starts another autosave.
export function refreshPageMetadata(id: string) {
  const tools = useViewerStore.getState().documentTools
  if (tools?.id === id) tools.refreshMetadata()
}
