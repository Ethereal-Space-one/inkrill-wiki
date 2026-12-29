import { SubpageCount } from '@/components/SubpageCount'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { TreeViewActionButton } from '@/features/tree/TreeViewActionButton'
import { NODE_KIND_SECTION, PageNode } from '@/lib/api/pages'
import {
  DIALOG_ADD_PAGE,
  DIALOG_DELETE_PAGE_CONFIRMATION,
} from '@/lib/registries'
import { createNavigationVisitState } from '@/lib/navigationVisit'
import { useIsReadOnly } from '@/lib/useIsReadOnly'
import { useDialogsStore } from '@/stores/dialogs'
import { useSessionStore } from '@/stores/session'
import { useTreeStore } from '@/stores/tree'
import { useDraggable, useDroppable } from '@dnd-kit/core'
import clsx from 'clsx'
import {
  ChevronUp,
  FilePlus,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
} from 'lucide-react'
import React, { useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { useTreeDndStore } from './treeDndStore'
import { useTreeNodeActionsMenusStore } from './treeNodeActionsMenus'
import TreeNodeActionsMenu from './TreeNodeActionsMenu'
import { TreeNodeDetails, TreeNodeInfo } from './TreeNodeDetails'

type Props = {
  node: PageNode
  touchActions?: boolean
  // True when an ancestor section is collapsed. Such rows are hidden, so
  // they must not register as drag/drop targets: dnd-kit measures every
  // registered droppable when a drag starts.
  inClosedBranch?: boolean
}

export const TreeNode = React.memo(function TreeNode({
  node,
  touchActions = false,
  inClosedBranch = false,
}: Props) {
  const { t } = useTranslation('viewer')
  const open = useTreeStore((s) => !!s.openNodeIdSet?.[node.id])
  const isActive = useTreeStore((s) => s.activeNodeId === node.id)
  const toggleNode = useTreeStore((s) => s.toggleNode)
  const hasChildren = node.children && node.children.length > 0
  const openDialog = useDialogsStore((state) => state.openDialog)
  const readOnlyMode = useIsReadOnly()
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  // The inline action unmounts when the dialog takes keyboard focus.
  const linkRef = useRef<HTMLAnchorElement>(null)
  const isActionsMenuOpen = useTreeNodeActionsMenusStore(
    (s) => s.openMenuNodeId === node.id,
  )
  const isLoggedIn = useSessionStore((s) => s.user !== null)
  const isSection = node.kind === NODE_KIND_SECTION
  const title = node.title || t('treeActions.untitledPage')
  const Icon = isSection ? (open ? FolderOpen : Folder) : FileText
  // Keeps this row visually distinct while the delete confirmation dialog
  // it opened is still on screen -- the "..." menu that triggered it closes
  // immediately, which otherwise left the target row indistinguishable
  // from any other once the dialog appeared.
  const isDeleteTarget = useDialogsStore(
    (s) =>
      s.dialogType === DIALOG_DELETE_PAGE_CONFIRMATION &&
      s.dialogProps?.pageId === node.id,
  )

  const handleLinkClick = (event: React.MouseEvent<HTMLAnchorElement>) => {
    if (
      node.kind !== NODE_KIND_SECTION ||
      !isActive ||
      event.button !== 0 ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return
    }

    toggleNode(node.id)
  }

  const dndEnabled = useTreeDndStore((s) => s.enabled)
  const isDragActive = useTreeDndStore((s) => s.activeId === node.id)
  const dropZone = useTreeDndStore((s) =>
    s.dropTarget?.nodeId === node.id ? s.dropTarget.zone : null,
  )
  const dndData = useMemo(() => ({ node }), [node])
  const dndDisabled = !dndEnabled || inClosedBranch
  const {
    setNodeRef: setDragRef,
    listeners,
    isDragging,
  } = useDraggable({
    id: node.id,
    data: dndData,
    disabled: dndDisabled,
  })
  const { setNodeRef: setDropRef } = useDroppable({
    id: node.id,
    data: dndData,
    disabled: dndDisabled,
  })
  const setRowRef = (el: HTMLElement | null) => {
    setDragRef(el)
    setDropRef(el)
  }

  const link = (
    <Link
      ref={linkRef}
      to={`/${node.path}`}
      state={createNavigationVisitState({ treeNavigation: true })}
      className="tree-node__link"
      data-testid={`tree-node-link-${node.id}`}
      aria-current={isActive ? 'page' : undefined}
      draggable={false}
      onClick={handleLinkClick}
    >
      <Icon
        className="tree-node__kind"
        size={16}
        strokeWidth={1.75}
        aria-hidden="true"
      />
      <span
        className={clsx('tree-node__title', {
          'tree-node__title--active': isActive,
          'tree-node__title--delete-target': isDeleteTarget,
        })}
      >
        {title}
      </span>
      {node.kind === NODE_KIND_SECTION && (
        <SubpageCount
          count={node.children?.length ?? 0}
          testId={`tree-node-subpage-count-${node.id}`}
        />
      )}
    </Link>
  )

  const hasMenu = !readOnlyMode || isLoggedIn
  const showActions =
    !inClosedBranch &&
    hasMenu &&
    (touchActions || hovered || focused || isActionsMenuOpen)

  return (
    <>
      <div
        ref={setRowRef}
        {...(dndEnabled ? listeners : {})}
        className={clsx('tree-node', {
          'tree-node--active': isActive,
          'tree-node--inactive': !isActive,
          'tree-node--dragging': isDragging,
          'tree-node--drop-inside': dropZone === 'inside',
          'tree-node--delete-target': isDeleteTarget,
        })}
        data-testid={`tree-node-${node.id}`}
        data-delete-target={isDeleteTarget ? 'true' : undefined}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        onFocus={(event) => {
          if (event.target.matches(':focus-visible')) setFocused(true)
        }}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget))
            setFocused(false)
        }}
      >
        {dropZone === 'before' && (
          <div className="tree-node__drop-line tree-node__drop-line--top" />
        )}
        {dropZone === 'after' && (
          <div className="tree-node__drop-line tree-node__drop-line--bottom" />
        )}
        {dropZone === 'inside' && node.kind !== NODE_KIND_SECTION && (
          // Nesting into a page converts it into a section on drop
          <FolderPlus size={14} className="tree-node__nest-hint" />
        )}
        <div className="tree-node__main">
          {isSection ? (
            <button
              type="button"
              className="tree-node__disclosure"
              aria-expanded={open}
              aria-label={t('section.subpagesAriaLabel', { title })}
              onClick={() => toggleNode(node.id)}
            >
              <ChevronUp
                aria-hidden="true"
                data-testid={`tree-node-toggle-icon-${node.id}`}
                size={14}
                className={clsx('tree-node__toggle', {
                  'tree-node__toggle--open': open,
                  'tree-node__toggle--closed': !open,
                })}
              />
            </button>
          ) : (
            <div className="tree-node__toggle-spacer" aria-hidden="true" />
          )}
          <div className="tree-node__tooltip-parent flex">
            {/* The open menu already contains the node details. Unmount the
                hint, including any pending hover timer, so Escape reaches it. */}
            {inClosedBranch || isActionsMenuOpen ? (
              link
            ) : (
              <Tooltip delayDuration={450}>
                <TooltipTrigger asChild>{link}</TooltipTrigger>
                <TooltipContent
                  side="right"
                  sideOffset={hasMenu ? 72 : 10}
                  collisionPadding={10}
                  data-testid={`tree-node-details-${node.id}`}
                  className="tree-node__hint"
                >
                  <TreeNodeDetails node={node} />
                </TooltipContent>
              </Tooltip>
            )}
          </div>
          {(hasMenu || touchActions) && !inClosedBranch && (
            <div
              className={clsx('tree-node__actions', {
                'tree-node__actions--compact': readOnlyMode || touchActions,
              })}
              onMouseDown={(e) => e.stopPropagation()}
              onTouchStart={(e) => e.stopPropagation()}
            >
              {showActions && (
                <>
                  {/* On touch screens the same action lives in the row menu. */}
                  {!readOnlyMode && !touchActions && (
                    <TreeViewActionButton
                      actionName="add"
                      icon={
                        <FilePlus
                          size={16}
                          className="tree-node__action-icon"
                        />
                      }
                      tooltip={t('treeActions.createChildPage', { title })}
                      onClick={() =>
                        openDialog(DIALOG_ADD_PAGE, {
                          parentId: node.id,
                          returnFocus: linkRef.current,
                        })
                      }
                    />
                  )}
                  <TreeNodeActionsMenu node={node} />
                </>
              )}
              {!hasMenu && touchActions && <TreeNodeInfo node={node} />}
            </div>
          )}
        </div>
      </div>

      <div
        className={clsx('tree-node__children', {
          'tree-node__children--closed': !open,
          'tree-node__children--dragging': isDragActive,
        })}
      >
        {hasChildren &&
          node.children?.map((child) => (
            <TreeNode
              key={child.id}
              node={child}
              touchActions={touchActions}
              inClosedBranch={inClosedBranch || !open}
            />
          ))}
      </div>
    </>
  )
})
