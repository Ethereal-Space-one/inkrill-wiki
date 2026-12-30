import { SettingsSearchInput } from '../settings/ManagementFilter'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import {
  countPlanIssues,
  getImportOutcome,
  type ImportPlan,
  type ImportPlanItem,
  type ImportResult,
} from '@/lib/api/import'
import { sessionGuard } from '@/lib/api/browserSession'
import i18next from '@/lib/i18n'
import { createNavigationVisitState } from '@/lib/navigationVisit'
import { useImportStore } from '@/stores/import'
import {
  Check,
  Loader2,
  PlayIcon,
  TriangleAlert,
  UploadIcon,
  XIcon,
} from 'lucide-react'
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { Trans } from 'react-i18next'
import { Link, useLocation, useNavigate, useNavigationType } from 'react-router'
import { useSetTitle } from '../viewer/setTitle'
import ArchivePicker from './ArchivePicker'
import {
  filterResultItems,
  getClearButtonLabelKey,
  getImportedPageRoute,
  getImportProgress,
  getImportStep,
  getNextActionKey,
  getStatusLabelKey,
  getStatusPillClass,
  reviewConflicts,
  type ConflictEdit,
  type ResultFilter,
} from './importerState'

const t = (key: string, opts?: Record<string, unknown>) =>
  i18next.t(key, { ...opts, ns: 'importer' })

function getPlanActionLabel(action: 'create' | 'update' | 'skip'): string {
  switch (action) {
    case 'create':
      return t('planActions.create')
    case 'update':
      return t('planActions.update')
    case 'skip':
      return t('planActions.skip')
  }
}

function getPlanActionClass(action: 'create' | 'update' | 'skip'): string {
  switch (action) {
    case 'create':
      return 'settings__pill settings__pill-success'
    case 'update':
      return 'settings__pill settings__pill-warning'
    case 'skip':
      return 'settings__pill settings__pill-warning'
  }
}

const resultPill = {
  created: 'settings__pill-success',
  updated: 'settings__pill-success',
  skipped: 'settings__pill-warning',
  failed: 'settings__pill-error',
}

const resultPriority = { failed: 0, skipped: 1, created: 2, updated: 2 }

function ImportSummary({
  created,
  updated,
  skipped,
  failed,
  hasOmissions,
}: {
  created: number
  updated: number
  skipped: number
  failed?: number
  hasOmissions?: boolean
}) {
  const preview = failed === undefined
  const entries = [
    {
      label: t(preview ? 'plan.willCreate' : 'resultItems.filter.created'),
      count: created,
    },
    {
      label: t(preview ? 'plan.willUpdate' : 'resultItems.filter.updated'),
      count: updated,
      emphasis: preview && updated ? 'order-[-1] text-warning' : '',
    },
    {
      label: t(preview ? 'plan.willSkip' : 'resultItems.filter.skipped'),
      count: skipped,
      emphasis: skipped ? 'order-[-1] text-warning' : '',
    },
    {
      label: t(
        hasOmissions ? 'result.writeFailures' : 'resultItems.filter.failed',
      ),
      count: failed,
      emphasis: failed ? 'order-[-2] text-error' : '',
    },
  ]
  return (
    <dl
      className="border-surface-border flex flex-wrap gap-x-6 gap-y-1 border-y py-3 text-sm"
      aria-live="polite"
    >
      {entries.map(
        ({ label, count, emphasis }) =>
          count !== undefined && (
            <div
              key={label}
              className={`flex items-baseline gap-1.5 ${emphasis ?? ''}`}
            >
              <dt>{label}</dt>
              <dd className="text-base font-semibold tabular-nums">{count}</dd>
            </div>
          ),
      )}
    </dl>
  )
}

