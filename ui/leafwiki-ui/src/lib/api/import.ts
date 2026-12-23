import i18next from '@/lib/i18n'
import { fetchWithAuth } from './auth'

export type ImportPlan = {
  id: string
  tree_hash: string
  items: ImportPlanItem[]
  errors: string[]
  plan_issues?: {
    source_path: string
    reason: 'invalid_path' | 'unavailable'
  }[]
  execution_status: ImportExecutionStatus
  cancel_requested: boolean
  execution_result?: ImportResult
  execution_error?: string
  processed_items: number
  total_items: number
  current_item_source_path?: string
  started_at?: string
  finished_at?: string
}

export type ImportExecutionStatus =
  'planned' | 'running' | 'completed' | 'failed' | 'canceled'

export type ImportPlanItem = {
  source_path: string
  target_path: string
  title: string
  desired_slug: string
  kind: 'page' | 'section'
  exists: boolean
  existing_id: string | null
  action: 'create' | 'update' | 'skip'
  omitted?: boolean
  conflicts: string[] | null
  notes: string[] | null
}

export type ImportResult = {
  imported_count: number
  updated_count: number
  skipped_count: number
  items: {
    source_path: string
    target_path: string
    action: 'created' | 'updated' | 'skipped' | 'conflicted'
    error?: string
  }[]
  tree_hash: string
  tree_hash_before: string
}

// The executor records a failed write as "skipped" with an error. Keep those
// rows out of the ordinary skips, including after reloading a saved plan.
export function getImportOutcome(item: ImportResult['items'][number]) {
  return item.error || item.action === 'conflicted' ? 'failed' : item.action
}

// Older plans stored only error strings. They can contain private paths, so
// use them for the count only, never for display.
export function countPlanIssues(plan: ImportPlan | null) {
  return plan?.plan_issues?.length || plan?.errors?.length || 0
}

export async function createImportPlanFromZip(file: File): Promise<ImportPlan> {
  const formData = new FormData()
  formData.append('file', file)
  formData.append('require_empty', 'true')

  return await fetchWithAuth<ImportPlan>('/api/import/plan', {
    method: 'POST',
    body: formData,
    headers: {}, // Let browser set Content-Type for FormData
  })
}

export async function getImportPlan(): Promise<ImportPlan> {
  return await fetchWithAuth<ImportPlan>('/api/import/plan', {
    method: 'GET',
  })
}

export type ConflictResolution = {
  source_path: string
  skip?: true
  slug?: string
}
export type ExecutionChoices = {
  plan_id: string
  resolutions: ConflictResolution[]
}

export async function executeImportPlan(
  choices?: ExecutionChoices,
): Promise<ImportPlan> {
  return await fetchWithAuth<ImportPlan>('/api/import/execute', {
    body: choices && JSON.stringify(choices),
    method: 'POST',
  })
}

export async function cancelImportPlan(
  plan: ImportPlan,
): Promise<ImportPlan | null> {
  const query = new URLSearchParams({
    plan_id: plan.id,
    expected_status: plan.execution_status,
  })
  const response = await fetchWithAuth('/api/import/plan?' + query, {
    method: 'DELETE',
  })

  if (response === null) {
    return null
  }

  if (
    typeof response === 'object' &&
    response !== null &&
    'execution_status' in response
  ) {
    return response as ImportPlan
  }

  throw new Error(
    i18next.t('toast.unexpectedCancelResponse', { ns: 'importer' }),
  )
}
