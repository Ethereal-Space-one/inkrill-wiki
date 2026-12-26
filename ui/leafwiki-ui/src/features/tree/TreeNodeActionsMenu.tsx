import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  convertPage,
  NODE_KIND_PAGE,
  NODE_KIND_SECTION,
  pinPage,
} from '@/lib/api/pages'
import type { PageNode } from '@/lib/api/pages'
import { asApiLocalizedError, mapApiError } from '@/lib/api/errors'
import {
  DIALOG_ADD_PAGE,
  DIALOG_COPY_PAGE,
  DIALOG_DELETE_PAGE_CONFIRMATION,
} from '@/lib/registries'
import i18next from '@/lib/i18n'
import { stripBasePath } from '@/lib/routePath'
import { useIsReadOnly } from '@/lib/useIsReadOnly'
import { getDeleteRedirectRoutePath } from '@/lib/wikiPath'
import { useConfigStore } from '@/stores/config'
import { useDialogsStore } from '@/stores/dialogs'
import { useFavoritesStore } from '@/stores/favorites'
import { useSessionStore } from '@/stores/session'
import {
  preparePageVersion,
  refreshPageMetadata,
} from '../viewer/preparePageVersion'
import { useViewerStore } from '@/features/viewer/viewer'
import { useTreeStore } from '@/stores/tree'
import {
  Copy,
  FilePlus,
  FolderPlus,
  List,
  Ellipsis,
  Move,
  Pencil,
  Pin,
  PinOff,
  Repeat2,
  Star,
  Trash,
} from 'lucide-react'
import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { toast } from 'sonner'
import { usePageEditorStore } from '../editor/pageEditorStore'
import { usePageOrganization } from '../page/usePageOrganization'
import { TreeViewActionButton } from './TreeViewActionButton'
import { TreeNodeDetails } from './TreeNodeDetails'
import { useTreeNodeActionsMenusStore } from './treeNodeActionsMenus'

export type TreeNodeActionsMenuProps = {
  node: PageNode
}

