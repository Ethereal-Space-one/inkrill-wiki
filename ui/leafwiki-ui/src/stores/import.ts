import * as importAPI from '@/lib/api/import'
import { ApiError } from '@/lib/api/auth'
import { mapApiError } from '@/lib/api/errors'
import i18next from '@/lib/i18n'
import { sleep } from '@/lib/sleep'
import { toast } from 'sonner'
import { create } from 'zustand'
import { useTreeStore } from './tree'

const t = (key: string, opts?: Record<string, unknown>) =>
  i18next.t(key, { ...opts, ns: 'importer' })

type ImportStore = {
  creatingImportPlan: boolean
  executingImportPlan: boolean
  cancelingImportPlan: boolean
  loadingImportPlan: boolean
  importPlan: importAPI.ImportPlan | null
  importResult: importAPI.ImportResult | null
  createImportPlan: (sourcePath: File) => Promise<boolean>
  loadImportPlan: () => Promise<void>
  executeImportPlan: (choices?: importAPI.ExecutionChoices) => Promise<void>
  cancelImportPlan: () => Promise<boolean>
}

const IMPORT_POLL_INTERVAL_MS = 1000
const IMPORT_POLL_RETRY_LIMIT = 3

async function pollImportPlanUntilSettled(
  initialPlan: importAPI.ImportPlan,
  set: (partial: Partial<ImportStore>) => void,
): Promise<importAPI.ImportPlan> {
  let currentPlan = initialPlan
  let consecutivePollErrors = 0

  while (currentPlan.execution_status === 'running') {
    await sleep(IMPORT_POLL_INTERVAL_MS)

    try {
      currentPlan = await importAPI.getImportPlan()
      consecutivePollErrors = 0
      set({
        importPlan: currentPlan,
        importResult: currentPlan.execution_result ?? null,
      })
    } catch (err) {
      consecutivePollErrors++
      if (consecutivePollErrors >= IMPORT_POLL_RETRY_LIMIT) {
        throw err
      }
    }
    if (currentPlan.id !== initialPlan.id)
      throw new Error(t('toast.planChanged'))
  }

  return currentPlan
}

