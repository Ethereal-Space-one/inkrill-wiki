import { Button } from '@/components/ui/button'
import { ListViewItem } from '@/components/ListView'
import { sessionGuard } from '@/lib/api/browserSession'
import { mapApiError, type ApiUiError } from '@/lib/api/errors'
import { type Page } from '@/lib/api/pages'
import { restoreRevision, type Revision } from '@/lib/api/revisions'
import { createNavigationVisitState } from '@/lib/navigationVisit'
import { buildHistoryUrl } from '@/lib/routePath'
import { useDateTimeFormat } from '@/lib/useDateTimeFormat'
import { useIsMobile } from '@/lib/useIsMobile'
import { useIsReadOnly } from '@/lib/useIsReadOnly'
import { useSessionStore } from '@/stores/session'
import { useTreeStore } from '@/stores/tree'
import {
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { toast } from 'sonner'
import {
  Check,
  FileText,
  History,
  Loader2,
  RefreshCw,
  Undo2,
} from 'lucide-react'
import { useLinkStatusStore } from '../links/linkStatusStore'
import { useViewerStore } from '../viewer/viewer'
import { useRevisionTime } from './useRevisionTime'
import { confirmRestoreRevision } from './restoreRevisionDialogState'
import {
  type HistoryTab,
  loadMorePageHistory,
  reloadPageHistory,
  usePageHistoryStore,
} from './pageHistory'
import {
  AssetsPanel,
  ChangeChip,
  ChangesPanel,
  PreviewPanel,
  RawTextPanel,
} from './RevisionDetailPanels'

import './history.css'

export type PageHistoryContentProps = {
  pageId: string
  pageTitle: string
  pageSlug?: string
  defaultTab?: HistoryTab
  onRestored?: (page: Page) => void
  testidPrefix?: string
}

const DEFAULT_HISTORY_LIST_WIDTH = 345
const MIN_HISTORY_LIST_WIDTH = 220
const MAX_HISTORY_LIST_WIDTH = 800
const HISTORY_LIST_WIDTH_KEY = 'leafwiki-history-list-width'

function getInitialHistoryListWidth() {
  if (typeof window === 'undefined') return DEFAULT_HISTORY_LIST_WIDTH

  try {
    const stored = window.localStorage.getItem(HISTORY_LIST_WIDTH_KEY)
    const width = Number.parseInt(stored ?? '', 10)
    if (Number.isNaN(width)) return DEFAULT_HISTORY_LIST_WIDTH
    return Math.min(
      MAX_HISTORY_LIST_WIDTH,
      Math.max(MIN_HISTORY_LIST_WIDTH, width),
    )
  } catch {
    return DEFAULT_HISTORY_LIST_WIDTH
  }
}

// --- Revision list types and helpers ---
// Helpers that need translation or the user's date-format preference are
// defined inside PageHistoryContent (or the relevant detail sub-component)
// via useTranslation() / useDateTimeFormat(), so they stay reactive to a
// language or format change while the view is mounted. Only preference-free
// pure helpers live at module scope.

type RevisionGroup = {
  label: string
  revisions: Array<{ revision: Revision; offset: number }>
}

function ErrorNotice({
  error,
  onRetry,
}: {
  error: ApiUiError
  onRetry?: () => void
}) {
  const { t } = useTranslation('history')
  return (
    <div
      role="alert"
      className="page-history__error-notice flex flex-wrap items-center justify-between gap-2 wrap-anywhere"
    >
      <div className="page-history__error-title">{error.message}</div>
      {onRetry && (
        <Button size="sm" variant="outline" onClick={onRetry}>
          <RefreshCw aria-hidden />
          {t('common.retry')}
        </Button>
      )}
    </div>
  )
}

function navigateTabs(event: KeyboardEvent<HTMLDivElement>) {
  if (event.altKey || event.metaKey || event.ctrlKey) return
  const tabs = Array.from(
    event.currentTarget.querySelectorAll<HTMLButtonElement>(
      'button[role="tab"]',
    ),
  )
  const index = tabs.findIndex((tab) => tab === event.target)
  if (index < 0) return
  let next: number
  switch (event.key) {
    case 'ArrowRight':
      next = (index + 1) % tabs.length
      break
    case 'ArrowLeft':
      next = (index + tabs.length - 1) % tabs.length
      break
    case 'Home':
      next = 0
      break
    case 'End':
      next = tabs.length - 1
      break
    default:
      return
  }
  event.preventDefault()
  event.stopPropagation()
  tabs[next].focus()
  tabs[next].click()
}

function RevisionBadge({
  children,
  testId,
}: {
  children: ReactNode
  testId?: string
}) {
  return (
    <span className="history-sidebar__badge" data-testid={testId}>
      {children}
    </span>
  )
}

function EmptyState({ title, message }: { title: string; message: string }) {
  return (
    <div className="page-history__empty-state">
      <div className="page-history__empty-state-title">{title}</div>
      <div className="page-history__empty-state-message">{message}</div>
    </div>
  )
}

export function PageHistoryContent({
  pageId,
  pageTitle,
  pageSlug,
  defaultTab = 'preview',
  onRestored,
  testidPrefix = 'page-history',
}: PageHistoryContentProps) {
  const { t } = useTranslation('history')
  const canRestore = !useIsReadOnly()
  const tabGroupId = useId()
  const mobileDetailTab = useRef<HTMLButtonElement>(null)
  const { formatDateOnly } = useDateTimeFormat()
  const revisionTime = useRevisionTime()
  const navigate = useNavigate()
  const isMobile = useIsMobile()
  const loadedPageId = usePageHistoryStore((state) => state.pageId)
  const revisions = usePageHistoryStore((state) => state.revisions)
  const selectedRevisionId = usePageHistoryStore(
    (state) => state.selectedRevisionId,
  )
  const snapshot = usePageHistoryStore((state) => state.snapshot)
  const comparison = usePageHistoryStore((state) => state.comparison)
  const activeTab = usePageHistoryStore((state) => state.activeTab)
  const comparisonMode = usePageHistoryStore((state) => state.comparisonMode)
  const setComparisonMode = usePageHistoryStore(
    (state) => state.setComparisonMode,
  )
  const listLoading = usePageHistoryStore((state) => state.listLoading)
  const previewLoading = usePageHistoryStore((state) => state.previewLoading)
  const compareLoading = usePageHistoryStore((state) => state.compareLoading)
  const listError = usePageHistoryStore((state) => state.listError)
  const latestRevisionId = usePageHistoryStore(
    (state) => state.latestRevisionId,
  )
  const previewError = usePageHistoryStore((state) => state.previewError)
  const setActiveTab = usePageHistoryStore((state) => state.setActiveTab)
  const nextCursor = usePageHistoryStore((state) => state.nextCursor)
  const loadingMore = usePageHistoryStore((state) => state.loadingMore)
  const selectRevision = usePageHistoryStore((state) => state.selectRevision)
  const restoreBaseline = usePageHistoryStore((state) => state.restoreBaseline)
  const initialSelection = usePageHistoryStore(
    (state) => state.initialSelection,
  )
  const restoreConflict = typeof initialSelection === 'object'
  const retryDetail = usePageHistoryStore((state) => state.retryDetail)
  const [restoreLoading, setRestoreLoading] = useState(false)
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const [listWidth, setListWidth] = useState(getInitialHistoryListWidth)
  const [isResizingList, setIsResizingList] = useState(false)
  const [isListResizeHovered, setIsListResizeHovered] = useState(false)
  const [mobileListVisible, setMobileListVisible] = useState(true)
  const resizeHandlersRef = useRef<{
    onMouseMove: (event: MouseEvent) => void
    onMouseUp: () => void
  } | null>(null)

  // Creation/copy also use content_update. Never infer creation from
  // the oldest visible row: older revisions may be pruned or paginated.
  function description(revision: Revision, previous?: Revision) {
    switch (revision.type) {
      case 'content_update':
        if (
          revision.summary === 'page created' ||
          revision.summary === 'page created via ensure path'
        )
          return t('trigger.created')
        if (revision.summary === 'page copied') return t('trigger.copied')
        if (
          revision.contentHash &&
          previous?.contentHash === revision.contentHash
        )
          return t('trigger.properties')
        return t('trigger.contentUpdate')
      case 'asset_update':
        return t('trigger.assetUpdate')
      case 'structure_update':
        return t('trigger.structureUpdate')
      case 'restore':
        return t('trigger.restore')
      case 'delete':
        return t('trigger.delete')
      default:
        return t('trigger.generic', { type: revision.type })
    }
  }

  const authorLabel = (revision: Revision) =>
    revision.author?.username || revision.authorId || t('common.unknown')

  const selectedOffset = revisions.findIndex(
    (item) => item.id === selectedRevisionId,
  )
  const selectedRevision = revisions[selectedOffset]
  const groupedRevisions = useMemo(() => {
    const groups: RevisionGroup[] = []
    revisions.forEach((revision, offset) => {
      const label = revision.createdAt
        ? formatDateOnly(revision.createdAt) || t('common.unknown')
        : t('common.unknown')
      const lastGroup = groups[groups.length - 1]
      if (!lastGroup || lastGroup.label !== label) {
        groups.push({ label, revisions: [{ revision, offset }] })
        return
      }
      lastGroup.revisions.push({ revision, offset })
    })
    return groups
  }, [revisions, t, formatDateOnly])
  const isSelectedRevisionLatest =
    !!selectedRevision && selectedRevision.id === latestRevisionId

  const structureChanges = useMemo(() => {
    if (!comparison) return []

    const changes: Array<{ label: string; from: string; to: string }> = []

    if (comparison.base.revision?.title !== comparison.target.revision?.title) {
      changes.push({
        label: t('header.titleLabel'),
        from: comparison.base.revision?.title || t('header.emptyValue'),
        to: comparison.target.revision?.title || t('header.emptyValue'),
      })
    }

    if (comparison.base.revision.path !== comparison.target.revision.path) {
      changes.push({
        label: t('header.slugLabel'),
        from: comparison.base.revision.path || t('header.emptyValue'),
        to: comparison.target.revision.path || t('header.emptyValue'),
      })
    }

    if (comparison.base.revision.kind !== comparison.target.revision.kind) {
      const kindLabel = (kind: string) =>
        kind === 'page' || kind === 'section' ? t(`header.kinds.${kind}`) : kind
      changes.push({
        label: t('header.kindLabel'),
        from: kindLabel(comparison.base.revision.kind),
        to: kindLabel(comparison.target.revision.kind),
      })
    }

    return changes
  }, [comparison, t])

  // Preview is first and the default active tab so users immediately see the
  // rendered content of the selected revision without an extra click.
  const tabs: { id: HistoryTab; label: string }[] = [
    { id: 'preview', label: t('tabs.preview') },
    { id: 'changes', label: t('tabs.changes') },
    { id: 'raw', label: t('tabs.raw') },
    { id: 'assets', label: t('tabs.assets') },
  ]

  const detailLoading =
    activeTab === 'changes' ? compareLoading : previewLoading

  useEffect(() => {
    if (!isMobile) {
      setMobileListVisible(true)
      return
    }

    if (selectedRevisionId) {
      setMobileListVisible(false)
    }
  }, [isMobile, selectedRevisionId])

  useEffect(() => {
    if (!isResizingList || !resizeHandlersRef.current) return

    const { onMouseMove, onMouseUp } = resizeHandlersRef.current
    document.addEventListener('mousemove', onMouseMove)
    document.addEventListener('mouseup', onMouseUp)

    return () => {
      document.removeEventListener('mousemove', onMouseMove)
      document.removeEventListener('mouseup', onMouseUp)
    }
  }, [isResizingList])

  useEffect(
    () => () => {
      if (!resizeHandlersRef.current) return

      const { onMouseMove, onMouseUp } = resizeHandlersRef.current
      document.removeEventListener('mousemove', onMouseMove)
      document.removeEventListener('mouseup', onMouseUp)
    },
    [],
  )

  // The selected version can be on either side of a comparison.
  const chosen = [snapshot, comparison?.base, comparison?.target].find(
    (item) =>
      item?.revision.pageId === pageId &&
      item.revision.id === selectedRevisionId,
  )
  const readyToRestore =
    !!chosen &&
    !restoreLoading &&
    !listLoading &&
    !detailLoading &&
    !previewError &&
    !isSelectedRevisionLatest &&
    (!restoreConflict ||
      (comparisonMode === 'current' &&
        comparison?.base.revision.id === selectedRevisionId &&
        comparison?.target.revision.id === latestRevisionId))

  const handleRestore = async (trigger: HTMLButtonElement) => {
    if (!canRestore || !selectedRevision || !restoreBaseline || !readyToRestore)
      return

    const sameSession = sessionGuard()
    const requester = useSessionStore.getState().user
    const isViewingPage = () =>
      mounted.current &&
      usePageHistoryStore.getState().pageId === pageId &&
      useViewerStore.getState().page?.id === pageId

    setRestoreLoading(true)
    try {
      const confirmed = await confirmRestoreRevision(
        selectedRevision,
        pageSlug || '',
        chosen.assets.length,
        () => {
          if (
            trigger.isConnected &&
            usePageHistoryStore.getState().selectedRevisionId ===
              selectedRevision.id
          )
            trigger.focus()
        },
      )
      const history = usePageHistoryStore.getState()
      const currentUser = useSessionStore.getState().user
      if (
        confirmed !== true ||
        !sameSession() ||
        requester?.id !== currentUser?.id ||
        requester?.role !== currentUser?.role ||
        !isViewingPage() ||
        history.restoreBaseline !== restoreBaseline ||
        history.selectedRevisionId !== selectedRevision.id
      )
        return

      const restoredPage = await restoreRevision(
        pageId,
        selectedRevision.id,
        restoreBaseline,
      )

      await useTreeStore.getState().reloadTree()
      if (isViewingPage()) {
        await useViewerStore.getState().loadPageData({ pageId })
      }
      if (isViewingPage()) {
        await useLinkStatusStore.getState().fetchLinkStatusForPage(pageId)
      }
      if (isViewingPage()) {
        await reloadPageHistory(pageId, defaultTab, 'latest')
      }
      if (isViewingPage()) {
        if (onRestored) {
          onRestored(restoredPage)
        } else {
          navigate(buildHistoryUrl(restoredPage.path), {
            replace: true,
            state: createNavigationVisitState(),
          })
        }
      }
      toast.success(t('toasts.restoreSuccess'))
    } catch (err) {
      const mapped = mapApiError(err, t('toasts.restoreErrorFallback'))
      if (mapped.code === 'revision_restore_conflict') {
        const viewer = useViewerStore.getState()
        if (!isViewingPage() || !viewer.page) return
        await viewer.loadPageData({ pageId })
        if (isViewingPage()) {
          await reloadPageHistory(pageId, 'changes', {
            conflictTarget: selectedRevision.id,
          })
        }
        return
      }
      if (
        mapped.code === 'revision_restore_assets_missing' ||
        mapped.code === 'revision_restore_content_missing' ||
        mapped.code === 'revision_restore_revision_not_found'
      ) {
        toast.error(t('errors.restoreMissing'))
      } else if (mapped.code === 'revision_restore_failed') {
        toast.error(t('errors.restoreFailed'))
      } else {
        toast.error(mapped.message)
      }
    } finally {
      setRestoreLoading(false)
    }
  }

  const handleListResize = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (isMobile) return

    event.preventDefault()
    event.stopPropagation()

    const startX = event.clientX
    const startWidth = listWidth
    let width = startWidth

    const onMouseMove = (moveEvent: MouseEvent) => {
      const delta = moveEvent.clientX - startX
      const viewportWidth = window.innerWidth
      const maxWidth = Math.min(viewportWidth - 320, MAX_HISTORY_LIST_WIDTH)
      width = Math.min(
        maxWidth,
        Math.max(MIN_HISTORY_LIST_WIDTH, startWidth + delta),
      )

      setListWidth(width)
    }

    const onMouseUp = () => {
      setIsResizingList(false)
      setIsListResizeHovered(false)
      resizeHandlersRef.current = null
      if (width === startWidth) return
      try {
        window.localStorage.setItem(HISTORY_LIST_WIDTH_KEY, String(width))
      } catch {
        // Keep the chosen width for this view if storage is full or blocked.
      }
    }

    resizeHandlersRef.current = { onMouseMove, onMouseUp }
    setIsResizingList(true)
  }

  const renderDetailContent = () => {
    if (listLoading) {
      return (
        <div className="page-history__loading-state">
          {t('detail.loadingHistory')}
        </div>
      )
    }

    if (!selectedRevision) {
      return (
        <EmptyState
          title={t('detail.noRevisionSelectedTitle')}
          message={t('detail.noRevisionSelectedMessage')}
        />
      )
    }

    if (detailLoading && !(activeTab === 'changes' ? comparison : snapshot)) {
      return (
        <div className="page-history__loading-state">
          {activeTab === 'changes'
            ? t('detail.loadingDiff')
            : t('detail.loadingPreview')}
        </div>
      )
    }

    if (previewError) {
      return <ErrorNotice error={previewError} onRetry={retryDetail} />
    }

    if (activeTab === 'preview') {
      return snapshot ? (
        <PreviewPanel snapshot={snapshot} />
      ) : (
        <div className="page-history__empty-message page-history__empty-message--padded">
          {t('detail.noPreview')}
        </div>
      )
    }

    if (activeTab === 'changes') {
      if (isSelectedRevisionLatest && comparisonMode === 'current') {
        return (
          <div className="page-history__empty-message page-history__empty-message--padded">
            {t('detail.noChangesFromCurrent')}
          </div>
        )
      }

      return comparison ? (
        <ChangesPanel comparison={comparison} mode={comparisonMode}>
          {structureChanges.length > 0 && (
            <div
              className="page-history__change-chips"
              data-testid={`${testidPrefix}-structure-changes`}
            >
              {structureChanges.map((change) => (
                <ChangeChip key={change.label} {...change} />
              ))}
            </div>
          )}
        </ChangesPanel>
      ) : (
        <div className="page-history__empty-message page-history__empty-message--padded">
          {t(
            comparisonMode === 'previous'
              ? 'detail.noPreviousRevision'
              : 'detail.noComparisonData',
          )}
        </div>
      )
    }

    if (activeTab === 'raw') {
      return snapshot ? (
        <RawTextPanel snapshot={snapshot} />
      ) : (
        <div className="page-history__empty-message page-history__empty-message--padded">
          {t('detail.noRawText')}
        </div>
      )
    }

    return snapshot ? (
      <AssetsPanel snapshot={snapshot} />
    ) : (
      <div className="page-history__empty-message page-history__empty-message--padded">
        {t('detail.noAssetData')}
      </div>
    )
  }

  const renderRevisionList = () => {
    if (listLoading) {
      return (
        <div className="page-history__list-status">
          <Loader2 className="h-4 w-4 animate-spin" />
          {t('list.loading')}
        </div>
      )
    }

    if (revisions.length === 0) {
      return (
        <div className="page-history__list-status">
          {latestRevisionId
            ? t('list.emptyWithLatest')
            : t('list.emptyNoLatest')}
        </div>
      )
    }

    return (
      <>
        {groupedRevisions.map((group) => (
          <div key={group.label} className="history-sidebar__group">
            <div className="history-sidebar__group-label">{group.label}</div>
            {group.revisions.map(({ revision, offset }) => {
              const selected = revision.id === selectedRevisionId

              return (
                <ListViewItem
                  key={revision.id}
                  active={selected}
                  className="history-sidebar__item"
                  onClick={() => {
                    selectRevision(revision.id)
                    if (isMobile) {
                      setMobileListVisible(false)
                      mobileDetailTab.current?.focus()
                    }
                  }}
                  testId={`history-sidebar-revision-${revision.id}`}
                >
                  <div className="history-sidebar__item-heading">
                    <div className="history-sidebar__item-title flex items-center gap-1">
                      {selected && <Check aria-hidden size={15} />}
                      <time
                        dateTime={revision.createdAt}
                        className="tabular-nums"
                      >
                        {revisionTime(revision.createdAt)}
                      </time>
                    </div>
                    {revision.id === latestRevisionId ? (
                      <RevisionBadge
                        testId={`history-sidebar-revision-current-badge-${revision.id}`}
                      >
                        {t('list.activeVersionBadge')}
                      </RevisionBadge>
                    ) : (
                      <span className="text-muted-foreground text-xs">
                        {t('list.offset', { count: offset })}
                      </span>
                    )}
                  </div>
                  <div className="history-sidebar__item-meta flex flex-wrap items-center gap-x-2">
                    <span className="text-foreground">
                      {description(revision, revisions[offset + 1])}
                    </span>
                    <span className="truncate" title={authorLabel(revision)}>
                      {authorLabel(revision)}
                    </span>
                  </div>
                </ListViewItem>
              )
            })}
          </div>
        ))}

        {listError && (
          <div className="page-history__list-status">
            <ErrorNotice error={listError} />
          </div>
        )}

        {nextCursor ? (
          <div className="history-sidebar__load-more">
            <Button
              variant="outline"
              className="w-full"
              onClick={() => void loadMorePageHistory()}
              disabled={loadingMore}
            >
              {loadingMore ? t('list.loadMoreLoading') : t('list.loadMore')}
            </Button>
          </div>
        ) : null}
      </>
    )
  }

  if (loadedPageId !== pageId) {
    return (
      <div className="page-history__loading-state" role="status">
        {t('detail.loadingHistory')}
      </div>
    )
  }

  if (listError && !revisions.length) {
    return (
      <div className="p-4">
        <ErrorNotice
          error={listError}
          onRetry={() =>
            void reloadPageHistory(pageId, activeTab, initialSelection)
          }
        />
      </div>
    )
  }

  return (
    <div className="page-history" data-testid={`${testidPrefix}-content`}>
      {isMobile && (
        <div
          className="markdown-editor__tabs"
          role="tablist"
          aria-label={t('list.title')}
          onKeyDown={navigateTabs}
        >
          {(
            [
              {
                id: 'list',
                label: t('tabs.mobileRevisions'),
                icon: <History size={16} />,
              },
              {
                id: 'detail',
                label: t('tabs.mobileDetails'),
                icon: <FileText size={16} />,
              },
            ] as const
          ).map((tab) => {
            const active =
              tab.id === 'list' ? mobileListVisible : !mobileListVisible
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                ref={tab.id === 'detail' ? mobileDetailTab : undefined}
                aria-selected={active}
                tabIndex={active ? 0 : -1}
                onClick={() => setMobileListVisible(tab.id === 'list')}
                className={
                  active
                    ? 'markdown-editor__tab-button markdown-editor__tab-button--active'
                    : 'markdown-editor__tab-button markdown-editor__tab-button--inactive'
                }
              >
                {tab.icon}
                {tab.label}
              </button>
            )
          })}
        </div>
      )}
      <div className="page-history__workspace">
        {(mobileListVisible || !isMobile) && (
          <>
            <div
              className="page-history__panel page-history__panel--list"
              data-testid={`${testidPrefix}-list`}
              style={isMobile ? undefined : { width: `${listWidth}px` }}
            >
              {!isMobile && (
                <div className="page-history__list-header">
                  <div className="page-history__list-title">
                    <History className="h-4 w-4" />
                    {t('tabs.mobileRevisions')}
                  </div>
                </div>
              )}
              <div className="page-history__list-scroll custom-scrollbar">
                {renderRevisionList()}
              </div>
            </div>

            {!isMobile && (
              <div
                className="page-history__panel-resizer"
                onMouseDown={handleListResize}
                onMouseEnter={() => setIsListResizeHovered(true)}
                onMouseLeave={() => {
                  if (!resizeHandlersRef.current) setIsListResizeHovered(false)
                }}
                role="separator"
                aria-orientation="vertical"
                aria-label={t('list.resizeAriaLabel')}
                data-testid={`${testidPrefix}-list-resize-handle`}
              >
                <div
                  className={`page-history__panel-resize-handle ${
                    isListResizeHovered || isResizingList
                      ? 'page-history__panel-resize-handle--hover'
                      : 'page-history__panel-resize-handle--default'
                  }`}
                />
              </div>
            )}
          </>
        )}

        {/* Right panel: selected revision detail */}
        <div
          className={`page-history__panel page-history__panel--detail ${
            isMobile && mobileListVisible
              ? 'page-history__panel--detail-hidden'
              : ''
          }`}
        >
          <div className="page-history__header">
            <div className="page-history__header-copy">
              <div
                className="page-history__header-title"
                title={selectedRevision?.title || pageTitle}
              >
                {selectedRevision?.title || pageTitle}
              </div>
              {selectedRevision && (
                <details
                  className="page-history__revision-info"
                  key={selectedRevision.id}
                >
                  <summary title={t('header.details')}>
                    <span className="sr-only">{t('header.details')} </span>
                    {!isSelectedRevisionLatest && (
                      <>{t('list.offset', { count: selectedOffset })} · </>
                    )}
                    {revisionTime(selectedRevision.createdAt, true)} ·{' '}
                    {authorLabel(selectedRevision)}
                  </summary>
                  <div className="page-history__revision-meta">
                    <div>{selectedRevision.title}</div>
                    <div>
                      {description(
                        selectedRevision,
                        revisions[selectedOffset + 1],
                      )}
                      {chosen && (
                        <>
                          {' '}
                          ·{' '}
                          {t('chips.assetsCount', {
                            count: chosen.assets.length,
                          })}
                        </>
                      )}
                    </div>
                    <div>
                      {t('header.path', { path: selectedRevision.path || '/' })}
                    </div>
                    {pageSlug && pageSlug !== selectedRevision.slug && (
                      <div>{t('chips.currentSlug', { slug: pageSlug })}</div>
                    )}
                    <div>
                      {t('header.id')} <code>{selectedRevision.id}</code>
                    </div>
                  </div>
                </details>
              )}
            </div>
            {isSelectedRevisionLatest ? (
              <RevisionBadge testId={`${testidPrefix}-current-badge`}>
                {t('header.currentVersion')}
              </RevisionBadge>
            ) : canRestore && selectedRevision ? (
              <Button
                size="sm"
                variant="outline"
                className="shrink-0"
                disabled={!restoreBaseline || !readyToRestore}
                onClick={(event) => void handleRestore(event.currentTarget)}
                data-testid={`${testidPrefix}-restore`}
              >
                {restoreLoading ? (
                  <Loader2 aria-hidden className="motion-safe:animate-spin" />
                ) : (
                  <Undo2 aria-hidden />
                )}
                {restoreLoading
                  ? t('header.restoreLoading')
                  : t('header.restore')}
              </Button>
            ) : null}
          </div>

          {restoreConflict && (
            <div
              role="alert"
              className="page-history__error-notice"
              data-testid={`${testidPrefix}-restore-conflict`}
            >
              {t('errors.restoreConflict')}
            </div>
          )}
          <div
            className="page-history__tabs"
            role="tablist"
            aria-label={t('header.details')}
            onKeyDown={navigateTabs}
          >
            {tabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                id={`${tabGroupId}-${tab.id}`}
                aria-controls={`${tabGroupId}-detail`}
                tabIndex={activeTab === tab.id ? 0 : -1}
                aria-selected={activeTab === tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={
                  activeTab === tab.id
                    ? 'page-history__tab-button page-history__tab-button--active'
                    : 'page-history__tab-button page-history__tab-button--inactive'
                }
                data-testid={`${testidPrefix}-${tab.id}-tab`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {activeTab === 'changes' && selectedRevision && (
            <div
              className="page-history__comparison"
              role="group"
              aria-label={t('changes.compareLabel')}
            >
              <Button
                size="sm"
                variant={comparisonMode === 'previous' ? 'secondary' : 'ghost'}
                aria-pressed={comparisonMode === 'previous'}
                onClick={() => setComparisonMode('previous')}
              >
                {t('changes.comparePrevious')}
              </Button>
              <Button
                size="sm"
                variant={comparisonMode === 'current' ? 'secondary' : 'ghost'}
                aria-pressed={comparisonMode === 'current'}
                onClick={() => setComparisonMode('current')}
              >
                {t('changes.compareCurrent')}
              </Button>
            </div>
          )}

          <div
            key={JSON.stringify([
              selectedRevisionId,
              activeTab,
              comparisonMode,
            ])}
            id={`${tabGroupId}-detail`}
            role="tabpanel"
            tabIndex={0}
            aria-labelledby={`${tabGroupId}-${activeTab}`}
            aria-busy={listLoading || detailLoading}
            className="page-history__detail-content custom-scrollbar"
          >
            {renderDetailContent()}
          </div>
        </div>
      </div>
    </div>
  )
}