export default function TreeNodeActionsMenu({
  node,
}: TreeNodeActionsMenuProps) {
  const { t } = useTranslation('viewer')
  const { id: nodeId, kind: nodeKind, children, version: nodeVersion } = node
  const currentEditorPageId = usePageEditorStore((state) => state.page?.id)
  const pinned = useTreeStore((s) => s.byId[nodeId]?.pinned ?? node.pinned)
  const inline = useConfigStore((s) => s.enableInlineEditing)
  const { rename, move, sort } = usePageOrganization(node)
  const openDialog = useDialogsStore((state) => state.openDialog)
  const reloadTree = useTreeStore((state) => state.reloadTree)
  const readOnlyMode = useIsReadOnly()
  const isLoggedIn = useSessionStore((s) => s.user !== null)
  const isFavorited = useFavoritesStore((s) => s.favoritePageIds.has(nodeId))
  const addFavorite = useFavoritesStore((s) => s.addFavorite)
  const removeFavorite = useFavoritesStore((s) => s.removeFavorite)
  const hasChildren = children && children.length > 0
  const navigate = useNavigate()
  const setOpenMenuNodeId = useTreeNodeActionsMenusStore(
    (s) => s.setOpenMenuNodeId,
  )
  const open = useTreeNodeActionsMenusStore((s) => s.openMenuNodeId === node.id)
  const itemLabel =
    nodeKind === NODE_KIND_PAGE
      ? i18next.t('common.page', { ns: 'page' })
      : i18next.t('common.section', { ns: 'page' })
  const itemLabelCapitalized =
    nodeKind === NODE_KIND_PAGE
      ? i18next.t('common.pageCapitalized', { ns: 'page' })
      : i18next.t('common.sectionCapitalized', { ns: 'page' })

  const handleConvertPage = useCallback(async () => {
    const version = await preparePageVersion(nodeId, nodeVersion)
    if (version === undefined) return
    convertPage(
      nodeId,
      nodeKind === NODE_KIND_PAGE ? NODE_KIND_SECTION : NODE_KIND_PAGE,
      version,
    )
      .then(() => {
        refreshPageMetadata(nodeId)
        toast.success(t('treeActions.convertedToast'))
        reloadTree()
      })
      .catch((err) => {
        const localized = asApiLocalizedError(err)
        if (localized?.code === 'page_version_conflict') {
          reloadTree()
          const viewerPage = useViewerStore.getState().page
          if (viewerPage?.id === nodeId && viewerPage.path) {
            useViewerStore
              .getState()
              .loadPageData({ pageId: nodeId })
              .catch(console.error)
          }
          toast.error(t('treeActions.conflictRetryMessage'))
        } else {
          const mapped = mapApiError(err, t('treeActions.convertErrorFallback'))
          toast.error(mapped.message)
        }
      })
  }, [nodeId, nodeKind, nodeVersion, reloadTree, t])

  const setPinnedLocally = useTreeStore((s) => s.setPinnedLocally)

  const getCurrentRoutePath = useCallback(() => {
    if (typeof window === 'undefined') {
      return '/'
    }
    return window.location.pathname
  }, [])

  const handleTogglePin = useCallback(async () => {
    const version = await preparePageVersion(nodeId, nodeVersion)
    if (version === undefined) return
    const newPinned = !pinned
    pinPage(nodeId, version, newPinned)
      .then((updated) => {
        refreshPageMetadata(nodeId)
        setPinnedLocally(nodeId, newPinned, updated.version)
        toast.success(
          pinned ? t('pinned.unpinSuccess') : t('pinned.pinSuccess'),
        )
      })
      .catch(() => toast.error(t('pinned.pinError')))
  }, [nodeId, nodeVersion, pinned, setPinnedLocally, t])

  const handleToggleFavorite = useCallback(async () => {
    try {
      if (isFavorited) {
        await removeFavorite(nodeId)
        toast.success(t('favorites.removeSuccess'))
      } else {
        await addFavorite(nodeId)
        toast.success(t('favorites.addSuccess'))
      }
    } catch {
      toast.error(t('favorites.favoriteError'))
    }
  }, [isFavorited, addFavorite, removeFavorite, nodeId, t])

  return (
    <DropdownMenu
      open={open}
      onOpenChange={(nextOpen) => setOpenMenuNodeId(nextOpen ? node.id : null)}
    >
      <DropdownMenuTrigger
        asChild
        aria-label={t('toolbar.nodeActions', { title: node.title })}
      >
        <TreeViewActionButton
          actionName="open-more-actions"
          icon={<Ellipsis size={17} className="tree-node__action-icon" />}
          tooltip={t('toolbar.nodeActions', { title: node.title })}
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        className="page-action-menu page-operation-list tree-view__menu"
        side="right"
        sticky="always"
        align="center"
        collisionPadding={8}
      >
        <div
          className="tree-node__menu-header"
          data-testid={`tree-node-details-${node.id}`}
        >
          <TreeNodeDetails node={node} />
        </div>
        <DropdownMenuSeparator />
        {!readOnlyMode && (
          <>
            <DropdownMenuItem
              className="cursor-pointer"
              onClick={() => {
                openDialog(DIALOG_ADD_PAGE, {
                  parentId: nodeId,
                  nodeKind: NODE_KIND_PAGE,
                })
              }}
            >
              <FilePlus size={18} className="tree-node__action-icon" />{' '}
              {t('treeActions.menuAddPage')}
            </DropdownMenuItem>
            <DropdownMenuItem
              className="cursor-pointer"
              onClick={() => {
                openDialog(DIALOG_ADD_PAGE, {
                  parentId: nodeId,
                  nodeKind: NODE_KIND_SECTION,
                })
              }}
            >
              <FolderPlus size={18} className="tree-node__action-icon" />{' '}
              {t('treeActions.menuAddSection')}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            {!inline && (
              <DropdownMenuItem
                className="cursor-pointer"
                onClick={() => {
                  navigate(`/e/${node.path}`)
                }}
              >
                <Pencil size={18} className="tree-node__action-icon" />{' '}
                {t('treeActions.menuEdit', { item: itemLabelCapitalized })}
              </DropdownMenuItem>
            )}
            <DropdownMenuItem
              className="cursor-pointer"
              data-testid="tree-view-action-button-rename"
              onClick={() => rename?.()}
            >
              <Pencil size={18} className="tree-node__action-icon" />{' '}
              {t('treeActions.menuRename', { item: itemLabelCapitalized })}
            </DropdownMenuItem>
            {nodeKind === NODE_KIND_PAGE && (
              <DropdownMenuItem
                className="cursor-pointer"
                onClick={() => {
                  openDialog(DIALOG_COPY_PAGE, { sourcePage: node })
                }}
              >
                <Copy size={18} className="tree-node__action-icon" />{' '}
                {t('treeActions.menuCopyPage')}
              </DropdownMenuItem>
            )}
            <DropdownMenuItem
              className="cursor-pointer"
              data-testid="tree-view-action-button-move"
              onClick={() => move?.()}
            >
              <Move size={18} className="tree-node__action-icon" />{' '}
              {t('treeActions.menuMove', { item: itemLabelCapitalized })}
            </DropdownMenuItem>
            {hasChildren && (
              <DropdownMenuItem
                className="cursor-pointer"
                data-testid="tree-view-action-button-sort"
                onClick={() => sort?.()}
              >
                <List size={18} className="tree-node__action-icon" />{' '}
                {t('treeActions.menuSortChildren', {
                  item: itemLabelCapitalized,
                })}
              </DropdownMenuItem>
            )}
            {nodeKind === NODE_KIND_SECTION && !hasChildren && (
              <DropdownMenuItem
                className="cursor-pointer"
                onClick={handleConvertPage}
              >
                <Repeat2 size={18} className="tree-node__action-icon" />{' '}
                {t('treeActions.menuConvertToPage')}
              </DropdownMenuItem>
            )}
            {nodeKind === NODE_KIND_PAGE && (
              <DropdownMenuItem
                className="cursor-pointer"
                onClick={handleConvertPage}
              >
                <Repeat2 size={18} className="tree-node__action-icon" />{' '}
                {t('treeActions.menuConvertToSection')}
              </DropdownMenuItem>
            )}
            <DropdownMenuSeparator />
          </>
        )}
        {isLoggedIn && (
          <DropdownMenuItem
            className="cursor-pointer"
            data-testid="tree-view-action-button-favorite"
            onClick={handleToggleFavorite}
          >
            <Star
              size={18}
              className="tree-node__action-icon"
              fill={isFavorited ? 'currentColor' : 'none'}
            />{' '}
            {isFavorited
              ? t('favorites.removeFavorite')
              : t('favorites.addFavorite')}
          </DropdownMenuItem>
        )}
        {!readOnlyMode && (
          <DropdownMenuItem
            className="cursor-pointer"
            data-testid="tree-view-action-button-pin"
            onClick={handleTogglePin}
          >
            {pinned ? (
              <>
                <PinOff size={18} className="tree-node__action-icon" />{' '}
                {t('pinned.unpinPage')}
              </>
            ) : (
              <>
                <Pin size={18} className="tree-node__action-icon" />{' '}
                {t('pinned.pinPage')}
              </>
            )}
          </DropdownMenuItem>
        )}
        {!readOnlyMode && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              className="text-error cursor-pointer"
              data-testid="tree-view-action-button-delete"
              onClick={() => {
                const currentRoutePath = getCurrentRoutePath()
                const currentRouterPath =
                  stripBasePath(currentRoutePath) ?? currentRoutePath
                const isCurrentlyEditedNode =
                  currentRouterPath.startsWith('/e/') &&
                  currentEditorPageId === node.id

                if (isCurrentlyEditedNode) {
                  toast.warning(
                    t('treeActions.deleteEditingWarning', { item: itemLabel }),
                  )
                  return
                }

                openDialog(DIALOG_DELETE_PAGE_CONFIRMATION, {
                  pageId: node?.id,
                  redirectTo: getDeleteRedirectRoutePath(
                    currentRouterPath,
                    node.path,
                  ),
                })
              }}
            >
              <Trash size={18} className="tree-node__action-icon text-error" />{' '}
              {t('treeActions.menuDelete', { item: itemLabelCapitalized })}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
