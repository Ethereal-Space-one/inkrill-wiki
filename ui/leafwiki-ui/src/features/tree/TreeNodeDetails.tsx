import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import type { PageNode } from '@/lib/api/pages'
import { useTreeStore } from '@/stores/tree'
import { Info } from 'lucide-react'
import { useTranslation } from 'react-i18next'

// Only subscribe to ancestor names when the hint or menu is actually open.
// A parent's title can change without changing the child's slug.
function TreeNodePath({ node }: { node: PageNode }) {
  const ancestors = useTreeStore((s) =>
    s
      .getAncestors(node.id)
      .filter((id) => id !== 'root')
      .map((id) => s.byId[id]?.title)
      .filter(Boolean)
      .join(' / '),
  )
  return (
    <>
      {ancestors && <span>{ancestors}</span>}
      <span dir="auto">/{node.path}</span>
    </>
  )
}

export function TreeNodeDetails({ node }: { node: PageNode }) {
  const { t } = useTranslation('viewer')
  return (
    <div className="tree-node__details">
      <strong dir="auto">{node.title || t('treeActions.untitledPage')}</strong>
      <TreeNodePath node={node} />
    </div>
  )
}

// Anonymous readers have no row menu. On touch devices they still need a
// way to inspect an abbreviated title without first leaving their document.
export function TreeNodeInfo({ node }: { node: PageNode }) {
  const { t } = useTranslation('viewer')
  const title = node.title || t('treeActions.untitledPage')
  return (
    <Dialog>
      <DialogTrigger asChild>
        <button
          type="button"
          className="btn-treeview"
          data-testid="tree-view-action-button-details"
          aria-label={t('treeActions.showDetails', { title })}
        >
          <Info size={16} aria-hidden="true" />
        </button>
      </DialogTrigger>
      <DialogContent
        className="max-h-[80dvh] w-[min(90vw,24rem)] gap-2 overflow-auto rounded-2xl"
        data-testid={`tree-node-details-${node.id}`}
      >
        <DialogTitle className="me-6 leading-snug wrap-anywhere">
          {title}
        </DialogTitle>
        <DialogDescription className="tree-node__details">
          <TreeNodePath node={node} />
        </DialogDescription>
      </DialogContent>
    </Dialog>
  )
}
