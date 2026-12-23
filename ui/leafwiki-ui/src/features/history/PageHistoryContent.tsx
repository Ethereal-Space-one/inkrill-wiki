import { Button } from '@/components/ui/button'
import { ListViewItem } from '@/components/ListView'
import { mapApiError, type ApiUiError } from '@/lib/api/errors'
import { type Page } from '@/lib/api/pages'
import { restoreRevision, type Revision } from '@/lib/api/revisions'
import { createNavigationVisitState } from '@/lib/navigationVisit'
import { buildHistoryUrl } from '@/lib/routePath'
import { useDateTimeFormat } from '@/lib/useDateTimeFormat'
import { useIsMobile } from '@/lib/useIsMobile'
import { useIsReadOnly } from '@/lib/useIsReadOnly'
import { useTreeStore } from '@/stores/tree'
import {
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { toast } from 'sonner'
import { FileText, History, Loader2 } from 'lucide-react'
import { useLinkStatusStore } from '../links/linkStatusStore'
import { useViewerStore } from '../viewer/viewer'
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
  revisions: Revision[]
}

function getPathLeaf(path: string) {
  const segments = path.split('/').filter(Boolean)
  return (segments[segments.length - 1] ?? path) || '/'
}

function ErrorNotice({ error }: { error: ApiUiError }) {
  return (
    <div className="page-history__error-notice">
      <div className="page-history__error-title">{error.message}</div>
    </div>
  )
}