export const useImportStore = create<ImportStore>((set, get) => ({
  importPlan: null,
  creatingImportPlan: false,
  executingImportPlan: false,
  cancelingImportPlan: false,
  loadingImportPlan: false,
  importResult: null,
  createImportPlan: async (sourcePath: File) => {
    const state = get()
    if (
      state.creatingImportPlan ||
      state.loadingImportPlan ||
      state.importPlan ||
      state.cancelingImportPlan ||
      state.executingImportPlan
    )
      return false
    let refresh = false
    set({ creatingImportPlan: true })
    try {
      const importPlan = await importAPI.createImportPlanFromZip(sourcePath)
      // The review panel announces collisions and revalidates every edit.
      // A second, timed warning can outlive the conflict and cover the controls.
      if (!importPlan.items.some((item) => item.conflicts?.length)) {
        if (importAPI.countPlanIssues(importPlan)) {
          toast.warning(t('nextAction.reviewOmissions'))
        } else {
          toast.success(t('toast.planCreatedSuccess'))
        }
      }
      set({ importPlan, importResult: null })
      return true
    } catch (err) {
      const mapped = mapApiError(err, t('toast.createPlanErrorFallback'))
      refresh = mapped.code === 'importer_plan_changed'
      toast.error(refresh ? t('toast.planChanged') : mapped.message)
      return false
    } finally {
      set({ creatingImportPlan: false })
      if (refresh) await get().loadImportPlan()
    }
  },
  loadImportPlan: async () => {
    const state = get()
    // A mounted importer may already be following this plan through another
    // navigation or execution. Keep a single owner for status polling.
    if (
      state.creatingImportPlan ||
      state.loadingImportPlan ||
      state.executingImportPlan ||
      state.cancelingImportPlan
    )
      return
    set({ loadingImportPlan: true })
    try {
      let importPlan = await importAPI.getImportPlan()
      set({
        importPlan,
        importResult: importPlan.execution_result ?? null,
      })

      if (importPlan.execution_status === 'running') {
        set({ executingImportPlan: true })
        importPlan = await pollImportPlanUntilSettled(importPlan, set)
        useTreeStore.getState().reloadTree()
        set({
          importPlan,
          importResult: importPlan.execution_result ?? null,
        })
      }
    } catch (err) {
      const mapped = mapApiError(err, t('toast.loadPlanErrorFallback'))
      if (
        (err instanceof ApiError && err.status === 404) ||
        mapped.code === 'importer_no_plan'
      ) {
        set({ importPlan: null, importResult: null })
        return
      }
      toast.error(mapped.message)
      return
    } finally {
      set({ loadingImportPlan: false, executingImportPlan: false })
    }
  },
  executeImportPlan: async (choices) => {
    const importPlan = get().importPlan
    if (importPlan === null) {
      toast.error(t('toast.noPlanToExecute'))
      return
    }
    const state = get()
    if (
      importPlan.execution_status !== 'planned' ||
      (choices && choices.plan_id !== importPlan.id) ||
      state.executingImportPlan ||
      state.loadingImportPlan ||
      state.cancelingImportPlan
    )
      return
    let refresh = false
    try {
      set({ executingImportPlan: true, importResult: null })
      let currentPlan = await importAPI.executeImportPlan(choices)
      set({ importPlan: currentPlan, importResult: null })

      currentPlan = await pollImportPlanUntilSettled(currentPlan, set)

      if (currentPlan.execution_status === 'completed') {
        if (importAPI.countPlanIssues(currentPlan)) {
          toast.warning(t('nextAction.reviewOmissions'))
        } else if (
          currentPlan.execution_result?.items?.some(
            (item) => importAPI.getImportOutcome(item) === 'failed',
          )
        ) {
          toast.warning(t('nextAction.reviewFailures'))
        } else {
          toast.success(t('toast.executeSuccess'))
        }
        set({
          importPlan: currentPlan,
          importResult: currentPlan.execution_result ?? null,
        })
      } else if (currentPlan.execution_status === 'canceled') {
        toast.success(t('toast.canceledSuccess'))
        set({
          importPlan: currentPlan,
          importResult: currentPlan.execution_result ?? null,
        })
      } else if (currentPlan.execution_status === 'failed') {
        set({
          importPlan: currentPlan,
          importResult: currentPlan.execution_result ?? null,
        })
        throw new Error(
          currentPlan.execution_error || t('toast.executionFailedFallback'),
        )
      }
    } catch (err) {
      const mapped = mapApiError(err, t('toast.executeErrorFallback'))
      refresh =
        mapped.code === 'importer_target_conflict' ||
        mapped.code === 'importer_no_plan'
      toast.error(mapped.message)
    } finally {
      set({ executingImportPlan: false })
      if (refresh) await get().loadImportPlan()
      // reload tree
      useTreeStore.getState().reloadTree()
    }
  },
  cancelImportPlan: async () => {
    const importPlan = get().importPlan
    if (importPlan === null) {
      toast.error(t('toast.noPlanToClear'))
      return false
    }
    const state = get()
    if (
      state.cancelingImportPlan ||
      (importPlan.cancel_requested &&
        importPlan.execution_status === 'running') ||
      ((state.executingImportPlan || state.loadingImportPlan) &&
        importPlan.execution_status !== 'running')
    )
      return false
    let refresh = false
    try {
      set({ cancelingImportPlan: true })
      const response = await importAPI.cancelImportPlan(importPlan)

      if (
        response &&
        response.execution_status === 'running' &&
        response.cancel_requested
      ) {
        const latest = get().importPlan
        // A late cancel response must not replace a finished result or start
        // a second polling loop while load/execute is already following it.
        if (latest?.id !== response.id || latest.execution_status !== 'running')
          return false
        set({ importPlan: { ...latest, cancel_requested: true } })
        if (get().executingImportPlan) return true
        const finalPlan = await pollImportPlanUntilSettled(response, set)
        toast.success(
          finalPlan.execution_status === 'canceled'
            ? t('toast.canceledSuccess')
            : t('toast.canceledBeforeCompletion'),
        )
        set({
          importPlan: finalPlan,
          importResult: finalPlan.execution_result ?? null,
        })
        useTreeStore.getState().reloadTree()
        return finalPlan.execution_status === 'canceled'
      }

      toast.success(t('toast.planClearedSuccess'))
      set({ importPlan: null, importResult: null })
      return true
    } catch (err) {
      const mapped = mapApiError(err, t('toast.cancelOrClearErrorFallback'))
      refresh = mapped.code === 'importer_plan_changed'
      toast.error(refresh ? t('toast.planChanged') : mapped.message)
      return false
    } finally {
      set({ cancelingImportPlan: false })
      if (refresh) await get().loadImportPlan()
    }
  },
}))
