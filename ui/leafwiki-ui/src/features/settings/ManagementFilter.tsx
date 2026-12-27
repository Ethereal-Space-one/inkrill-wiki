import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Search, X } from 'lucide-react'
import { useRef, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'

type FilterField = {
  id?: string
  label: string
  value: string
  onChange: (value: string) => void
}

export function SettingsSearchInput({
  id,
  label,
  value,
  onChange,
  inputRef,
  clearLabel,
  testId,
  className = '',
}: FilterField & {
  inputRef?: RefObject<HTMLInputElement | null>
  clearLabel?: string
  testId?: string
  className?: string
}) {
  const { t } = useTranslation('settings')
  const fallback = useRef<HTMLInputElement>(null)
  const input = inputRef ?? fallback
  const clear = () => {
    onChange('')
    input.current?.focus()
  }
  return (
    <div className={`relative flex min-w-0 flex-1 items-center ${className}`}>
      <Search
        className="text-muted pointer-events-none absolute left-3 size-4"
        aria-hidden
      />
      <Input
        id={id}
        data-testid={testId}
        data-local-escape={value ? '' : undefined}
        ref={input}
        type="search"
        autoComplete="off"
        aria-label={label}
        placeholder={label}
        value={value}
        className="bg-surface focus:bg-background focus:ring-ring h-10 rounded-xl border-transparent px-10 focus:ring-2 [&::-webkit-search-cancel-button]:hidden"
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (
            e.key === 'Escape' &&
            value &&
            !e.nativeEvent.isComposing &&
            e.nativeEvent.keyCode !== 229
          ) {
            e.stopPropagation()
            e.preventDefault()
            clear()
          }
        }}
      />
      {value && (
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="absolute right-0 size-10"
          aria-label={clearLabel ?? t('filter.clear')}
          onClick={clear}
        >
          <X aria-hidden />
        </Button>
      )}
    </div>
  )
}

export function ManagementFilter({
  total,
  matches,
  ...field
}: FilterField & { total: number; matches: number }) {
  const { t } = useTranslation('settings')
  return (
    <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2">
      <SettingsSearchInput {...field} className="basis-60 sm:max-w-sm" />
      <span role="status" className="text-muted text-xs tabular-nums">
        {field.value.trim()
          ? t('filter.matches', { matches, total })
          : t('filter.total', { total })}
      </span>
    </div>
  )
}
