import { useLayoutEffect, useMemo, useRef, useState } from 'react'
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
  const [selected, setSelected] = useState(-1)
  const panel = useRef<HTMLPreElement>(null)
  const highlight = useRef<HTMLElement>(null)
  const { plan, username } = review
  const preview = useMemo(
    () => plan?.preview(choices, selected),
    [plan, choices, selected],
  )
  const current = plan?.differences[selected]
  useLayoutEffect(() => {
    const box = panel.current
    const mark = highlight.current
    if (!box || !mark || !preview) return
    const rect = mark.getBoundingClientRect()
    // Keep some context above the selection, even when the highlighted
    // block is longer than the viewport. Leave keyboard focus on the radio.
    box.scrollTop +=
      rect.top - box.getBoundingClientRect().top - box.clientHeight / 3
    box.scrollIntoView({ block: 'nearest', behavior: 'instant' })
  }, [preview])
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
                    onChange={() => {
                      setSelected(index)
                      setChoices((old) => {
                        const next = old.slice()
                        next[index] = side
                        return next
                      })
                    }}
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
          <p className="mb-1 font-semibold" role="status">
            {t('preview')}
            {current && (
              <span className="text-muted-foreground text-xs font-normal">
                {' · ' + t('block', { number: current.block })}
                {current.cell && ' · ' + t('cell', current.cell)}
                {' · ' + t(choices[selected])}
                {preview.from === preview.to && ' · ' + t('empty')}
              </span>
            )}
          </p>
          <pre
            ref={panel}
            className="bg-background max-h-52 overflow-auto rounded-md border p-3 break-words whitespace-pre-wrap"
            data-testid="live-preview"
            aria-label={t('preview')}
            tabIndex={0}
          >
            {preview.text.slice(0, preview.from)}
            {current && (
              <mark
                ref={highlight}
                className="bg-primary/15 text-foreground rounded-sm font-semibold underline decoration-2 underline-offset-2 empty:inline-block empty:h-[1em] empty:border-l-2 empty:align-middle"
              >
                {preview.text.slice(preview.from, preview.to)}
              </mark>
            )}
            {preview.text.slice(preview.to)}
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
