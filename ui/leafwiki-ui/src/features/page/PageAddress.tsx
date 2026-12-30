import { useTreeStore } from '@/stores/tree'
import { ChevronDown } from 'lucide-react'
import {
  type ComponentProps,
  type ReactNode,
  useEffect,
  useId,
  useState,
} from 'react'
import { useTranslation } from 'react-i18next'
import { SlugInputWithSuggestion } from './SlugInputWithSuggestion'

type AddressProps = ComponentProps<typeof SlugInputWithSuggestion> & {
  prefix: 'add-page' | 'copy-page' | 'edit-page-metadata-dialog'
  fallbackPath?: string
  destination?: ReactNode
  pending: boolean
}

export function PageDestination({
  parentId,
  path,
  prefix,
}: {
  parentId: string
  path: string
  prefix: string
}) {
  const { t } = useTranslation('page')
  const parent = useTreeStore((s) =>
    [...s.getAncestors(parentId), parentId]
      .filter((id) => id && id !== 'root')
      .map((id) => s.byId[id]?.title)
      .filter(Boolean)
      .join(' / '),
  )
  return (
    <p
      className="text-sm wrap-anywhere"
      data-testid={prefix + '-destination'}
      aria-live="polite"
    >
      <span className="text-muted mr-2">{t('addDialog.destination')}</span>
      {parent || path || t('select.topLevel')}
    </p>
  )
}

// Keep the slug generator mounted while manual editing is collapsed.
export function PageAddress({
  prefix,
  pending,
  fallbackPath = '',
  destination,
  ...props
}: AddressProps) {
  const { t } = useTranslation('page')
  const { parentId, slug, error } = props
  const path = useTreeStore((s) =>
    parentId === 'root' ? '' : s.getPathById(parentId) || fallbackPath,
  )
  const id = useId()
  const [expanded, setExpanded] = useState(false)
  useEffect(() => {
    if (error) setExpanded(true)
  }, [error])

  return (
    <div className="min-w-0 space-y-1">
      {destination ?? (
        <PageDestination parentId={parentId} path={path} prefix={prefix} />
      )}
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={id}
        onClick={() => setExpanded(!expanded)}
        data-testid={prefix + '-address-toggle'}
        className="group flex min-h-8 w-full cursor-pointer items-center gap-2 rounded-sm text-left text-sm"
      >
        <span
          data-testid={prefix + '-path-display'}
          className="dialog__path flex min-w-0 flex-1 flex-col gap-x-1 sm:flex-row"
        >
          <span className="shrink-0 font-sans">
            {t('editPageMetadataDialog.pathPrefix', { ns: 'editor' })}{' '}
          </span>
          <span className="min-w-0 break-all">
            /{path && path + '/'}
            {pending ? '…' : slug}
          </span>
        </span>
        <span className="text-brand max-w-[40%] shrink-0 text-xs wrap-anywhere">
          {t('addDialog.customizePath')}
        </span>
        <ChevronDown
          size={14}
          aria-hidden
          className="shrink-0 group-aria-expanded:rotate-180"
        />
      </button>
      <div id={id} hidden={!expanded}>
        <SlugInputWithSuggestion {...props} />
      </div>
    </div>
  )
}
