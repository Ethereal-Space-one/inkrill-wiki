import { useTreeStore } from '@/stores/tree'
import { ChevronDown } from 'lucide-react'
import { type ComponentProps, useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SlugInputWithSuggestion } from './SlugInputWithSuggestion'

type AddressProps = ComponentProps<typeof SlugInputWithSuggestion> & {
  prefix: 'add-page' | 'copy-page'
  pending: boolean
}

// Keep the slug generator mounted while manual editing is collapsed.
export function PageAddress({ prefix, pending, ...props }: AddressProps) {
  const { t } = useTranslation('page')
  const { parentId, slug, error } = props
  const path = useTreeStore((s) => s.getPathById(parentId) || '')
  const parent = useTreeStore((s) =>
    [...s.getAncestors(parentId), parentId]
      .filter((id) => id && id !== 'root')
      .map((id) => s.byId[id]?.title)
      .filter(Boolean)
      .join(' / '),
  )
  const id = useId()
  const [expanded, setExpanded] = useState(false)
  useEffect(() => {
    if (error) setExpanded(true)
  }, [error])

  return (
    <div className="min-w-0 space-y-1">
      <p className="text-sm break-words" data-testid={prefix + '-destination'}>
        <span className="text-muted mr-2">{t('addDialog.destination')}</span>
        {parent || path || t('select.topLevel')}
      </p>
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
          className="dialog__path min-w-0 flex-1 break-all"
        >
          /{path && path + '/'}
          {pending ? '…' : slug}
        </span>
        <span className="text-brand shrink-0 text-xs">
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
