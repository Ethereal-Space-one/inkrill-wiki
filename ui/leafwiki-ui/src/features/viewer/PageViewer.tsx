import { returnToPageActions } from '@/features/toolbar/returnToPageActions'
import { attachDocumentBar, DocumentBar } from '@/layout/documentBar'
import { useDocumentFocus } from './useDocumentFocus'
import { Maximize2, Minimize2, RefreshCw, Users } from 'lucide-react'
import { Button } from '@/components/ui/button'
import Page404 from '@/components/Page404'
import { formatRelativeTime } from '@/lib/formatDate'
import {
  createNavigationVisitState,
  getNavigationVisitKey,
} from '@/lib/navigationVisit'
import {
  DIALOG_ASSET_MANAGER,
  DIALOG_COPY_PAGE,
  DIALOG_DELETE_PAGE_CONFIRMATION,
  DIALOG_PAGE_PERMALINK,
} from '@/lib/registries'
import { buildHistoryUrl, buildViewUrl } from '@/lib/routePath'
import type { Page } from '@/lib/api/pages'
import { FavoriteToggleButton } from '@/features/favorites/FavoriteToggleButton'
import { watchPageAttachments, type PageAttachment } from '@/lib/api/assets'
import { hiddenPanelSectionIds } from '@/lib/panelSections'
import { pinPage } from '@/lib/api/pages'
import { createHotkeyDefinition } from '@/lib/shortcuts/shortcutCatalog'
import { useScrollRestoration } from '@/lib/useScrollRestoration'
import { cn } from '@/lib/utils'
import {
  getParentWikiRoutePath,
  getWikiTargetRoutePath,
  toWikiLookupPath,
} from '@/lib/wikiPath'
import { useConfigStore } from '@/stores/config'
import { useDialogsStore } from '@/stores/dialogs'
import { useHotKeysStore } from '@/stores/hotkeys'
import { useLayoutPortalsStore } from '@/stores/layoutPortals'
import { useSessionStore } from '@/stores/session'
import { useTocPanelStore } from '@/stores/tocPanel'
import { useTreeStore } from '@/stores/tree'
import {
  lazy,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { createPortal } from 'react-dom'
import { useLocation, useNavigate } from 'react-router'
import { BacklinkInfo } from '../links/LinkInfo'
import { extractDocumentOutline } from '../preview/extractTocEntries'
import MarkdownPreview from '../preview/MarkdownPreview'
import { buildAttachmentsSection } from './attachmentsSection'
import {
  visiblePanelSections,
  withoutHiddenSections,
} from '../preview/pagePanelSection'
import { TocDropdownButton } from '../preview/TocDropdownButton'
import { TocSidePanel } from '../preview/TocSidePanel'
import { shouldShowToc } from '../preview/tocVisibility'
import { useHeadingsSection } from '../preview/useHeadingsSection'
import Breadcrumbs, { DocumentIdentity } from './Breadcrumbs'
import { preparePageVersion, refreshPageMetadata } from './preparePageVersion'
import EmptySectionChildrenList from './EmptySectionChildrenList'
import { PageMetadata } from './PageMetadata'
import { ReaderFind } from './ReaderFind'
import { useHighlightsSection } from './useHighlightsSection'
import { useScrollToHeadline } from './useScrollToHeadline'
import { useScrollToSearchQuery } from './useScrollToSearchQuery'
import { useSetPageTitle } from './useSetPageTitle'
import { useIsReadOnly } from '@/lib/useIsReadOnly'
import { usePageOrganization } from '../page/usePageOrganization'
import { useToolbarActions } from './useToolbarActions'
import { isPagePathUpdate, useViewerStore } from './viewer'

const InlineDocument = lazy(() => import('../collaboration/InlineDocument'))
const CollaborationDialog = lazy(
  () => import('../collaboration/CollaborationDialog'),
)
const PageHistoryDrawer = lazy(() => import('../history/PageHistoryDrawer'))

// Keep the initial article mounted while the collaboration code loads.
// A Suspense fallback would discard the reader's focused link, selection
// and open tooltip when the live session replaces it with the same text.
function InlineBody({
  page,
  userId,
  bar,
}: {
  page: Page
  userId: string
  bar: HTMLDivElement | null
}) {
  const [reading, setReading] = useState<Pick<
    Page,
    'content' | 'path'
  > | null>()
  return (
    <>
      <Suspense fallback={null}>
        <InlineDocument
          page={page}
          userId={userId}
          bar={bar}
          onReadingChange={setReading}
        />
      </Suspense>
      {reading !== null && (
        <MarkdownPreview
          content={reading?.content ?? page.content}
          path={toWikiLookupPath(reading?.path ?? page.path)}
        />
      )}
    </>
  )
}

function displayUser(label?: { username: string }) {
  return label?.username || null
}

// These controls move into document info on a phone. Transfer focus only
// if the disappearing control still owns it when React detaches the ref.
function returnToTitle(node: HTMLButtonElement | null) {
  if (!node) return
  return () => {
    if (document.activeElement === node)
      node
        .closest('.page-viewer__subheader')
        ?.querySelector<HTMLButtonElement>('.document-title-button')
        ?.focus({ preventScroll: true })
  }
}

export default function PageViewer() {
  const { t } = useTranslation('viewer')
  const location = useLocation()
  const { pathname } = location
  const navigate = useNavigate()
  const openDialog = useDialogsStore((state) => state.openDialog)
  const registerHotkey = useHotKeysStore((state) => state.registerHotkey)
  const unregisterHotkey = useHotKeysStore((state) => state.unregisterHotkey)
  const openNode = useTreeStore((state) => state.openNode)
  const setPinnedLocally = useTreeStore((s) => s.setPinnedLocally)
  // The URL changes before the load effect runs. Never render the previous
  // document's editor or actions under the new address, even for one frame.
  const lookupPath = toWikiLookupPath(pathname)
  const movedId = location.state?.leafwikiMovedPageId
  // Creating from a missing-page screen keeps the exact same URL.
  const createdId = location.state?.leafwikiCreatedPageId
  const current = useViewerStore(
    (s) =>
      s.lookupPath === lookupPath || isPagePathUpdate(s, lookupPath, movedId),
  )
  const loading = useViewerStore((s) => s.isLoading) || !current
  const error = useViewerStore((s) => (current ? s.error : null))
  const notFound = useViewerStore((s) => current && s.notFound)
  const page = useViewerStore((s) => (current ? s.page : null))
  const loadPageData = useViewerStore((s) => s.loadPageData)
  const clearViewer = useViewerStore((s) => s.clear)
  const isPinned = useTreeStore((s) =>
    page ? (s.byId[page.id]?.pinned ?? false) : false,
  )
  const userId = useSessionStore((s) => s.user?.id)
  const isLoggedIn = !!userId
  const enableCollaboration = useConfigStore((s) => s.enableCollaboration)
  const [liveId, setLiveId] = useState<string | null>(null)
  const canJoin = enableCollaboration && userId && page?.kind === 'page'
  const enableInlineEditing = useConfigStore((s) => s.enableInlineEditing)
  const inline = !!(
    enableCollaboration &&
    enableInlineEditing &&
    userId &&
    page &&
    page.id !== 'root' &&
    (page.kind === 'page' || page.kind === 'section') &&
    !error &&
    !notFound
  )
  const [liveBar, setLiveBar] = useState<HTMLDivElement | null>(null)
  const authDisabled = useConfigStore((s) => s.authDisabled)
  const enableRevision = useConfigStore((s) => s.enableRevision)
  const canOpenHistory = enableRevision && (isLoggedIn || authDisabled)
  const [historyVisit, setHistoryVisit] = useState<{
    visit: string
    fromMenu: boolean
    pageId: string
  } | null>(null)
  const subheaderHistoryRef = useRef<HTMLButtonElement>(null)
  const panelHistoryRef = useRef<HTMLButtonElement>(null)
  const visit = getNavigationVisitKey(location)
  const { focused, setFocused } = useDocumentFocus(visit, inline)
  const focusLabel = t(focused ? 'document.exitFocus' : 'document.focus')
  const historyPageId = page?.id
  const historyOpen =
    canOpenHistory &&
    !!historyPageId &&
    visit === historyVisit?.visit &&
    historyPageId === historyVisit.pageId
  const openHistory = useCallback(
    async (fromMenu = false) => {
      if (!historyPageId || loading) return
      const prepare = useViewerStore.getState().beforePageAction
      if (prepare && !(await prepare(historyPageId, 'history'))) return
      setHistoryVisit({ visit, pageId: historyPageId, fromMenu })
    },
    [historyPageId, loading, visit],
  )
  const closeHistory = useCallback(() => {
    setHistoryVisit(null)
    requestAnimationFrame(() => {
      // The menu item unmounts, and the viewport can change while the drawer
      // is open. Return to the currently visible trigger in either layout.
      const trigger = [
        historyVisit?.fromMenu
          ? document.querySelector<HTMLButtonElement>('[data-page-actions]')
          : null,
        subheaderHistoryRef.current,
        panelHistoryRef.current,
      ].find((button) => button?.getClientRects().length)
      trigger?.focus({ preventScroll: true })
    })
  }, [historyVisit])
  const onHistoryRestore = useCallback(
    (restored: Page) => {
      if (
        restored.id === page?.id &&
        toWikiLookupPath(restored.path) !== lookupPath
      ) {
        navigate(buildViewUrl(restored.path), {
          replace: true,
          state: createNavigationVisitState(),
        })
      }
    },
    [navigate, page?.id, lookupPath],
  )

  const node = useTreeStore((s) => (page ? s.byId[page.id] : undefined))
  const organization = usePageOrganization(node)
  const readOnly = useIsReadOnly()
  const readerVisit = JSON.stringify([visit, page?.id, userId])
  const [findVisit, setFindVisit] = useState<string>()
  const findRoot = useLayoutPortalsStore((s) => s.findRoot)
  const actions = {
    canOpenHistory,
    findInPreview: useCallback(() => {
      setFindVisit(readerVisit)
      findRoot?.querySelector('input')?.focus()
    }, [readerVisit, findRoot]),
    ...organization,
    inline,
    pageKind: !loading && !notFound && !error ? page?.kind : undefined,
    printPage: useCallback(() => {
      window.print()
    }, []),
    editPage: useCallback(() => {
      if (inline) {
        const tools = useViewerStore.getState().documentTools
        if (tools && tools.id === page?.id) tools.focusEditor()
        return
      }
      clearViewer()
      navigate(`/e/${page?.path || ''}`)
    }, [page, navigate, clearViewer, inline]),
    showHistory: useCallback(
      (fromMenu = false) => {
        if (inline) {
          if (canOpenHistory) void openHistory(fromMenu)
          return
        }
        navigate(buildHistoryUrl(page?.path || pathname), {
          // The history page gets its own scroll key. Keep a separate pointer
          // to the article so the return button can resume this reading visit.
          state: createNavigationVisitState({
            historySource: { pageId: page?.id, visit },
          }),
        })
      },
      [navigate, page, pathname, inline, canOpenHistory, openHistory, visit],
    ),
    showPermalink: useCallback(() => {
      if (!page) return
      openDialog(DIALOG_PAGE_PERMALINK, { page })
    }, [page, openDialog]),
    deletePage: useCallback(() => {
      openDialog(DIALOG_DELETE_PAGE_CONFIRMATION, {
        onCloseAutoFocus: returnToPageActions,
        pageId: page?.id,
        redirectTo: getParentWikiRoutePath(page?.path || '/'),
      })
    }, [page, openDialog]),
    copyPage: useCallback(() => {
      if (!page) return
      openDialog(DIALOG_COPY_PAGE, {
        sourcePage: page,
        onCloseAutoFocus: returnToPageActions,
      })
    }, [page, openDialog]),
    isPinned,
    onPinToggle: useCallback(async () => {
      if (!page) return
      const version = await preparePageVersion(page.id, page.version)
      if (
        version === undefined ||
        useViewerStore.getState().page?.id !== page.id
      )
        return
      const newPinned = !isPinned
      pinPage(page.id, version, newPinned)
        .then((updated) => {
          refreshPageMetadata(page.id)
          setPinnedLocally(page.id, newPinned, updated.version)
          toast.success(
            isPinned ? t('pinned.unpinSuccess') : t('pinned.pinSuccess'),
          )
        })
        .catch(() => toast.error(t('pinned.pinError')))
    }, [page, isPinned, setPinnedLocally, t]),
  }

  useScrollRestoration(visit, loading)
  // Acknowledgements and presence updates must not restart scroll
  // restoration while someone is typing later in a long document.
  const scrollVisit = inline ? page?.id : page?.content
  useScrollToHeadline({ content: scrollVisit || '', isLoading: loading })
  const searchLocationUnavailable = useScrollToSearchQuery({
    content: scrollVisit,
    isLoading: loading,
  })
  useToolbarActions(actions)
  useSetPageTitle({ page, settled: notFound || !!error })

  useEffect(() => {
    if (isPagePathUpdate(useViewerStore.getState(), lookupPath, movedId)) {
      useViewerStore.setState({ lookupPath })
      return
    }
    void loadPageData(lookupPath)
  }, [lookupPath, movedId, createdId, loadPageData])

  // The tree carries paths for the entire subtree, including descendants
  // whose file versions did not change. Ignore unrelated and stale indexes.
  useEffect(
    () =>
      useTreeStore.subscribe((next, previous) => {
        const active = useViewerStore.getState().page
        if (!active || active.id === 'root') return
        const before = previous.byId[active.id]?.path
        const after = next.byId[active.id]?.path
        if (
          !before ||
          !after ||
          before === after ||
          toWikiLookupPath(before) !== toWikiLookupPath(active.path)
        )
          return
        useViewerStore.setState({ page: { ...active, path: after } })
      }),
    [],
  )

  // A rename or move changes the address, not the visit. Keep the editor,
  // selection, unsaved tools, query and heading in the same history entry.
  const path = page?.path && toWikiLookupPath(page.path)
  useEffect(() => {
    if (
      !path ||
      path === lookupPath ||
      !page?.id ||
      page.id === 'root' ||
      loading ||
      error ||
      notFound ||
      useViewerStore.getState().lookupPath !== lookupPath
    )
      return
    navigate(
      { pathname: '/' + path, search: location.search, hash: location.hash },
      {
        replace: true,
        state: {
          ...location.state,
          leafwikiVisitId: visit,
          leafwikiMovedPageId: page.id,
        },
      },
    )
  }, [
    path,
    page?.id,
    loading,
    error,
    notFound,
    lookupPath,
    navigate,
    location,
    visit,
  ])

  useEffect(() => {
    if (!page?.id) return
    openNode(page.id)
  }, [openNode, page?.id])

  const renderError = () => {
    if (!loading && notFound) {
      return (
        <Page404 allowCreate targetPath={getWikiTargetRoutePath(pathname)} />
      )
    }
    if (!loading && error) {
      return (
        <div
          className="flex flex-wrap items-center gap-3 py-6"
          data-testid="document-load-error"
        >
          <p role="alert" className="text-interface-text text-sm">
            {t('document.loadError')}
          </p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="min-h-10"
            onClick={() =>
              void loadPageData(page ? { pageId: page.id } : lookupPath)
            }
          >
            <RefreshCw aria-hidden />
            {t('document.retry')}
          </Button>
        </div>
      )
    }
    return null
  }

  const { entries: tocEntries, firstTitle } = useMemo(
    () => extractDocumentOutline(page?.content ?? ''),
    [page?.content],
  )
  const [attachments, setAttachments] = useState<PageAttachment[]>([])
  const managingFiles = useDialogsStore(
    (s) =>
      s.dialogType === DIALOG_ASSET_MANAGER &&
      s.dialogProps?.pageId === page?.id,
  )

  useEffect(() => {
    if (!page?.id) {
      setAttachments([])
      return
    }

    // A file-only upload or deletion invalidates the list without editing
    // the document. Re-read it on return, reusing the cache after cancel.
    if (managingFiles) return
    return watchPageAttachments(page.id, setAttachments)
  }, [page?.id, page?.version, managingFiles])

  const alwaysShowToc = useConfigStore((s) => s.pageDisplay.alwaysShowToc)
  // The scrolling metadata and paper share a reading width.
  const preferredWidth = useConfigStore((s) => s.pageDisplay.contentWidth)
  const contentWidth = focused ? 'wide' : preferredWidth
  const showToc = shouldShowToc(tocEntries.length, alwaysShowToc)
  const visibleTocEntries = useMemo(
    () => (showToc ? tocEntries : []),
    [showToc, tocEntries],
  )
  // One headings section (and so one scroll spy) for both the dropdown and
  // the side panel. Sections render in this order; see ADR-0021.
  const headingsSection = useHeadingsSection(visibleTocEntries)
  const highlightsSection = useHighlightsSection({
    inline,
    content: page?.content,
    isLoading: loading,
  })
  const pageDisplay = useConfigStore((s) => s.pageDisplay)
  const panelSections = useMemo(
    () =>
      withoutHiddenSections(
        [
          headingsSection,
          highlightsSection,
          buildAttachmentsSection(attachments, openDialog),
        ],
        hiddenPanelSectionIds(pageDisplay),
      ),
    [headingsSection, highlightsSection, attachments, openDialog, pageDisplay],
  )
  // Keep history in the subheader when there is no outline to browse.
  const hasSections = visiblePanelSections(panelSections).length > 0
  const showRightPane = !!page && hasSections && !focused
  const historyAction =
    canOpenHistory && !loading ? () => void openHistory() : undefined

  const toggleTocCollapsed = useTocPanelStore((state) => state.toggleCollapsed)

  useEffect(() => {
    if (!showRightPane) return

    const tocToggleHotkey = createHotkeyDefinition(
      'viewer.toc.toggle',
      toggleTocCollapsed,
    )
    registerHotkey(tocToggleHotkey)

    return () => unregisterHotkey(tocToggleHotkey)
  }, [showRightPane, toggleTocCollapsed, registerHotkey, unregisterHotkey])

  const editorName = displayUser(page?.metadata?.lastAuthor)
  const updatedRelative = formatRelativeTime(page?.metadata?.updatedAt)
  const updated =
    updatedRelative &&
    (editorName
      ? t('section.updatedByLabel', {
          editor: editorName,
          time: updatedRelative,
        })
      : t('section.updatedLabel', { time: updatedRelative }))
  // Keep the editor and its portals mounted through resizing, focus mode
  // and keyboard changes. Find keeps its separate row above the scroller.
  const density = useContext(DocumentBar)
  const subheaderRoot = useLayoutPortalsStore((state) => state.subheaderRoot)
  const foldFavorite = !focused && (density === 'small' || density === 'narrow')
  const foldFocus = inline && !focused && density === 'small'
  const favorite = page && isLoggedIn && (
    <FavoriteToggleButton
      ref={foldFavorite ? undefined : returnToTitle}
      pageId={page.id}
      size={16}
      className="page-viewer__favorite-toggle"
    />
  )
  const focusButton = inline && (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      ref={returnToTitle}
      className="document-focus"
      aria-pressed={focused}
      aria-label={focusLabel}
      title={focusLabel}
      data-testid="document-focus"
      onClick={() => setFocused(!focused)}
    >
      {focused ? <Minimize2 aria-hidden /> : <Maximize2 aria-hidden />}
    </Button>
  )
  const tocPaneRoot = useLayoutPortalsStore((state) => state.tocPaneRoot)

  // The bar spans the workspace independently of the reading width.
  const subheader =
    (page || loading) && !error && subheaderRoot
      ? createPortal(
          <div
            className="page-viewer__subheader print:hidden"
            data-inline={inline || undefined}
            ref={attachDocumentBar}
            data-document=""
          >
            <div className="page-viewer__subheader-inner">
              <div className="page-viewer__subheader-main">
                <div className="page-viewer__subheader-copy">
                  {page && (
                    <Breadcrumbs
                      updated={updated}
                      firstTitle={inline ? firstTitle : undefined}
                      favorite={foldFavorite ? favorite : null}
                      onFocusDocument={
                        foldFocus ? () => setFocused(true) : undefined
                      }
                      onRename={
                        readOnly || loading ? undefined : organization.rename
                      }
                    />
                  )}
                </div>
                {!foldFavorite && favorite}
              </div>
              {inline && (
                <div ref={setLiveBar} className="inline-bar print:hidden" />
              )}
              {canJoin && !inline && (
                <Button
                  variant="outline"
                  size="sm"
                  data-testid="live-open"
                  title={t('collaboration.open')}
                  aria-label={t('collaboration.open')}
                  onClick={() => setLiveId(page.id)}
                >
                  <Users aria-hidden />
                </Button>
              )}
              {page && (hasSections || historyAction) && (
                <div
                  className={cn(
                    'page-viewer__toc-button',
                    showRightPane && 'xl:hidden',
                  )}
                >
                  <TocDropdownButton
                    compact
                    historyTriggerRef={subheaderHistoryRef}
                    sections={panelSections}
                    onOpenHistory={historyAction}
                    historyOpen={historyOpen}
                  />
                </div>
              )}
              {!foldFocus && focusButton}
            </div>
          </div>,
          subheaderRoot,
        )
      : null

  const tocPane =
    showRightPane && page && !error && tocPaneRoot
      ? createPortal(
          <TocSidePanel
            historyTriggerRef={panelHistoryRef}
            sections={panelSections}
            onOpenHistory={historyAction}
            historyOpen={historyOpen}
          />,
          tocPaneRoot,
        )
      : null

  return (
    <>
      {subheader}
      {tocPane}
      {readOnly &&
        page &&
        !error &&
        findRoot &&
        findVisit === readerVisit &&
        createPortal(
          <ReaderFind key={page.id} onClose={() => setFindVisit(undefined)} />,
          findRoot,
        )}
      {canJoin && !inline && userId && !error && liveId === page.id && (
        <Suspense fallback={null}>
          <CollaborationDialog
            key={page.id}
            id={page.id}
            title={page.title}
            userId={userId}
            onClose={() => {
              setLiveId(null)
              void loadPageData({ pageId: page.id })
            }}
          />
        </Suspense>
      )}
      {page && !error && historyOpen && (
        <Suspense fallback={null}>
          <PageHistoryDrawer
            key={page.id}
            page={page}
            onClose={closeHistory}
            onRestored={onHistoryRestore}
          />
        </Suspense>
      )}
      {page && !error && !inline && (
        <div
          className="page-viewer__metadata-bar hidden sm:block print:hidden"
          data-content-width={contentWidth}
        >
          <div className="page-viewer__metadata-bar-inner">
            <PageMetadata page={page} />
          </div>
        </div>
      )}
      <div
        className="page-viewer"
        data-inline={inline || undefined}
        data-content-width={contentWidth}
      >
        {loading && !page && (
          <p role="status" className="text-muted-foreground text-sm">
            {t('treeActions.loading')}
          </p>
        )}
        {page && !error && (
          <div className="page-viewer__body">
            {searchLocationUnavailable && (
              <p
                role="status"
                data-testid="search-location-status"
                className="text-muted-foreground mb-3 text-sm"
              >
                {t('searchLocationUnavailable')}
              </p>
            )}
            {inline && <DocumentIdentity page={page} firstTitle={firstTitle} />}
            <article className="page-viewer__content">
              {inline && userId ? (
                <InlineBody
                  key={JSON.stringify([page.id, userId])}
                  page={page}
                  userId={userId}
                  bar={liveBar}
                />
              ) : (
                <MarkdownPreview content={page.content} path={page.path} />
              )}
              <EmptySectionChildrenList
                page={page}
                keepChildren={enableInlineEditing && enableCollaboration}
              />
            </article>
            <BacklinkInfo compact={inline} />
          </div>
        )}
        {renderError()}
      </div>
    </>
  )
}
