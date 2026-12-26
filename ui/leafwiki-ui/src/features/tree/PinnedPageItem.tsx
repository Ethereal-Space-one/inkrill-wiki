import { NODE_KIND_SECTION, PageNode } from '@/lib/api/pages'
import { buildViewUrl } from '@/lib/routePath'
import { createNavigationVisitState } from '@/lib/navigationVisit'
import { useIsReadOnly } from '@/lib/useIsReadOnly'
import { useTreeStore } from '@/stores/tree'
import clsx from 'clsx'
import { FileText, Folder, PinOff } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'

type Props = {
  node: PageNode
  showPath?: boolean
  onUnpin: () => void
}

export function PinnedPageItem({ node, showPath, onUnpin }: Props) {
  const { t } = useTranslation('viewer')
  const activeNodeId = useTreeStore((s) => s.activeNodeId)
  const isActive = activeNodeId === node.id
  const readOnly = useIsReadOnly()
  const Icon = node.kind === NODE_KIND_SECTION ? Folder : FileText

  return (
    <div
      className={clsx('tree-view__pinned-item', {
        'tree-view__pinned-item--active': isActive,
      })}
      data-testid="pinned-page-item"
    >
      <Link
        to={buildViewUrl(`/${node.path}`)}
        state={createNavigationVisitState({ treeNavigation: true })}
        title={`${node.title}\n${node.path}`}
        aria-current={isActive ? 'page' : undefined}
        className="tree-view__pinned-item-link"
      >
        <Icon
          size={16}
          strokeWidth={1.75}
          aria-hidden="true"
          className="tree-view__pinned-item-icon"
        />
        <span className="flex min-w-0 flex-col">
          <span className="tree-view__pinned-item-title">{node.title}</span>
          {showPath && (
            <span className="text-muted-foreground text-xs font-normal wrap-anywhere whitespace-normal">
              {node.path}
            </span>
          )}
        </span>
      </Link>
      {!readOnly && (
        <button
          type="button"
          className="tree-view__pinned-item-unpin"
          onClick={(e) => {
            e.preventDefault()
            onUnpin()
          }}
          title={t('pinned.unpinPage')}
          aria-label={t('pinned.unpinPageAriaLabel')}
        >
          <PinOff size={15} />
        </button>
      )}
    </div>
  )
}
