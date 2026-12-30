import {
  countPlanIssues,
  getImportOutcome,
  type ConflictResolution,
  type ImportPlan,
  type ImportResult,
} from '@/lib/api/import'

// Pure view-state derivation for the importer page. Labels are returned as
// i18n keys in the "importer" namespace so they can be tested without i18n.

export type ResultFilter = 'all' | ReturnType<typeof getImportOutcome>
export type ImportStep = 1 | 2 | 3 | 4
type ResultItem = ImportResult['items'][number]

// Only link to completed writes. A skipped target may belong to an entirely
// different page. Saved plans may include a leading slash or an invalid path.
export function getImportedPageRoute(item: ResultItem) {
  const outcome = getImportOutcome(item)
  if (outcome !== 'created' && outcome !== 'updated') return null
  const path = item.target_path.replace(/^\//, '')
  return /^[a-zA-Z0-9_]+([-/][a-zA-Z0-9_]+)*$/.test(path) ? `/${path}` : null
}

// Older saved plans can predate conflict annotations. Check their final paths
// as well, using the same target grouping as the server.
export function getTargetConflicts(items: ImportPlan['items']) {
  const groups = new Map<string, string[]>()
  for (const item of items) {
    if (item.omitted) continue
    const sources = groups.get(item.target_path)
    if (sources) sources.push(item.source_path)
    else groups.set(item.target_path, [item.source_path])
  }
  for (const [target, sources] of groups) {
    if (sources.length === 1) groups.delete(target)
  }
  return groups
}

// Skipping temporarily excludes a source from validation and submission,
// without losing its last input (including an unfinished or invalid slug).
export type ConflictEdit = { slug?: string; skip?: boolean }

export function reviewConflicts(
  items: ImportPlan['items'],
  edits: Map<string, ConflictEdit>,
) {
  const conflicts = getTargetConflicts(items)
  const resolutions: ConflictResolution[] = []
  const invalidSources = new Set<string>()
  const preview = items.map((item) => {
    if (!conflicts.has(item.target_path)) return item
    const source_path = item.source_path
    const value = edits.get(source_path)
    if (value?.skip) {
      resolutions.push({ source_path, skip: true })
      return { ...item, omitted: true, action: 'skip' as const }
    }
    const slug = value?.slug?.trim().toLowerCase() ?? item.desired_slug
    const changed = slug !== item.desired_slug
    if (changed) {
      if (
        item.kind !== 'page' ||
        !/^[a-z0-9_]+(-[a-z0-9_]+)*$/.test(slug) ||
        ['assets', 'index'].includes(slug)
      )
        invalidSources.add(source_path)
      resolutions.push({ source_path, slug })
    }
    return {
      ...item,
      target_path: changed
        ? item.target_path.replace(/[^/]+$/, () => slug)
        : item.target_path,
      action: !changed && item.exists ? ('skip' as const) : ('create' as const),
    }
  })
  const collisions = getTargetConflicts(preview)
  return {
    preview,
    invalidSources,
    collisions,
    conflicts,
    resolutions,
    blocked: invalidSources.size > 0 || collisions.size > 0,
  }
}

export function getImportStep(
  importPlan: ImportPlan | null,
  importResult: ImportResult | null,
): ImportStep {
  const importStatus = importPlan?.execution_status ?? null
  return importStatus === 'running'
    ? 3
    : importResult ||
        importStatus === 'completed' ||
        importStatus === 'failed' ||
        importStatus === 'canceled'
      ? 4
      : importPlan
        ? 2
        : 1
}

export function getImportProgress(importPlan: ImportPlan | null): {
  label: string | null
  percent: number
} {
  return {
    label:
      importPlan && importPlan.total_items > 0
        ? `${importPlan.processed_items}/${importPlan.total_items}`
        : null,
    percent:
      importPlan && importPlan.total_items > 0
        ? Math.round(
            (importPlan.processed_items / importPlan.total_items) * 100,
          )
        : 0,
  }
}

export function getStatusPillClass(
  importStatus: ImportPlan['execution_status'] | null,
): string {
  return importStatus === 'completed'
    ? 'settings__pill settings__pill-success'
    : importStatus === 'failed' || importStatus === 'canceled'
      ? 'settings__pill settings__pill-error'
      : importStatus === 'running'
        ? 'settings__pill settings__pill-warning'
        : 'settings__pill settings__pill-success'
}

export function getStatusLabelKey(
  importStatus: ImportPlan['execution_status'] | null,
): string {
  return importStatus === 'running'
    ? 'status.running'
    : importStatus === 'completed'
      ? 'status.completed'
      : importStatus === 'canceled'
        ? 'status.canceled'
        : importStatus === 'failed'
          ? 'status.failed'
          : importStatus === 'planned'
            ? 'status.planned'
            : 'status.idle'
}

export function getClearButtonLabelKey(importPlan: ImportPlan | null): string {
  const importStatus = importPlan?.execution_status ?? null
  return importStatus === 'running'
    ? importPlan?.cancel_requested
      ? 'run.cancelRequested'
      : 'run.cancelImport'
    : 'run.clearImportPlan'
}

export function getNextActionKey(importPlan: ImportPlan | null): string {
  const importStatus = importPlan?.execution_status ?? null
  if (
    (importStatus === 'planned' || importStatus === 'completed') &&
    countPlanIssues(importPlan)
  ) {
    return 'nextAction.reviewOmissions'
  }
  return !importPlan
    ? 'nextAction.chooseZip'
    : importStatus === 'planned'
      ? 'nextAction.reviewThenStart'
      : importStatus === 'running'
        ? importPlan.cancel_requested
          ? 'nextAction.cancellationRequested'
          : 'nextAction.running'
        : importStatus === 'completed'
          ? 'nextAction.completed'
          : importStatus === 'failed'
            ? 'nextAction.failed'
            : importStatus === 'canceled'
              ? 'nextAction.canceled'
              : 'nextAction.selectZipToBegin'
}

export function filterResultItems(
  resultItems: ResultItem[],
  resultFilter: ResultFilter,
  resultSearch: string,
  labels: Partial<Record<ResultFilter, string[]>> = {},
): ResultItem[] {
  const normalizedSearch = resultSearch.trim().toLowerCase()
  return resultItems.filter((item) => {
    const outcome = getImportOutcome(item)
    if (resultFilter !== 'all' && outcome !== resultFilter) {
      return false
    }

    if (normalizedSearch === '') {
      return true
    }

    return (
      item.source_path.toLowerCase().includes(normalizedSearch) ||
      item.target_path.toLowerCase().includes(normalizedSearch) ||
      outcome.includes(normalizedSearch) ||
      labels[outcome]?.some((label) =>
        label.toLowerCase().includes(normalizedSearch),
      ) ||
      (item.error ?? '').toLowerCase().includes(normalizedSearch)
    )
  })
}
