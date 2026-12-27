import { CircleAlert, LoaderCircle } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { useSearchIndex } from './useSearchIndex'

type Props = {
  index: ReturnType<typeof useSearchIndex>
  empty: boolean
  retry: () => void
  children?: ReactNode
}

// Both searches can return useful hits while the index is incomplete.
// Only the sidebar supplies the administrator's rebuild action.
export function SearchIndexNotice({ index, empty, retry, children }: Props) {
  const { t } = useTranslation('search')
  const { status, building, unavailable } = index
  if (!index.incomplete) return null
  return (
    <div
      className="search-notice"
      role="status"
      data-testid="search-index-status"
    >
      {building ? (
        <LoaderCircle aria-hidden className="motion-safe:animate-spin" />
      ) : (
        <CircleAlert aria-hidden className="text-warning" />
      )}
      <div>
        {building
          ? t('index.building', { indexed: status?.indexed ?? 0 })
          : unavailable
            ? t('index.unavailable')
            : status?.aborted
              ? t('index.aborted')
              : t('index.partial', {
                  indexed: status?.indexed,
                  failed: status?.failed,
                })}
        {(unavailable || empty) && (
          <button
            className="search-action"
            type="button"
            data-testid="search-retry"
            onClick={retry}
          >
            {t('results.retry')}
          </button>
        )}
        {!building && !unavailable && children}
      </div>
    </div>
  )
}
