import { useState, useMemo, useId, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, SlidersHorizontal } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { searchFilterKeys, type SearchFilters } from '@/lib/api/search'
import { useTreeStore } from '@/stores/tree'

type Props = {
  filters: SearchFilters
  onChange: (filters: SearchFilters) => void
}

export function SearchFiltersPanel({ filters, onChange }: Props) {
  const { t } = useTranslation('search')
  const [open, setOpen] = useState(false)
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const pages = useTreeStore((s) => s.flatPages)
  const sections = useMemo(
    () => pages.filter((p) => p.kind === 'section'),
    [pages],
  )
  const selected = sections.find((s) => s.id === filters.section)
  const label = [
    filters.section && (selected?.breadcrumb ?? t('filters.missing')),
    filters.owner,
    filters.status,
    filters.review_date,
  ]
    .filter(Boolean)
    .join(' · ')

  return (
    <div
      className="mt-2 min-w-0"
      data-local-escape={open || undefined}
      onKeyDown={(event) => {
        if (
          !open ||
          event.key !== 'Escape' ||
          event.defaultPrevented ||
          event.nativeEvent.isComposing ||
          event.keyCode === 229
        )
          return
        event.preventDefault()
        event.stopPropagation()
        setOpen(false)
        trigger.current?.focus({ preventScroll: true })
      }}
    >
      <button
        ref={trigger}
        type="button"
        data-testid="search-filters-toggle"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        className="text-interface-text hover:bg-surface-alt flex w-full items-center gap-2 rounded-md px-1 py-1.5 text-sm"
        onClick={() => setOpen(!open)}
      >
        <SlidersHorizontal size={14} className="shrink-0" />
        <span className="shrink-0 font-medium">{t('filters.title')}</span>
        <span
          title={label}
          className="text-muted min-w-0 grow truncate text-right text-xs"
        >
          {label}
        </span>
        <ChevronDown
          size={14}
          className={open ? 'shrink-0 rotate-180' : 'shrink-0'}
        />
      </button>
      {open && (
        <form
          id={id}
          className="border-surface-border bg-surface grid min-w-0 gap-2 rounded-md border p-2 text-xs"
          onSubmit={(e) => {
            e.preventDefault()
            const data = new FormData(e.currentTarget)
            const next: SearchFilters = {}
            for (const key of searchFilterKeys) {
              const value = String(data.get(key) ?? '').trim()
              if (value) next[key] = value
            }
            onChange(next)
            setOpen(false)
          }}
        >
          <label className="grid min-w-0 gap-1">
            {t('filters.section')}
            <select
              className="search__input h-8 min-w-0"
              name="section"
              defaultValue={filters.section ?? ''}
              data-testid="search-filter-section"
            >
              <option value="">{t('filters.all')}</option>
              {filters.section && !selected && (
                <option value={filters.section}>{t('filters.missing')}</option>
              )}
              {sections.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.breadcrumb}
                </option>
              ))}
            </select>
          </label>
          {(['owner', 'status', 'review_date'] as const).map((key) => (
            <label key={key} className="grid min-w-0 gap-1">
              <span>
                {t(`filters.${key}`)}{' '}
                <code className="text-muted font-normal">{key}</code>
              </span>
              <Input
                type={key === 'review_date' ? 'date' : 'text'}
                name={key}
                data-testid={`search-filter-${key}`}
                defaultValue={filters[key]}
                className="h-8 min-w-0"
              />
            </label>
          ))}
          <div className="flex flex-wrap justify-end gap-1 pt-1">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              data-testid="search-filters-reset"
              onClick={() => {
                onChange({})
                setOpen(false)
              }}
            >
              {t('filters.reset')}
            </Button>
            <Button type="submit" size="sm" data-testid="search-filters-apply">
              {t('filters.apply')}
            </Button>
          </div>
        </form>
      )}
    </div>
  )
}
