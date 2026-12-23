import { ApiLocalizedError, mapApiError } from '@/lib/api/errors'
import { ResyncFailure, type ScanSource, useResyncStore } from '@/stores/resync'
import { useTreeStore } from '@/stores/tree'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

// A remote pull requires an explicit action in the explorer or the Git panel.
// Return true only once the index and the tree are both ready for a new query.
export function useIndexRebuild() {
  const { t } = useTranslation('viewer')
  const busy = useResyncStore((s) => s.isLoading)
  const reloadTree = useTreeStore((s) => s.reloadTree)

  const rebuild = async (source: ScanSource = 'local') => {
    if (useResyncStore.getState().isLoading) return false
    try {
      await useResyncStore.getState().trigger(source)
      await reloadTree({ silent: true })
      // reloadTree records failures in the store instead of rejecting.
      if (useTreeStore.getState().error) {
        toast.error(t('toolbar.refreshError'))
      } else {
        toast.success(t('toolbar.indexSuccess'))
        return true
      }
    } catch (err) {
      if (
        err instanceof ApiLocalizedError &&
        err.code === 'resync_already_running'
      ) {
        toast.info(t('toolbar.refreshAlreadyRunning'))
      } else if (err instanceof ResyncFailure) {
        if (err.status.phase === 'search') {
          // Tree reconciliation completed even when some documents failed.
          await reloadTree({ silent: true })
        }
        toast.error(
          err.status.failed
            ? t('toolbar.indexPartial', {
                indexed: err.status.indexed ?? 0,
                failed: err.status.failed,
              })
            : t('toolbar.refreshError'),
        )
      } else {
        toast.error(mapApiError(err, t('toolbar.refreshError')).message)
      }
    }
    return false
  }

  return { busy, rebuild }
}