function MetaChip({ children }: { children: ReactNode }) {
  return <span className="page-history__meta-chip">{children}</span>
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
  const { formatDateOnly, formatTimeOnly, formatDateTime, formatRelativeTime } =
    useDateTimeFormat()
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
  const restoreConflict = usePageHistoryStore((state) => state.restoreConflict)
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

  const revisionTriggerLabel = useCallback(
    (type: string) => {
      switch (type) {
        case 'content_update':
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
          return t('trigger.generic', { type })
      }
    },
    [t],
  )

  const revisionTitle = (revision: Revision) =>
    !revision.createdAt
      ? t('common.unknownTime')
      : formatTimeOnly(revision.createdAt) || revision.createdAt

  const authorLabel = (revision: Revision) =>
    revision.author?.username || revision.authorId || t('common.unknown')

  const formatTimestamp = (value?: string) =>
    value ? formatDateTime(value) || value : ''

  const selectedRevision = useMemo(
    () => revisions.find((item) => item.id === selectedRevisionId) ?? null,
    [revisions, selectedRevisionId],
  )

  const groupedRevisions = useMemo(() => {
    const groups: RevisionGroup[] = []
    revisions.forEach((revision) => {
      const label = revision.createdAt
        ? formatDateOnly(revision.createdAt) || t('common.unknown')
        : t('common.unknown')
      const lastGroup = groups[groups.length - 1]
      if (!lastGroup || lastGroup.label !== label) {
        groups.push({ label, revisions: [revision] })
        return
      }
      lastGroup.revisions.push(revision)
    })
    return groups
  }, [revisions, t, formatDateOnly])
  const isSelectedRevisionLatest =
    !!selectedRevision && selectedRevision.id === latestRevisionId

  const chips = useMemo(() => {
    if (!selectedRevision) return []

    const result = [
      t('chips.revisionSlug', { slug: selectedRevision.slug || '/' }),
      getPathLeaf(selectedRevision.path),
      revisionTriggerLabel(selectedRevision.type),
    ]

    if (pageSlug && pageSlug !== selectedRevision.slug) {
      result.unshift(t('chips.currentSlug', { slug: pageSlug }))
    }

    if (comparison) {
      result.push(
        t('chips.assetChangesCount', { count: comparison.assetChanges.length }),
      )
    } else if (snapshot) {
      result.push(t('chips.assetsCount', { count: snapshot.assets.length }))
    }

    return result
  }, [
    comparison,
    pageSlug,
    selectedRevision,
    snapshot,
    t,
    revisionTriggerLabel,
  ])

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

  const readyToRestore =
    !restoreLoading &&
    !listLoading &&
    !detailLoading &&
    !previewError &&
    !isSelectedRevisionLatest &&
    (!restoreConflict ||
      (comparisonMode === 'current' &&
        comparison?.base.revision.id === selectedRevisionId &&
        comparison?.target.revision.id === latestRevisionId))

  const handleRestore = async () => {
    if (!canRestore || !selectedRevision || !restoreBaseline || !readyToRestore)
      return

    const isViewingPage = () =>
      mounted.current &&
      usePageHistoryStore.getState().pageId === pageId &&
      useViewerStore.getState().page?.id === pageId

    setRestoreLoading(true)
    try {
      // In a previous-version comparison the selected revision is the
      // target, whereas in a current-version comparison it is the base.
      const chosen = [snapshot, comparison?.base, comparison?.target].find(
        (item) => item?.revision.id === selectedRevision.id,
      )
      const confirmed = await confirmRestoreRevision(
        selectedRevision,
        pageSlug || '',
        chosen?.assets.length,
      )
      const history = usePageHistoryStore.getState()
      if (
        confirmed !== true ||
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
        if (isViewingPage()) {
          await useLinkStatusStore.getState().fetchLinkStatusForPage(pageId)
          await reloadPageHistory(pageId, defaultTab)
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
      }
      toast.success(t('toasts.restoreSuccess'))
    } catch (err) {
      const mapped = mapApiError(err, t('toasts.restoreErrorFallback'))
      if (mapped.code === 'revision_restore_conflict') {
        const viewer = useViewerStore.getState()
        if (!isViewingPage() || !viewer.page) return
        await viewer.loadPageData({ pageId })
        if (isViewingPage()) {
          await reloadPageHistory(pageId, 'changes', selectedRevision.id)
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

    if (listError && revisions.length === 0) {
      return <ErrorNotice error={listError} />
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
      return <ErrorNotice error={previewError} />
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
        <ChangesPanel comparison={comparison} mode={comparisonMode} />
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

    if (listError && revisions.length === 0) {
      return (
        <div className="page-history__list-status">
          <ErrorNotice error={listError} />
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
            {group.revisions.map((revision) => {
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
                    }
                  }}
                  testId={`history-sidebar-revision-${revision.id}`}
                >
                  <div className="history-sidebar__item-heading">
                    <div className="history-sidebar__item-title">
                      {revisionTitle(revision)}
                    </div>
                    {revision.id === latestRevisionId ? (
                      <RevisionBadge
                        testId={`history-sidebar-revision-current-badge-${revision.id}`}
                      >
                        {t('list.activeVersionBadge')}
                      </RevisionBadge>
                    ) : null}
                  </div>
                  <div className="history-sidebar__item-meta flex items-center gap-2">
                    <span className="truncate">{authorLabel(revision)}</span>
                    <code className="shrink-0" title={revision.id}>
                      {revision.id.slice(0, 8)}
                    </code>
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

  return (
    <div className="page-history" data-testid={`${testidPrefix}-content`}>
      {isMobile && (
        <div className="markdown-editor__tabs" role="tablist">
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
                aria-selected={active}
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
              <div className="page-history__list-header">
                <div className="page-history__list-title">
                  <History className="h-4 w-4" />
                  {t('list.title')}
                </div>
              </div>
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
              <div className="page-history__header-title">
                {selectedRevision?.title || pageTitle}
              </div>
              {selectedRevision ? (
                <div className="page-history__header-subtitle">
                  {t('header.revisionBy', {
                    author: authorLabel(selectedRevision),
                    time:
                      formatRelativeTime(selectedRevision.createdAt) ||
                      formatTimestamp(selectedRevision.createdAt),
                  })}
                </div>
              ) : null}
              {selectedRevision ? (
                <div className="page-history__meta-chips">
                  {chips.map((chip) => (
                    <MetaChip key={chip}>{chip}</MetaChip>
                  ))}
                </div>
              ) : null}
              {structureChanges.length > 0 ? (
                <div
                  className="page-history__change-chips"
                  data-testid={`${testidPrefix}-structure-changes`}
                >
                  {structureChanges.map((change) => (
                    <ChangeChip
                      key={change.label}
                      label={change.label}
                      from={change.from}
                      to={change.to}
                    />
                  ))}
                </div>
              ) : null}
            </div>

            {canRestore && (
              <div className="page-history__actions">
                <Button
                  variant="default"
                  disabled={
                    !selectedRevision || !restoreBaseline || !readyToRestore
                  }
                  onClick={() => void handleRestore()}
                  data-testid={`${testidPrefix}-restore`}
                >
                  {restoreLoading
                    ? t('header.restoreLoading')
                    : isSelectedRevisionLatest
                      ? t('header.currentVersion')
                      : t('header.restore')}
                </Button>
              </div>
            )}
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
          <div className="page-history__tabs" role="tablist">
            {tabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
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
              className="border-surface-border flex flex-wrap gap-2 border-b px-4 py-2"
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

          <div className="page-history__detail-content custom-scrollbar">
            {renderDetailContent()}
          </div>
        </div>
      </div>
    </div>
  )
}
