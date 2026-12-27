import { Button } from '@/components/ui/button'
import { formatBytes } from '@/lib/config'
import { FileArchive, TriangleAlert } from 'lucide-react'
import { useId, useRef } from 'react'
import { useTranslation } from 'react-i18next'

type ArchivePickerProps = {
  file: File | null
  onChange: (file: File | null) => void
  disabled: boolean
  label: string
  empty: string
  choose: string
  error?: string
}

export default function ArchivePicker({
  file,
  onChange,
  disabled,
  label,
  empty,
  choose,
  error,
}: ArchivePickerProps) {
  const { t } = useTranslation('snapshot')
  const input = useRef<HTMLInputElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const selection = useId()
  const warning = useId()

  return (
    <div className="bg-surface-alt mb-4 flex flex-wrap items-center gap-x-4 gap-y-3 rounded-xl p-4">
      <input
        type="file"
        ref={input}
        accept=".zip"
        disabled={disabled}
        className="hidden"
        onChange={(event) => onChange(event.target.files?.[0] ?? null)}
      />
      <div className="flex min-w-0 flex-[1_1_14rem] items-center gap-3">
        <FileArchive
          aria-hidden
          className="text-muted size-6 shrink-0"
          strokeWidth={1.5}
        />
        <div
          id={selection}
          className="min-w-0 text-sm wrap-anywhere"
          aria-live="polite"
          aria-atomic="true"
        >
          <span className="sr-only">{label}</span>
          {file ? (
            <>
              <bdi className="font-medium">{file.name}</bdi>
              <span className="text-muted block text-[13px] tabular-nums">
                {formatBytes(file.size)}
              </span>
            </>
          ) : (
            <span className="text-muted">{empty}</span>
          )}
        </div>
      </div>
      <div className="flex flex-wrap gap-2 max-sm:w-full [&_button]:max-sm:flex-auto">
        <Button
          variant="outline"
          ref={trigger}
          aria-describedby={error ? selection + ' ' + warning : selection}
          onClick={() => input.current?.click()}
          disabled={disabled}
        >
          {choose}
        </Button>
        {file && (
          <Button
            variant="ghost"
            disabled={disabled}
            onClick={() => {
              if (input.current) input.current.value = ''
              onChange(null)
              trigger.current?.focus()
            }}
          >
            {t('clearFile')}
          </Button>
        )}
      </div>
      {error && (
        <p
          id={warning}
          role="alert"
          className="text-error flex w-full items-start gap-2 text-sm"
        >
          <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
          {error}
        </p>
      )}
    </div>
  )
}
