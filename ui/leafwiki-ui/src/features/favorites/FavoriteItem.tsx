import { FavoriteToggleButton } from '@/features/favorites/FavoriteToggleButton'
import { NODE_KIND_SECTION, PageNode } from '@/lib/api/pages'
import { buildViewUrl } from '@/lib/routePath'
import { createNavigationVisitState } from '@/lib/navigationVisit'
import { useTreeStore } from '@/stores/tree'
import clsx from 'clsx'
import { FileText, Folder } from 'lucide-react'
import { Link } from 'react-router'

type Props = {
  node: PageNode
  showPath?: boolean
}

export function FavoriteItem({ node, showPath }: Props) {
  const activeNodeId = useTreeStore((s) => s.activeNodeId)
  const isActive = activeNodeId === node.id
  const Icon = node.kind === NODE_KIND_SECTION ? Folder : FileText

  return (
    <div
      className={clsx('tree-view__favorite-item', {
        'tree-view__favorite-item--active': isActive,
      })}
      data-testid="favorite-item"
    >
      <Link
        to={buildViewUrl(`/${node.path}`)}
        state={createNavigationVisitState({ treeNavigation: true })}
        title={`${node.title}\n${node.path}`}
        aria-current={isActive ? 'page' : undefined}
        className="tree-view__favorite-item-link"
      >
        <Icon
          aria-hidden="true"
          size={16}
          strokeWidth={1.75}
          className="tree-view__favorite-item-icon"
        />
        <span className="flex min-w-0 flex-col">
          <span className="tree-view__favorite-item-title">{node.title}</span>
          {showPath && (
            <span className="text-muted-foreground text-xs font-normal wrap-anywhere whitespace-normal">
              {node.path}
            </span>
          )}
        </span>
      </Link>
      <FavoriteToggleButton
        pageId={node.id}
        className="tree-view__favorite-item-remove"
      />
    </div>
  )
}
