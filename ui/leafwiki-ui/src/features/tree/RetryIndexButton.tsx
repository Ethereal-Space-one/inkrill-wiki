import { Button } from '@/components/ui/button'
import { useConfigStore } from '@/stores/config'
import { useSessionStore } from '@/stores/session'
import { RefreshCw } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useIndexRebuild } from './useIndexRebuild'

export function RetryIndexButton() {
  const { t } = useTranslation('viewer')
  const isAdmin = useSessionStore((s) => s.user?.role === 'admin')
  const authDisabled = useConfigStore((s) => s.authDisabled)
  const { busy, rebuild } = useIndexRebuild()
  if (authDisabled || !isAdmin) return null

  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      className="mt-1 flex h-auto max-w-full py-1 whitespace-normal"
      data-testid="retry-search-index"
      disabled={busy}
      onClick={() => rebuild(t('toolbar.indexSuccess'))}
    >
      <RefreshCw
        aria-hidden="true"
        className={busy ? 'animate-spin' : undefined}
      />
      {t('toolbar.retryIndex')}
    </Button>
  )
}
