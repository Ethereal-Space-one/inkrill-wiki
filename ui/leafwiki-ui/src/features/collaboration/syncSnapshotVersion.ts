import { toWikiLookupPath } from '@/lib/wikiPath'
import { useTreeStore } from '@/stores/tree'
import type { Snapshot } from './session'

// The tree can already describe a completed move while the live connection
// still holds the previous path. Never attach that version to the new row.
export function syncSnapshotVersion(
  snapshot: Pick<Snapshot, 'id' | 'path' | 'pageVersion'>,
) {
  const tree = useTreeStore.getState()
  const node = tree.byId[snapshot.id]
  if (
    node &&
    node.version !== snapshot.pageVersion &&
    toWikiLookupPath(node.path) === toWikiLookupPath(snapshot.path)
  )
    tree.patchNodeVersion(node.id, snapshot.pageVersion)
}
