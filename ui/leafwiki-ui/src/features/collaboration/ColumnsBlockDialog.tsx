import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { Textarea } from '@/components/ui/textarea'
import {
  ArrowLeft,
  ArrowRight,
  Columns2,
  Columns3,
  Plus,
  Trash2,
  X,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { writeColumnsBlock, type ColumnsBlockValue } from './ColumnsBlockSource'

type Props = {
  initial?: ColumnsBlockValue
  onApply: (value: ColumnsBlockValue | null) => boolean
  onClose: () => void
  onReturnFocus: () => void
}

export function ColumnsBlockDialog({
  initial,
  onApply,
  onClose,
  onReturnFocus,
}: Props) {
  const { t } = useTranslation('editor')
  const [columns, setColumns] = useState(initial?.columns ?? 2)
  const [cards, setCards] = useState(() =>
    (initial?.cards ?? ['', '']).map((body, id) => ({ body, id })),
  )
  const nextId = useRef(cards.length)
  const list = useRef<HTMLDivElement>(null)
  const [confirm, setConfirm] = useState<number | 'block' | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const feedback = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    if (error || confirm !== null) feedback.current?.focus()
  }, [confirm, error])

  function reset() {
    setConfirm(null)
    setError('')
    setNotice('')
  }
  function edit(next: typeof cards, focus?: number) {
    reset()
    setCards(next)
    if (focus !== undefined)
      requestAnimationFrame(() =>
        list.current?.querySelectorAll('textarea')[focus]?.focus(),
      )
  }
  function add() {
    edit([...cards, { id: nextId.current++, body: '' }], cards.length)
  }
  function resize(count: 2 | 3) {
    reset()
    setColumns(count)
    if (cards.length < count) add()
    // Do not discard a populated third card. It wraps into the second row.
    else if (
      count === 2 &&
      columns === 3 &&
      cards.length === 3 &&
      !cards[2].body
    )
      edit(cards.slice(0, 2))
  }
  function move(i: number, to: number) {
    const next = cards.slice()
    ;[next[i], next[to]] = [next[to], next[i]]
    edit(next, to)
    setNotice(t('columnsBlock.moved', { index: to + 1 }))
  }
  function commit(value: ColumnsBlockValue | null) {
    reset()
    if (value && !writeColumnsBlock(value)) {
      setError(t('columnsBlock.invalid'))
      return
    }
    if (onApply(value)) onClose()
    else setError(t('visual.targetChanged'))
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent
        className="w-[calc(100%-1.5rem)] max-w-3xl gap-4 rounded-2xl p-4 sm:p-5"
        data-testid="columns-dialog"
        aria-describedby={undefined}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          onReturnFocus()
        }}
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          list.current?.querySelector('textarea')?.focus()
        }}
      >
        <DialogTitle className="flex items-center gap-2 pe-7 text-base">
          <Columns2 className="size-4" aria-hidden />
          {t('columnsBlock.label')}
        </DialogTitle>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div
            role="group"
            aria-label={t('columnsBlock.layout')}
            className="bg-surface-alt border-border flex items-center gap-0.5 rounded-xl border p-1"
          >
            {([2, 3] as const).map((n) => {
              const Icon = n === 2 ? Columns2 : Columns3
              const label = t(
                n === 2 ? 'columnsBlock.two' : 'columnsBlock.three',
              )
              return (
                <Button
                  key={n}
                  variant="ghost"
                  type="button"
                  className="aria-pressed:bg-background px-3 aria-pressed:shadow-sm"
                  data-testid={'columns-layout-' + n}
                  aria-label={label}
                  title={label}
                  aria-pressed={columns === n}
                  onClick={() => resize(n)}
                >
                  <Icon aria-hidden />
                  <span aria-hidden className="max-sm:hidden">
                    {label}
                  </span>
                  <span aria-hidden className="sm:hidden">
                    {n}
                  </span>
                </Button>
              )
            })}
          </div>
          <Button
            type="button"
            variant="ghost"
            data-testid="columns-add"
            className="px-2"
            onClick={add}
          >
            <Plus aria-hidden />
            {t('columnsBlock.add')}
          </Button>
        </div>
        <div
          ref={list}
          className={
            'grid min-w-0 gap-3 ' +
            (columns === 2 ? 'sm:grid-cols-2' : 'sm:grid-cols-3')
          }
        >
          {cards.map(({ id, body }, i) => {
            const label = t('columnsBlock.card', { index: i + 1 })
            return (
              <div key={id} className="grid min-w-0 gap-1.5">
                <div className="flex items-center gap-0.5">
                  <span className="text-muted-foreground me-auto ps-1 text-xs">
                    {label}
                  </span>
                  {([-1, 1] as const).map((delta) => {
                    const title = t(
                      delta === -1
                        ? 'columnsBlock.previous'
                        : 'columnsBlock.next',
                      { index: i + 1 },
                    )
                    const Icon = delta === -1 ? ArrowLeft : ArrowRight
                    return (
                      <Button
                        type="button"
                        key={delta}
                        variant="ghost"
                        size="icon"
                        data-testid={
                          delta === -1 ? 'columns-previous' : 'columns-next'
                        }
                        aria-label={title}
                        title={title}
                        disabled={!cards[i + delta]}
                        onClick={() => move(i, i + delta)}
                      >
                        <Icon className="rotate-90 sm:rotate-0" aria-hidden />
                      </Button>
                    )
                  })}
                  {cards.length > 2 && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={t('columnsBlock.remove', { index: i + 1 })}
                      title={t('columnsBlock.remove', { index: i + 1 })}
                      data-testid="columns-remove"
                      onClick={() => {
                        reset()
                        setConfirm(i)
                      }}
                    >
                      <X aria-hidden />
                    </Button>
                  )}
                </div>
                <Textarea
                  aria-label={label}
                  value={body}
                  rows={4}
                  data-testid="columns-body"
                  placeholder={t('columnsBlock.placeholder')}
                  className="max-h-[45dvh] min-h-24 resize-y leading-relaxed"
                  onChange={(event) =>
                    edit(
                      cards.map((card, at) =>
                        at === i ? { id, body: event.target.value } : card,
                      ),
                    )
                  }
                />
              </div>
            )
          })}
        </div>
        <span role="status" className="sr-only">
          {notice}
        </span>
        {error && (
          <p
            ref={feedback}
            tabIndex={-1}
            role="alert"
            className="text-destructive text-sm"
          >
            {error}
          </p>
        )}
        {confirm !== null && (
          <p
            ref={feedback}
            tabIndex={-1}
            role="alert"
            className="text-destructive text-sm"
          >
            {confirm === 'block'
              ? t('structured.removeHint')
              : t('columnsBlock.confirm', { index: confirm + 1 })}
          </p>
        )}
        <div className="flex flex-wrap items-center justify-end gap-2">
          {initial && confirm === null && (
            <Button
              data-testid="columns-delete"
              type="button"
              variant="ghost"
              size="icon"
              className="text-destructive me-auto size-10"
              aria-label={t('structured.remove')}
              title={t('structured.remove')}
              onClick={() => {
                reset()
                setConfirm('block')
              }}
            >
              <Trash2 aria-hidden />
            </Button>
          )}
          <Button
            type="button"
            className="min-h-10"
            variant="outline"
            data-testid="columns-cancel"
            onClick={() => (confirm === null ? onClose() : reset())}
          >
            {t('structured.cancel')}
          </Button>
          {confirm === null ? (
            <Button
              type="button"
              className="min-h-10"
              data-testid="columns-apply"
              disabled={cards.some((c) => !c.body.trim())}
              onClick={() =>
                commit({
                  kind: 'columns',
                  columns,
                  cards: cards.map((card) => card.body),
                })
              }
            >
              {t(initial ? 'structured.save' : 'structured.insert')}
            </Button>
          ) : (
            <Button
              type="button"
              variant="destructive"
              className="min-h-10"
              data-testid="columns-confirm-delete"
              onClick={() => {
                if (confirm === 'block') {
                  commit(null)
                  return
                }
                const next = cards.filter((_, i) => i !== confirm)
                if (next.length < columns) setColumns(2)
                edit(next, Math.min(confirm, next.length - 1))
              }}
            >
              {t('structured.confirm')}
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
