import { Accordion } from '@/components/ui/accordion'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { FavoritesSection } from '@/features/favorites/FavoritesSection'
import { SidebarAccordionSection } from '@/features/sidebar/SidebarAccordionSection'
import { TreeViewActionButton } from '@/features/tree/TreeViewActionButton'
import { fetchBackupStatus } from '@/lib/api/backup'
import { NODE_KIND_PAGE, NODE_KIND_SECTION } from '@/lib/api/pages'
import { DIALOG_ADD_PAGE, DIALOG_SORT_PAGES } from '@/lib/registries'
import { buildViewUrl } from '@/lib/routePath'
import { useAppMode } from '@/lib/useAppMode'
import { useIsReadOnly } from '@/lib/useIsReadOnly'
import { toWikiLookupPath } from '@/lib/wikiPath'
import { useConfigStore } from '@/stores/config'
import { useDialogsStore } from '@/stores/dialogs'
import { useFavoritesStore } from '@/stores/favorites'
import { useSessionStore } from '@/stores/session'
import { useSidebarPanelsStore } from '@/stores/sidebarPanels'
import { useTreeStore } from '@/stores/tree'
import {
  ChevronsDown,
  ChevronsUp,
  FilePlus,
  FolderPlus,
  CloudDownload,
  ScanSearch,
  List,
  Loader2,
  MoreHorizontal,
  Pin,
  RefreshCw,
  Star,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router'
import { toast } from 'sonner'
import { usePageEditorStore } from '../editor/pageEditorStore'
import { PinnedSection } from './PinnedSection'
import { TreeDndProvider } from './TreeDnd'
import { TreeNode } from './TreeNode'
import { useIndexRebuild } from './useIndexRebuild'

// The bootstrap config can be stale after backup startup or a settings
// change. Radix mounts this item only while an admin's menu is open.
function GitPullItem({
  disabled,
  onPull,
}: {
  disabled: boolean
  onPull: () => void
}) {
  const { t } = useTranslation('viewer')
  const [status, setStatus] = useState<'hidden' | 'enabled' | 'error'>('hidden')
  useEffect(() => {
    let active = true
    void fetchBackupStatus().then(
      ({ enabled }) => {
        if (active && enabled) setStatus('enabled')
      },
      () => {
        if (active) setStatus('error')
      },
    )
    return () => {
      active = false
    }
  }, [])

  if (status === 'hidden') return null
  if (status === 'error') {
    return (
      <DropdownMenuItem disabled>
        {t('loadStatusErrorFallback', { ns: 'backup' })}
      </DropdownMenuItem>
    )
  }
  return (
    <DropdownMenuItem
      className="cursor-pointer gap-2"
      disabled={disabled}
      onClick={onPull}
      data-testid="tree-view-action-button-pull"
    >
      <CloudDownload aria-hidden="true" size={15} />
      {t('toolbar.pullAndRescan')}
    </DropdownMenuItem>
  )
}

export default function TreeView() {
  const { t } = useTranslation('viewer')
  // Detect touch once per tree, including tablets wider than the mobile drawer.
  const [touchActions, setTouchActions] = useState(false)
  useEffect(() => {
    const media = window.matchMedia?.(
      '(max-width: 767px), (any-pointer: coarse)',
    )
    if (!media) return
    const sync = () => setTouchActions(media.matches)
    sync()
    media.addEventListener('change', sync)
    return () => media.removeEventListener('change', sync)
  }, [])
  const tree = useTreeStore((s) => s.tree)
  const loading = useTreeStore((s) => s.loading)
  const error = useTreeStore((s) => s.error)
  const { pathname } = useLocation()
  const reloadTree = useTreeStore((s) => s.reloadTree)
  const openAncestorsForPath = useTreeStore((s) => s.openAncestorsForPath)
  const setActiveNodeId = useTreeStore((s) => s.setActiveNodeId)
  const openNode = useTreeStore((s) => s.openNode)
  const expandAll = useTreeStore((s) => s.expandAll)
  const collapseAll = useTreeStore((s) => s.collapseAll)
  const appMode = useAppMode()
  const currentEditorPageId = usePageEditorStore(
    (state) => state.page?.id ?? state.initialPage?.id,
  )

  const currentPath = toWikiLookupPath(buildViewUrl(pathname))

  const pinnedPages = useTreeStore((s) => s.pinnedPages)
  const hasPinned = pinnedPages.length > 0
  const favoritePageIds = useFavoritesStore((s) => s.favoritePageIds)
  const user = useSessionStore((s) => s.user)
  const isLoggedIn = user !== null
  const authDisabled = useConfigStore((s) => s.authDisabled)
  const canRescan = !authDisabled && user?.role === 'admin'
  const hasFavorites = useTreeStore(
    (state) =>
      isLoggedIn && Array.from(favoritePageIds).some((id) => !!state.byId[id]),
  )
  const openDialog = useDialogsStore((state) => state.openDialog)
  const readOnlyMode = useIsReadOnly()
  const openSections = useSidebarPanelsStore((s) => s.openSections)
  const setOpenSections = useSidebarPanelsStore((s) => s.setOpenSections)
  const [refreshing, setRefreshing] = useState(false)
  const { busy, rebuild } = useIndexRebuild()

  useEffect(() => {
    if (!tree || !currentPath) return
    openAncestorsForPath(currentPath)
  }, [tree, currentPath, openAncestorsForPath])

  useEffect(() => {
    if (!tree) return
    if (appMode === 'edit' && currentEditorPageId) {
      openNode(currentEditorPageId)
      setActiveNodeId(currentEditorPageId)
      return
    }

    if (!currentPath) {
      setActiveNodeId(null)
      return
    }

    const node = useTreeStore.getState().getPageByPath(currentPath)
    setActiveNodeId(node?.id ?? null)
  }, [
    tree,
    appMode,
    currentEditorPageId,
    currentPath,
    openNode,
    setActiveNodeId,
  ])

  useEffect(() => {
    if (tree === null) {
      reloadTree()
    }
  }, [tree, reloadTree])

  const handleRefresh = async () => {
    if (refreshing || busy) return
    setRefreshing(true)
    try {
      await reloadTree({ silent: true })
      if (useTreeStore.getState().error) {
        toast.error(t('toolbar.refreshError'))
      } else {
        toast.success(t('toolbar.refreshSuccess'))
      }
    } finally {
      setRefreshing(false)
    }
  }

  if (loading)
    return (
      <p role="status" className="tree-view__status tree-view__status--loading">
        {t('treeActions.loading')}
      </p>
    )

  if (!tree && !error) return null

  if (error)
    return (
      <p role="alert" className="tree-view__status tree-view__status--error">
        {t('treeActions.loadErrorPrefix', { error })}
        <button
          type="button"
          className="ml-2 underline"
          onClick={() => void reloadTree()}
          disabled={busy || refreshing}
        >
          {t('toolbar.refresh')}
        </button>
      </p>
    )

  const pagesToolbar = (
    <>
      {!readOnlyMode && (
        <>
          <TreeViewActionButton
            actionName="add"
            icon={
              <FilePlus
                className="tree-view__action-icon text-brand/70!"
                size={18}
              />
            }
            tooltip={t('treeActions.createNewPageTooltip')}
            onClick={() =>
              openDialog(DIALOG_ADD_PAGE, {
                parentId: '',
                nodeKind: NODE_KIND_PAGE,
              })
            }
          />
          <TreeViewActionButton
            actionName="add-section"
            icon={
              <FolderPlus
                className="tree-view__action-icon text-brand/70!"
                size={18}
              />
            }
            tooltip={t('treeActions.createNewSectionTooltip')}
            onClick={() =>
              openDialog(DIALOG_ADD_PAGE, {
                parentId: '',
                nodeKind: NODE_KIND_SECTION,
              })
            }
          />
        </>
      )}
      <TreeViewActionButton
        actionName="refresh"
        icon={
          refreshing || busy ? (
            <Loader2
              className="tree-view__action-icon animate-spin"
              size={18}
            />
          ) : (
            <RefreshCw className="tree-view__action-icon" size={18} />
          )
        }
        tooltip={t('toolbar.refresh')}
        onClick={handleRefresh}
        disabled={refreshing || busy}
      />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <TreeViewActionButton
            actionName="tree-overflow"
            icon={
              <MoreHorizontal className="tree-view__action-icon" size={18} />
            }
            tooltip={t('toolbar.moreActions')}
          />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          className="max-w-[min(18rem,90vw)] min-w-44"
        >
          <DropdownMenuItem
            className="cursor-pointer gap-2"
            onClick={expandAll}
            data-testid="tree-view-action-button-expand-all"
          >
            <ChevronsDown size={15} />
            {t('toolbar.expandAll')}
          </DropdownMenuItem>
          <DropdownMenuItem
            className="cursor-pointer gap-2"
            onClick={collapseAll}
            data-testid="tree-view-action-button-collapse-all"
          >
            <ChevronsUp size={15} />
            {t('toolbar.collapseAll')}
          </DropdownMenuItem>
          {!readOnlyMode && tree && (
            <DropdownMenuItem
              className="cursor-pointer gap-2"
              onClick={() => openDialog(DIALOG_SORT_PAGES, { parent: tree })}
              data-testid="tree-view-action-button-sort"
            >
              <List size={15} />
              {t('toolbar.sortPages')}
            </DropdownMenuItem>
          )}
          {canRescan && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                className="cursor-pointer gap-2"
                disabled={busy || refreshing}
                onClick={() => rebuild()}
                data-testid="tree-view-action-button-rescan"
              >
                <ScanSearch aria-hidden="true" size={15} />
                {t('toolbar.retryIndex')}
              </DropdownMenuItem>
              <GitPullItem
                disabled={busy || refreshing}
                onPull={() => rebuild('git')}
              />
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  )

  return (
    <Accordion
      type="multiple"
      value={openSections}
      onValueChange={setOpenSections}
      className="tree-view"
    >
      {hasPinned && (
        <SidebarAccordionSection
          value="pinned"
          title={t('pinned.sectionTitle')}
          icon={<Pin size={11} />}
          collapseToggleLabel={t('pinned.togglePinnedSection')}
        >
          <PinnedSection />
        </SidebarAccordionSection>
      )}
      {hasFavorites && (
        <SidebarAccordionSection
          value="favorites"
          title={t('favorites.sectionTitle')}
          icon={<Star size={11} />}
          collapseToggleLabel={t('favorites.toggleFavoritesSection')}
        >
          <FavoritesSection />
        </SidebarAccordionSection>
      )}
      <SidebarAccordionSection
        value="pages"
        title={t('pinned.pagesSectionTitle')}
        collapseToggleLabel={t('pinned.togglePagesSection')}
        actions={pagesToolbar}
      >
        <TreeDndProvider enabled={!readOnlyMode}>
          <div className="tree-view__nodes">
            {tree?.children?.map((node) => (
              <TreeNode key={node.id} node={node} touchActions={touchActions} />
            ))}
          </div>
        </TreeDndProvider>
      </SidebarAccordionSection>
    </Accordion>
  )
}
