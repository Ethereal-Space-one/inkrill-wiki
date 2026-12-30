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
  FolderPlus,
  CloudDownload,
  ScanSearch,
  List,
  Loader2,
  LocateFixed,
  Ellipsis,
  Plus,
  Pin,
  RefreshCw,
  Star,
} from 'lucide-react'
import { useEffect, useState, useLayoutEffect, useRef, useReducer } from 'react'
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

export default function TreeView({ active = true }: { active?: boolean }) {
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

  const editingId = appMode === 'edit' ? currentEditorPageId : null
  const currentId = useTreeStore(
    (s) => editingId || (currentPath && s.byPath[currentPath]?.id) || null,
  )
  const targetPath = useTreeStore((s) => currentId && s.byId[currentId]?.path)
  const nodes = useRef<HTMLDivElement>(null)
  const [locateRequest, requestLocate] = useReducer((n) => n + 1, 0)
  const lastRequest = useRef(0)
  const lastRevealed = useRef<string | null>(null)
  const pagesOpen = openSections.includes('pages')

  // Reloading an unchanged tree must respect branches the user folded.
  useLayoutEffect(() => {
    if (targetPath) openAncestorsForPath(targetPath)
    if (editingId) openNode(editingId)
    setActiveNodeId(currentId)
  }, [
    targetPath,
    currentId,
    editingId,
    openAncestorsForPath,
    openNode,
    setActiveNodeId,
  ])

  function locateCurrentPage() {
    if (!targetPath) return
    if (!pagesOpen) setOpenSections([...openSections, 'pages'])
    openAncestorsForPath(targetPath)
    requestLocate()
  }

  // Scroll the tree alone, never the article. Only an explicit locate
  // transfers keyboard focus. Sidebar toggles preserve manual scrolling.
  useLayoutEffect(() => {
    const explicit = locateRequest !== lastRequest.current
    if (!targetPath) {
      lastRevealed.current = null
      return
    }
    if (!active || !pagesOpen || loading || error) return
    if (!explicit && lastRevealed.current === targetPath) return
    const frame = requestAnimationFrame(() => {
      const link = nodes.current?.querySelector<HTMLAnchorElement>(
        'a[aria-current="page"]',
      )
      const panel = link?.closest<HTMLElement>('[data-tree-scroll]')
      if (!link || !panel || !link.getClientRects().length) return
      const header = panel.querySelector(
        '.tree-view__pages > .sidebar-accordion-section__header',
      )
      const bounds = panel.getBoundingClientRect()
      const top = bounds.top + (header?.clientHeight ?? 0)
      const row = link.getBoundingClientRect()
      if (row.top < top || row.bottom > bounds.bottom)
        panel.scrollTop += (row.top + row.bottom - top - bounds.bottom) / 2
      if (explicit) link.focus({ preventScroll: true })
      lastRevealed.current = targetPath
      lastRequest.current = locateRequest
    })
    return () => cancelAnimationFrame(frame)
  }, [active, pagesOpen, targetPath, locateRequest, loading, error])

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
      {targetPath && (
        <TreeViewActionButton
          actionName="locate"
          icon={<LocateFixed className="tree-view__action-icon" size={16} />}
          tooltip={t('toolbar.locateCurrentPage')}
          onClick={locateCurrentPage}
        />
      )}
      {!readOnlyMode && (
        <TreeViewActionButton
          actionName="add"
          icon={<Plus className="tree-view__action-icon" size={18} />}
          tooltip={t('treeActions.createAtTopLevel')}
          onClick={(event) =>
            openDialog(DIALOG_ADD_PAGE, {
              parentId: '',
              returnFocus: event.currentTarget,
              nodeKind: NODE_KIND_PAGE,
            })
          }
        />
      )}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <TreeViewActionButton
            actionName="tree-overflow"
            icon={
              refreshing || busy ? (
                <Loader2
                  className="tree-view__action-icon motion-safe:animate-spin"
                  size={16}
                />
              ) : (
                <Ellipsis className="tree-view__action-icon" size={18} />
              )
            }
            tooltip={t('toolbar.organizeTree')}
          />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          className="page-action-menu tree-view__menu max-w-[min(18rem,90vw)] min-w-44"
        >
          {!readOnlyMode && (
            <DropdownMenuItem
              data-testid="tree-view-action-button-add-section"
              onClick={() =>
                openDialog(DIALOG_ADD_PAGE, {
                  parentId: '',
                  nodeKind: NODE_KIND_SECTION,
                })
              }
            >
              <FolderPlus aria-hidden="true" size={16} />
              {t('treeActions.createNewSectionTooltip')}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            data-testid="tree-view-action-button-refresh"
            onClick={handleRefresh}
            disabled={refreshing || busy}
          >
            <RefreshCw aria-hidden="true" size={16} />
            {t('toolbar.refresh')}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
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
        className="tree-view__pages"
        value="pages"
        title={t('pinned.pagesSectionTitle')}
        collapseToggleLabel={t('pinned.togglePagesSection')}
        actions={pagesToolbar}
      >
        <TreeDndProvider enabled={!readOnlyMode}>
          <div ref={nodes} className="tree-view__nodes">
            {tree?.children?.map((node) => (
              <TreeNode key={node.id} node={node} touchActions={touchActions} />
            ))}
          </div>
        </TreeDndProvider>
      </SidebarAccordionSection>
    </Accordion>
  )
}