function PlanIssues({ plan }: { plan: ImportPlan }) {
  const total = countPlanIssues(plan)
  if (!total) return null
  return (
    <div role="alert" className="importer__callout wrap-anywhere">
      <strong className="text-error flex items-center gap-2">
        <TriangleAlert aria-hidden className="size-4 shrink-0" />
        {t('plan.excludedTitle', { total })}
      </strong>
      {plan.plan_issues?.length ? (
        <ul className="max-h-48 overflow-auto">
          {plan.plan_issues.map(({ source_path, reason }) => (
            <li key={source_path}>
              <code>{source_path}</code>{' '}
              {t(
                reason === 'invalid_path'
                  ? 'plan.invalidPath'
                  : 'plan.unavailable',
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p>{t('plan.legacyIssues')}</p>
      )}
    </div>
  )
}

// Keep just the last opened result in this tab. Search terms may contain
// private archive paths and must never be written into the URL or storage.
type ResultVisit = {
  entry: string
  planId: string
  source: string
  filter: ResultFilter
  search: string
  current: () => boolean
}
let lastVisit: ResultVisit | undefined

function ResultRow({
  onOpen,
  restore,

  item,
  planItem,
}: {
  item: ImportResult['items'][number]
  planItem?: ImportPlanItem
  onOpen: () => void
  restore: boolean
}) {
  const link = useRef<HTMLAnchorElement>(null)
  useEffect(() => {
    if (!restore || !link.current) return
    link.current.focus()
    link.current.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }, [restore])
  const outcome = getImportOutcome(item)
  const route = getImportedPageRoute(item)
  return (
    <tr className="settings__table-row">
      <td className="settings__table-cell wrap-anywhere">{item.source_path}</td>
      <td className="settings__table-cell">
        <span aria-hidden className="text-muted mr-2 sm:hidden">
          {t('resultItems.resultingPage')}
        </span>
        <span className="font-mono wrap-anywhere select-all">
          {item.target_path}
        </span>
      </td>
      <td className="settings__table-cell">
        <span
          className={`settings__pill whitespace-nowrap ${resultPill[outcome]}`}
        >
          {outcome === 'failed'
            ? t('resultActions.needsAttention')
            : t(`resultActions.${outcome}`)}
        </span>
      </td>
      <td className="settings__table-cell importer__details-cell wrap-anywhere">
        {route ? (
          <Link
            ref={link}
            to={route}
            onClick={(event) => {
              if (
                !event.defaultPrevented &&
                event.button === 0 &&
                !event.metaKey &&
                !event.ctrlKey &&
                !event.altKey &&
                !event.shiftKey
              )
                onOpen()
            }}
            aria-label={`${t('resultItems.openPage')} ${item.target_path}`}
            state={createNavigationVisitState()}
            className="text-brand inline-flex min-h-7 items-center font-medium whitespace-nowrap underline underline-offset-2"
          >
            {t('resultItems.openPage')}
          </Link>
        ) : outcome === 'failed' ? (
          <>
            {item.error && <div className="text-error">{item.error}</div>}
            {t('resultItems.retryFailed')}
          </>
        ) : outcome === 'skipped' ? (
          t(
            planItem?.omitted
              ? 'resultItems.skipByChoice'
              : planItem?.exists
                ? 'resultItems.skipExisting'
                : 'resultItems.detailSkipped',
          )
        ) : (
          t('resultItems.findPage')
        )}
      </td>
    </tr>
  )
}

export default function Importer() {
  useSetTitle({ title: t('title') })
  const navigate = useNavigate()
  const [zip, setZip] = useState<File | null>(null)
  const [previewFailed, setPreviewFailed] = useState(false)
  const invalidZip = !!zip && (!zip.size || !/\.zip$/i.test(zip.name))
  const entry = useLocation().key
  const activeEntry = useRef<string | null>(null)
  useLayoutEffect(() => {
    activeEntry.current = entry
    return () => {
      activeEntry.current = null
    }
  }, [entry])
  const action = useNavigationType()
  const [returning] = useState(() =>
    action === 'POP' && lastVisit?.entry === entry && lastVisit.current()
      ? lastVisit
      : undefined,
  )
  const [selection, setSelection] = useState<
    { planId: string; filter: ResultFilter; search: string } | undefined
  >(returning)

  const createImportPlan = useImportStore((store) => store.createImportPlan)
  const executeImportPlan = useImportStore((store) => store.executeImportPlan)
  const cancelImportPlan = useImportStore((store) => store.cancelImportPlan)
  const importResult = useImportStore((store) => store.importResult)
  const creatingImportPlan = useImportStore((store) => store.creatingImportPlan)
  const loadingImportPlan = useImportStore((store) => store.loadingImportPlan)
  const executingImportPlan = useImportStore(
    (store) => store.executingImportPlan,
  )
  const cancelingImportPlan = useImportStore(
    (store) => store.cancelingImportPlan,
  )

  const importPlan = useImportStore((store) => store.importPlan)
  const samePlan = selection && selection.planId === importPlan?.id
  const resultFilter = samePlan ? selection.filter : 'all'
  const resultSearch = samePlan ? selection.search : ''
  const changeResultFilter = (filter: ResultFilter, search: string) => {
    if (importPlan) setSelection({ planId: importPlan.id, filter, search })
  }
  const loadImportPlan = useImportStore((store) => store.loadImportPlan)

  useEffect(() => {
    void loadImportPlan()
  }, [loadImportPlan])

  const createImportPlanFromZip = async () => {
    if (!zip || invalidZip) return
    setPreviewFailed(false)
    if (await createImportPlan(zip)) setZip(null)
    else setPreviewFailed(true)
  }

  const closeImporter = useCallback(async () => {
    const cleared = importPlan ? await cancelImportPlan() : true
    if (!cleared || activeEntry.current !== entry) {
      return
    }
    navigate('/')
  }, [cancelImportPlan, entry, importPlan, navigate])

  const startNewImport = useCallback(async () => {
    const cleared = importPlan ? await cancelImportPlan() : true
    if (!cleared || activeEntry.current !== entry) {
      return
    }
    setZip(null)
    setPreviewFailed(false)
    setSelection(undefined)
    lastVisit = undefined
  }, [cancelImportPlan, entry, importPlan])

  const importStatus = importPlan?.execution_status ?? null
  const { label: progressLabel, percent: progressPercent } =
    getImportProgress(importPlan)
  const [decisions, setDecisions] = useState<{
    id: string
    edits: Map<string, ConflictEdit>
  }>()
  const edits =
    decisions && decisions.id === importPlan?.id
      ? decisions.edits
      : new Map<string, ConflictEdit>()
  const editSource = (source: string, change: ConflictEdit) => {
    if (!importPlan) return
    const id = importPlan.id
    setDecisions((prev) => {
      const next = new Map(prev?.id === id ? prev.edits : undefined)
      next.set(source, { ...next.get(source), ...change })
      return { id, edits: next }
    })
  }
  const original = importPlan?.items ?? []
  const review = reviewConflicts(original, edits)
  const conflicts = review.conflicts
  const previewBySource = new Map(
    review.preview.map((item) => [item.source_path, item]),
  )
  const planItems = importStatus === 'planned' ? review.preview : original
  const blocked = importStatus === 'planned' && review.blocked
  const hasOmissions = countPlanIssues(importPlan) > 0
  const bySource = new Map(original.map((item) => [item.source_path, item]))
  const statusPillClass = blocked
    ? 'settings__pill settings__pill-error'
    : hasOmissions
      ? 'settings__pill settings__pill-warning'
      : getStatusPillClass(importStatus)
  const statusLabel = t(
    blocked ? 'plan.targetConflict' : getStatusLabelKey(importStatus),
  )
  const clearButtonLabel = t(getClearButtonLabelKey(importPlan))
  const currentStep = getImportStep(importPlan, importResult)
  const stepHeading = useRef<HTMLHeadingElement>(null)
  const previousStep = useRef(currentStep)
  useEffect(() => {
    // A completed step removes the focused button. Do not disturb a link
    // restored on Back, or move focus out of the settings navigation.
    if (
      previousStep.current !== currentStep &&
      document.activeElement === document.body
    ) {
      stepHeading.current?.focus()
    }
    previousStep.current = currentStep
  }, [currentStep])
  const stepItems = [
    {
      number: 1,
      title: t('steps.selectZip.title'),
      description: t('steps.selectZip.description'),
    },
    {
      number: 2,
      title: t('steps.reviewPlan.title'),
      description: t('steps.reviewPlan.description'),
    },
    {
      number: 3,
      title: t('steps.runImport.title'),
      description: t('steps.runImport.description'),
    },
    {
      number: 4,
      title: t('steps.reviewResult.title'),
      description: t('steps.reviewResult.description'),
    },
  ]
  const resultItems = importResult?.items ?? []
  const plannedCreateCount = planItems.filter(
    (item) => item.action === 'create',
  ).length
  const plannedUpdateCount = planItems.filter(
    (item) => item.action === 'update',
  ).length
  const plannedSkipCount = planItems.filter(
    (item) => item.action === 'skip',
  ).length
  const filteredResultItems = filterResultItems(
    resultItems,
    resultFilter,
    resultSearch,
    {
      created: [t('resultItems.filter.created'), t('resultActions.created')],
      updated: [t('resultItems.filter.updated'), t('resultActions.updated')],
      skipped: [t('resultItems.filter.skipped'), t('resultActions.skipped')],
      failed: [
        t('resultItems.filter.failed'),
        t('resultActions.needsAttention'),
      ],
    },
  )
  const counts = { created: 0, updated: 0, skipped: 0, failed: 0 }
  for (const item of resultItems) counts[getImportOutcome(item)]++

  if (counts.failed || counts.skipped) {
    filteredResultItems.sort(
      (a, b) =>
        resultPriority[getImportOutcome(a)] -
        resultPriority[getImportOutcome(b)],
    )
  }

  const showNotes = planItems.some((item) => item.notes?.length)
  const showPackageStep = currentStep === 1
  const showPlanStep = currentStep === 2
  const showRunStep = currentStep === 3
  const showResultStep = currentStep === 4
  const showRunSection = currentStep === 2 || currentStep === 3
  const nextActionText = t(
    blocked
      ? 'plan.resolveConflicts'
      : importStatus === 'completed' && counts.failed
        ? 'nextAction.reviewFailures'
        : getNextActionKey(importPlan),
  )

  return (
    <>
      <div className="settings importer min-w-0 wrap-anywhere [&_button]:h-auto [&_button]:min-h-9 [&_button]:whitespace-normal">
        <h1 className="settings__title">{t('title')}</h1>
        <ol aria-label={t('flow.title')} className="importer__steps">
          {stepItems.map((step) => (
            <li
              key={step.number}
              aria-current={step.number === currentStep ? 'step' : undefined}
              className="importer__step"
            >
              <span className="importer__step-number">
                {step.number < currentStep &&
                (step.number !== 3 || importStatus === 'completed') ? (
                  <Check className="size-3.5" aria-hidden />
                ) : (
                  step.number
                )}
              </span>
              <span
                className={
                  step.number !== currentStep ? 'max-sm:sr-only' : undefined
                }
              >
                {step.title}
              </span>
            </li>
          ))}
        </ol>
        {showPackageStep && (
          <div className="settings__section">
            <h2
              ref={stepHeading}
              tabIndex={-1}
              className="settings__section-title"
            >
              {t('package.title')}
            </h2>
            <p className="settings__section-description">
              {t('package.description')}
            </p>
            <ArchivePicker
              file={zip}
              onChange={(file) => {
                setZip(file)
                setPreviewFailed(false)
              }}
              label={t('package.currentZip')}
              empty={t('package.noZipSelected')}
              choose={t('package.selectZipFile')}
              disabled={creatingImportPlan || loadingImportPlan}
              error={
                invalidZip
                  ? t('package.invalidZip')
                  : previewFailed
                    ? t('package.retryPreview')
                    : undefined
              }
            />
            <div className="flex flex-wrap items-center gap-3">
              <Button
                variant="default"
                className="settings__save-button max-sm:w-full"
                aria-describedby="zip-preview-hint"
                onClick={createImportPlanFromZip}
                disabled={
                  invalidZip ||
                  loadingImportPlan ||
                  !zip ||
                  creatingImportPlan ||
                  executingImportPlan
                }
              >
                {creatingImportPlan || loadingImportPlan ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <UploadIcon className="mr-2 h-4 w-4" />
                )}
                {t('package.importFromZip')}
              </Button>
              <p id="zip-preview-hint" className="text-muted text-sm">
                {t('package.planOnlyHint')}
              </p>
            </div>
            <details className="text-muted border-surface-border mt-6 space-y-1 border-t pt-3 text-sm leading-relaxed">
              <summary className="text-interface-text cursor-pointer py-2 font-medium">
                {t('beforeYouStart.title')}
              </summary>
              <p>{t('package.supportedInputHint')}</p>
              <p>{t('beforeYouStart.linksAssetsText')}</p>
              <p>{t('beforeYouStart.alphaText')}</p>
              <Trans
                i18nKey="package.issueHint"
                ns="importer"
                components={{
                  link: (
                    <a
                      className="underline"
                      href="https://github.com/Ethereal-Space-one/inkrill-wiki/issues"
                      target="_blank"
                      rel="noopener noreferrer"
                    />
                  ),
                }}
              />
            </details>
          </div>
        )}
        {importPlan && showPlanStep && (
          <div className="settings__section">
            <div className="mb-4 flex flex-wrap items-center gap-3">
              <h2
                ref={stepHeading}
                tabIndex={-1}
                className="settings__section-title mb-0"
              >
                {t('plan.title')}
              </h2>
              <span className={statusPillClass}>
                <span className="importer__status-title">{statusLabel}</span>
              </span>
              <details className="text-muted min-w-0 text-sm wrap-anywhere open:w-full sm:ml-auto">
                <summary className="cursor-pointer py-2">
                  {t('plan.details')}
                </summary>
                <div>{t('plan.planId', { id: importPlan.id })}</div>
                <div>
                  {t('plan.treeHashLabel')} {importPlan.tree_hash}
                </div>
              </details>
            </div>
            <PlanIssues plan={importPlan} />
            {importStatus === 'planned' && conflicts.size > 0 && (
              <div
                role={blocked ? 'alert' : 'group'}
                className="importer__callout wrap-anywhere"
              >
                <strong
                  className={blocked ? 'text-error flex items-start gap-2' : ''}
                >
                  {blocked && (
                    <TriangleAlert
                      aria-hidden
                      className="mt-0.5 size-4 shrink-0"
                    />
                  )}
                  {t('plan.resolveConflicts')}
                </strong>
                <span className="sr-only" id="import-slug-hint">
                  {t('plan.slugHint')}
                </span>
                <ul>
                  {[...conflicts].map(([target, sources]) => (
                    <li key={target}>
                      <code>{target}</code>
                      {sources.map((source) => {
                        const item = bySource.get(source)!
                        const decision = edits.get(source)
                        const preview = previewBySource.get(source)!
                        const invalid = review.invalidSources.has(source)
                        const collision =
                          !preview.omitted &&
                          review.collisions.has(preview.target_path)
                        return (
                          <div
                            key={source}
                            className="my-2 flex flex-wrap items-center gap-3 text-sm"
                          >
                            <span className="min-w-0 basis-full wrap-anywhere sm:flex-1">
                              {source}
                            </span>
                            {item.kind === 'page' && (
                              <Input
                                aria-label={t('plan.slugFor', { source })}
                                className="min-w-0 flex-1 basis-32 sm:max-w-48"
                                aria-invalid={invalid || collision}
                                aria-describedby={
                                  invalid ? 'import-slug-hint' : undefined
                                }
                                value={decision?.slug ?? item.desired_slug}
                                disabled={
                                  !!decision?.skip || executingImportPlan
                                }
                                onChange={(event) =>
                                  editSource(source, {
                                    slug: event.target.value,
                                  })
                                }
                              />
                            )}
                            <label className="flex min-h-9 cursor-pointer items-center gap-2">
                              <input
                                type="checkbox"
                                className="accent-primary size-4"
                                aria-label={t('plan.skipFor', { source })}
                                disabled={executingImportPlan}
                                checked={!!decision?.skip}
                                onChange={(event) =>
                                  editSource(source, {
                                    skip: event.target.checked,
                                  })
                                }
                              />
                              {t('planActions.skip')}
                            </label>
                            {!decision?.skip &&
                              (invalid ||
                                collision ||
                                preview.target_path !== target) && (
                                <span
                                  className={
                                    invalid || collision
                                      ? 'text-error w-full wrap-anywhere'
                                      : 'text-muted w-full wrap-anywhere'
                                  }
                                >
                                  {invalid
                                    ? t('plan.slugHint')
                                    : (collision
                                        ? t('plan.targetConflict') + ' · '
                                        : '') + preview.target_path}
                                </span>
                              )}
                          </div>
                        )
                      })}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {!blocked && (
              <ImportSummary
                created={plannedCreateCount}
                updated={plannedUpdateCount}
                skipped={plannedSkipCount}
              />
            )}
            {importPlan.items.length > 0 && (
              <>
                <h3
                  id="import-plannedItems"
                  className="mt-4 text-sm font-semibold"
                >
                  {t('plannedItems.title', { count: importPlan.items.length })}
                </h3>
                <div className="settings__table-card mt-2">
                  <div
                    tabIndex={0}
                    role="region"
                    aria-labelledby="import-plannedItems"
                    className="settings__table-scroll focus-visible:outline-ring max-h-[min(56dvh,36rem)] scroll-pt-14 focus-visible:outline-2 focus-visible:-outline-offset-2"
                  >
                    <table className="settings__table max-sm:[&_td]:py-1 max-sm:[&_th]:sr-only max-sm:[&_tr]:grid max-sm:[&_tr]:py-2">
                      <thead className="settings__table-head sm:sticky sm:top-0 sm:z-10">
                        <tr>
                          <th className="settings__table-header-cell">
                            {t('plannedItems.importFile')}
                          </th>
                          <th className="settings__table-header-cell">
                            {t('plannedItems.targetPage')}
                          </th>
                          <th className="settings__table-header-cell">
                            {t('plannedItems.titleColumn')}
                          </th>
                          <th className="settings__table-header-cell">
                            {t('plannedItems.type')}
                          </th>
                          <th className="settings__table-header-cell">
                            {t('plannedItems.plannedAction')}
                          </th>
                          {showNotes && (
                            <th className="settings__table-header-cell">
                              {t('plannedItems.notesForReview')}
                            </th>
                          )}
                        </tr>
                      </thead>
                      <tbody>
                        {planItems.map((item) => (
                          <tr key={`${item.source_path}::${item.target_path}`}>
                            <td className="settings__table-cell">
                              {item.source_path}
                            </td>
                            <td className="settings__table-cell">
                              <span className="text-muted mr-2 sm:hidden">
                                {t('plannedItems.targetPage')}
                              </span>
                              <code>/{item.target_path}</code>
                            </td>
                            <td className="settings__table-cell">
                              {item.title}
                            </td>
                            <td className="settings__table-cell">
                              {i18next.t(
                                item.kind === 'page'
                                  ? 'common.pageCapitalized'
                                  : 'common.sectionCapitalized',
                                { ns: 'page' },
                              )}
                            </td>
                            <td className="settings__table-cell">
                              {blocked &&
                              !item.omitted &&
                              (review.collisions.has(item.target_path) ||
                                review.invalidSources.has(item.source_path)) ? (
                                <span className="settings__pill settings__pill-error">
                                  {t('plan.targetConflict')}
                                </span>
                              ) : (
                                <span
                                  className={getPlanActionClass(item.action)}
                                >
                                  {getPlanActionLabel(item.action)}
                                </span>
                              )}
                            </td>
                            {showNotes && (
                              <td className="settings__table-cell importer__details-cell">
                                {item.notes && item.notes.length > 0 ? (
                                  item.notes.join(', ')
                                ) : (
                                  <span className="importer__muted-copy">
                                    {t('plannedItems.noSpecialNotes')}
                                  </span>
                                )}
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </>
            )}
          </div>
        )}
        {importPlan && showRunSection && (
          <div
            className={showPlanStep ? '-mt-1 sm:-mt-2' : 'settings__section'}
          >
            {showRunStep && (
              <h2
                ref={stepHeading}
                tabIndex={-1}
                className="settings__section-title"
              >
                {t('run.title')}
              </h2>
            )}
            <p className="settings__section-description">
              {blocked
                ? t('plan.resolveConflicts')
                : showPlanStep && hasOmissions
                  ? t('nextAction.reviewOmissions')
                  : showPlanStep
                    ? t('run.descriptionPlan')
                    : t('run.descriptionRunning')}
            </p>
            {showRunStep && (
              <>
                <div className="importer__status-banner" role="status">
                  <div className="importer__status-header">
                    <div>
                      <div className="settings__preview-label">
                        {t('run.currentStatus')}
                      </div>
                      <div className="importer__status-title">
                        {statusLabel}
                      </div>
                    </div>
                  </div>
                  <div className="importer__status-meta">
                    <span>{t('plan.planId', { id: importPlan.id })}</span>
                    {progressLabel ? (
                      <span>
                        {t('plan.progress', { progress: progressLabel })}
                      </span>
                    ) : null}
                    {importPlan.total_items > 0 ? (
                      <span>
                        {t('plan.percentComplete', {
                          percent: progressPercent,
                        })}
                      </span>
                    ) : null}
                  </div>
                  {importPlan.total_items > 0 ? (
                    <div
                      className="importer__progress"
                      role="progressbar"
                      aria-label={t('run.title')}
                      aria-valuenow={progressPercent}
                    >
                      <div
                        className="importer__progress-bar"
                        style={{ width: `${progressPercent}%` }}
                      />
                    </div>
                  ) : null}
                </div>
                <p className="settings__section-description importer__status-copy">
                  {importPlan.cancel_requested
                    ? t('plan.runningCancelRequested')
                    : t('plan.runningInBackground')}
                  {importPlan.current_item_source_path
                    ? t('plan.currentlyProcessing', {
                        path: importPlan.current_item_source_path,
                      })
                    : ''}
                </p>
              </>
            )}
            <div className="flex flex-wrap gap-2 max-sm:[&_button]:w-full">
              {showRunStep &&
              !executingImportPlan &&
              !cancelingImportPlan &&
              !loadingImportPlan ? (
                <Button onClick={() => void loadImportPlan()}>
                  {t('run.checkStatus')}
                </Button>
              ) : (
                <Button
                  variant="default"
                  onClick={() => {
                    void executeImportPlan({
                      plan_id: importPlan.id,
                      resolutions: review.resolutions,
                    })
                  }}
                  disabled={
                    blocked ||
                    importPlan.items.length === 0 ||
                    executingImportPlan ||
                    importStatus !== 'planned' ||
                    loadingImportPlan ||
                    creatingImportPlan ||
                    cancelingImportPlan
                  }
                >
                  {executingImportPlan ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  ) : (
                    <PlayIcon className="mr-2 h-4 w-4" />
                  )}
                  {importStatus === 'running'
                    ? t('run.importRunning')
                    : blocked || planItems.length === 0
                      ? t('run.confirm')
                      : t('run.executeImportPlan', {
                          count: plannedCreateCount + plannedUpdateCount,
                        })}
                </Button>
              )}
              <Button
                variant={showRunStep ? 'destructive' : 'outline'}
                onClick={() => {
                  if (showPlanStep) void startNewImport()
                  else void cancelImportPlan()
                }}
                disabled={
                  cancelingImportPlan ||
                  (showPlanStep &&
                    (executingImportPlan || loadingImportPlan)) ||
                  (importStatus === 'running' && importPlan.cancel_requested) ||
                  creatingImportPlan
                }
              >
                {cancelingImportPlan ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <XIcon className="mr-2 h-4 w-4" />
                )}
                {clearButtonLabel}
              </Button>
            </div>
          </div>
        )}
        {showResultStep && (
          <div className="settings__section">
            <h2
              ref={stepHeading}
              tabIndex={-1}
              className="settings__section-title"
            >
              {t('result.title')}
            </h2>
            <p className="settings__section-description" role="status">
              {nextActionText}
            </p>
            {importPlan && <PlanIssues plan={importPlan} />}
            {importStatus === 'failed' && importPlan?.execution_error && (
              <p className="text-error wrap-anywhere" role="alert">
                {importPlan.execution_error}
              </p>
            )}
            {importResult && (
              <ImportSummary {...counts} hasOmissions={hasOmissions} />
            )}
            {resultItems.length > 0 && (
              <>
                <h3
                  id="import-resultItems"
                  className="mt-4 mb-2 text-sm font-semibold"
                >
                  {t('resultItems.title', {
                    filtered: filteredResultItems.length,
                    total: resultItems.length,
                  })}
                </h3>
                <div className="importer__result-toolbar">
                  <div
                    className="importer__filter-group"
                    role="group"
                    aria-label={t('resultItems.description')}
                  >
                    {(
                      [
                        'all',
                        'created',
                        'updated',
                        'skipped',
                        'failed',
                      ] as ResultFilter[]
                    )
                      .filter(
                        (filter) => filter !== 'updated' || counts.updated > 0,
                      )
                      .map((filter) => (
                        <button
                          key={filter}
                          type="button"
                          aria-pressed={resultFilter === filter}
                          className={`importer__filter-chip ${
                            resultFilter === filter
                              ? 'importer__filter-chip--active'
                              : ''
                          }`}
                          onClick={() => {
                            changeResultFilter(filter, resultSearch)
                          }}
                        >
                          {t(`resultItems.filter.${filter}`)}
                        </button>
                      ))}
                  </div>
                  <SettingsSearchInput
                    className="basis-56 md:max-w-xs"
                    label={t('resultItems.filterPlaceholder')}
                    value={resultSearch}
                    onChange={(value) =>
                      changeResultFilter(resultFilter, value)
                    }
                  />
                </div>
                <div className="settings__table-card">
                  <div
                    tabIndex={0}
                    role="region"
                    aria-labelledby="import-resultItems"
                    className="settings__table-scroll focus-visible:outline-ring max-h-[min(56dvh,36rem)] scroll-pt-14 focus-visible:outline-2 focus-visible:-outline-offset-2"
                  >
                    <table className="settings__table max-sm:[&_td]:py-1 max-sm:[&_th]:sr-only max-sm:[&_tr]:grid max-sm:[&_tr]:py-2">
                      <thead className="settings__table-head sm:sticky sm:top-0 sm:z-10">
                        <tr>
                          <th className="settings__table-header-cell">
                            {t('resultItems.importedFile')}
                          </th>
                          <th className="settings__table-header-cell">
                            {t('resultItems.resultingPage')}
                          </th>
                          <th className="settings__table-header-cell">
                            {t('resultItems.outcome')}
                          </th>
                          <th className="settings__table-header-cell">
                            {t('resultItems.details')}
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredResultItems.map((item) => (
                          <ResultRow
                            key={`${item.source_path}::${item.target_path}`}
                            item={item}
                            planItem={bySource.get(item.source_path)}
                            restore={
                              selection === returning &&
                              samePlan === true &&
                              returning?.source === item.source_path
                            }
                            onOpen={() => {
                              if (importPlan)
                                lastVisit = {
                                  entry,
                                  planId: importPlan.id,
                                  source: item.source_path,
                                  filter: resultFilter,
                                  search: resultSearch,
                                  current: sessionGuard(),
                                }
                            }}
                          />
                        ))}
                        {filteredResultItems.length === 0 && (
                          <tr>
                            <td
                              className="settings__table-body-message"
                              colSpan={4}
                            >
                              {t('resultItems.noItemsMatch')}{' '}
                              <Button
                                variant="link"
                                onClick={() => changeResultFilter('all', '')}
                              >
                                {t('resultItems.reset')}
                              </Button>
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </>
            )}
            {importResult && (
              <details className="text-muted mt-3 text-sm">
                <summary className="cursor-pointer py-2">
                  {t('plan.details')}
                </summary>
                {t('result.treeUpdated')}{' '}
                {importResult.tree_hash === importResult.tree_hash_before
                  ? t('result.no')
                  : t('result.yes')}
              </details>
            )}
            <p
              id="import-cleanup"
              className="text-muted border-surface-border mt-4 border-t pt-4 text-sm"
            >
              {t('result.cleanupHint')}
            </p>
            <div className="mt-3 flex flex-wrap gap-2 max-sm:[&_button]:w-full">
              <Button
                aria-describedby="import-cleanup"
                onClick={() => {
                  void startNewImport()
                }}
                disabled={cancelingImportPlan || loadingImportPlan}
              >
                {cancelingImportPlan ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <UploadIcon className="mr-2 h-4 w-4" />
                )}
                {t('plan.startNewImport')}
              </Button>
              <Button
                variant="outline"
                aria-describedby="import-cleanup"
                onClick={() => {
                  void closeImporter()
                }}
                disabled={cancelingImportPlan || loadingImportPlan}
              >
                {cancelingImportPlan ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <XIcon className="mr-2 h-4 w-4" />
                )}
                {t('plan.closeAndClear')}
              </Button>
            </div>
          </div>
        )}
      </div>
    </>
  )
}
