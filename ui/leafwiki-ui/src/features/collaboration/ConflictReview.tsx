import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import type { Choice } from './merge'
import type { Review } from './session'

type Props = {
  review: Review
  remote: string
  online: boolean
  onResolve: (choices: Choice[]) => void
  onAdopt: () => void
}

export function ConflictReview({
  review,
  remote,
  online,
  onResolve,
  onAdopt,
}: Props) {
  const { t } = useTranslation('viewer', { keyPrefix: 'collaboration' })
  const [choices, setChoices] = useState<Choice[]>([])
  const { plan, username } = review
  const preview = useMemo(() => plan?.resolve(choices), [plan, choices])
  const complete = plan?.differences.every((_, i) => choices[i] !== undefined)
  return (
    <section
      className="space-y-3 border-b bg-slate-50 px-5 py-4 text-sm dark:bg-slate-900"
      data-testid="live-review"
    >
      <p>
        {username && (
          <strong className="mr-2">{t('author', { name: username })}</strong>
        )}
        {t('compare')}
      </p>
      {plan?.differences.map((diff, index) => (
        <fieldset
          key={index}
          className="min-w-0 space-y-2 rounded-lg border p-3"
        >
          <legend className="px-1 font-semibold">
            {t('block', { number: diff.block })}
            {diff.cell && ' · ' + t('cell', diff.cell)}
          </legend>
          <p className="text-muted-foreground">{t('original')}</p>
          <pre className="bg-background max-h-28 overflow-auto rounded-md p-2 break-words whitespace-pre-wrap">
            {diff.original.trim() || t('empty')}
          </pre>
          <div className="grid gap-2 sm:grid-cols-2">
            {(['local', 'remote'] as const).map((side) => (
              <label
                key={side}
                className={
                  'bg-background min-w-0 cursor-pointer rounded-md border p-3 ' +
                  (choices[index] === side
                    ? 'border-primary ring-primary ring-1'
                    : '')
                }
              >
                <span className="flex items-center gap-2 font-medium">
                  <input
                    type="radio"
                    name={'decision-' + index}
                    data-testid={'live-' + side + '-' + index}
                    checked={choices[index] === side}
                    onChange={() =>
                      setChoices((old) => {
                        const next = old.slice()
                        next[index] = side
                        return next
                      })
                    }
                  />
                  {t(side)}
                </span>
                <span className="mt-2 block max-h-40 overflow-auto font-mono break-words whitespace-pre-wrap">
                  {diff[side].trim() || t('empty')}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      ))}
      {preview != null && (
        <div>
          <p className="mb-1 font-semibold">{t('preview')}</p>
          <pre
            className="bg-background max-h-52 overflow-auto rounded-md border p-3 break-words whitespace-pre-wrap"
            data-testid="live-preview"
          >
            {preview || t('empty')}
          </pre>
        </div>
      )}
      {(!plan || (complete && preview == null)) && (
        <p role="status">{t('manual')}</p>
      )}
      <details>
        <summary className="cursor-pointer">{t('remoteSource')}</summary>
        <pre
          className="bg-background mt-1 max-h-48 overflow-auto rounded-md border p-3 break-words whitespace-pre-wrap"
          data-testid="live-remote"
        >
          {remote}
        </pre>
      </details>
      <div className="flex flex-wrap gap-2">
        {plan && (
          <Button
            size="sm"
            data-testid="live-apply"
            disabled={!online || preview == null}
            onClick={() => onResolve(choices)}
          >
            {t('apply')}
          </Button>
        )}
        <Button
          size="sm"
          variant="outline"
          disabled={!online}
          onClick={() => {
            if (window.confirm(t('discardConfirm'))) onAdopt()
          }}
          data-testid="live-adopt"
        >
          {t('adopt')}
        </Button>
      </div>
      {!online && <p role="status">{t('offline')}</p>}
    </section>
  )
}
