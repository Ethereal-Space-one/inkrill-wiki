import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { Textarea } from '@/components/ui/textarea'
import { Plus, Trash2 } from 'lucide-react'
import type { Node } from 'prosemirror-model'
import type { EditorState } from 'prosemirror-state'
import type { EditorView } from 'prosemirror-view'
import { Fragment, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { CommandSession } from './inlineCommandActions'
import { applyEquation } from './StructuredBlockCommands'
import {
  equationNode,
  equationPreview,
  inlineContext,
  readEquation,
  type Equation,
} from './EquationSource'

type Props = {
  view: EditorView
  state: EditorState
  onClose: () => void
} & (
  | { original: Node; session?: never }
  | { session: { current: CommandSession | null }; original?: never }
)

function without(value: Equation, index: number): Equation {
  const text = [...value.text]
  text.splice(index, 2, text[index] + text[index + 1])
  return {
    display: false,
    text,
    formulas: value.formulas.filter((_, i) => i !== index),
  }
}

export function EquationDialog({
  view,
  state,
  original,
  session,
  onClose,
}: Props) {
  const { t } = useTranslation('editor')
  const [context] = useState(() =>
    original ? undefined : inlineContext(state),
  )
  const [value, setValue] = useState<Equation>(
    () =>
      (original && readEquation(original)) ?? {
        display: !context || context.every((s) => !s),
        text: context ?? [],
        formulas: [''],
      },
  )
  const field = useRef<HTMLTextAreaElement>(null)
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState(false)
  const [index, setIndex] = useState(0)
  const { formulas, display, text } = value
  const preview = useMemo(
    () => formulas.map((tex) => equationPreview(tex, display)),
    [formulas, display],
  )
  const current = useMemo(
    () => (display ? { ...value, text: [] } : value),
    [display, value],
  )
  const valid = useMemo(() => !!equationNode(current), [current])
  const invalid = preview.findIndex((item, i) => !item && !!formulas[i].trim())
  const filled = formulas.every((tex) => !!tex.trim())
  const hint =
    invalid >= 0
      ? t('equation.invalid', { index: invalid + 1 })
      : filled && !valid
        ? t('equation.boundary')
        : ''
  const active = () =>
    !view.isDestroyed &&
    view.editable &&
    !view.dom.closest('[hidden]') &&
    (!session || session.current?.commandView() === view)
  function submit(remove = false) {
    if (remove && !original) return
    const data = remove ? (display ? null : without(current, index)) : current
    if (data && equationNode(data) === undefined) {
      setError(t('equation.boundary'))
      return
    }
    if (!active() || !applyEquation(view, state, data, original)) {
      setError(t('visual.targetChanged'))
      return
    }
    onClose()
  }
  function update(next: Equation) {
    setConfirm(false)
    setError('')
    setValue(next)
  }
  function focus(i: number) {
    setConfirm(false)
    setIndex(i)
    field.current?.focus()
  }
  function surrounding(i: number) {
    return (
      <label className="text-muted-foreground grid min-w-0 gap-1 text-xs">
        {t(i === index ? 'equation.before' : 'equation.after')}
        <Textarea
          rows={1}
          className="text-foreground max-h-24 min-h-10"
          value={text[i]}
          data-testid={i === index ? 'equation-before' : 'equation-after'}
          onChange={(e) =>
            update({
              ...value,
              text: text.map((chunk, n) => (i === n ? e.target.value : chunk)),
            })
          }
        />
      </label>
    )
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent
        data-testid="equation-dialog"
        className="max-h-[90dvh] gap-4 overflow-y-auto sm:max-w-lg"
        aria-describedby={undefined}
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          field.current?.focus()
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          if (active()) view.focus()
        }}
      >
        <DialogTitle>{t('equation.label')}</DialogTitle>
        {context && formulas.length === 1 ? (
          <div className="bg-muted grid grid-cols-2 gap-1 rounded-lg p-1">
            {[false, true].map((block) => (
              <Button
                type="button"
                variant={display === block ? 'secondary' : 'ghost'}
                className={display === block ? 'bg-background shadow-sm' : ''}
                aria-pressed={display === block}
                key={String(block)}
                data-testid={block ? 'equation-display' : 'equation-inline'}
                onClick={() => {
                  update({ ...value, display: block })
                  focus(0)
                }}
              >
                {t(block ? 'equation.display' : 'equation.inline')}
              </Button>
            ))}
          </div>
        ) : null}
        <div className="bg-muted/30 min-w-0 rounded-lg border p-3">
          <div className="text-muted-foreground mb-1 flex min-w-0 flex-wrap items-center gap-2 text-xs">
            <span>{t('equation.preview')}</span>
            {!display &&
              formulas.length > 1 &&
              formulas.map((_, i) => (
                <Button
                  type="button"
                  variant={index === i ? 'secondary' : 'ghost'}
                  size="sm"
                  key={i}
                  data-testid="equation-select"
                  aria-pressed={i === index}
                  onClick={() => focus(i)}
                >
                  {i + 1}
                </Button>
              ))}
            {!display && (
              <Button
                className="ms-auto"
                size="sm"
                type="button"
                variant="ghost"
                data-testid="equation-add"
                onClick={() => {
                  // Keep the text after the active expression in place.
                  // Adjacent dollar delimiters need a separating space.
                  const chunks = [...text]
                  const expressions = [...formulas]
                  chunks.splice(index + 1, 0, ' ')
                  expressions.splice(index + 1, 0, '')
                  update({ ...value, formulas: expressions, text: chunks })
                  focus(index + 1)
                }}
              >
                <Plus aria-hidden />
                {t('equation.add')}
              </Button>
            )}
          </div>
          <div
            className="max-h-[20dvh] min-h-9 overflow-auto py-1 break-words whitespace-pre-wrap"
            data-testid="equation-preview"
          >
            {preview.map((ok, i) => (
              <Fragment key={i}>
                {!display && text[i]}
                {ok ? (
                  <span
                    className={
                      !display && index === i ? 'bg-accent rounded-sm' : ''
                    }
                    ref={(el) => {
                      if (el) equationPreview(formulas[i], display, el)
                    }}
                  />
                ) : (
                  <span className="text-muted-foreground font-mono">
                    {formulas[i] || '…'}
                  </span>
                )}
              </Fragment>
            ))}
            {!display && text[text.length - 1]}
          </div>
        </div>
        {!display && surrounding(index)}
        <label className="grid min-w-0 gap-1 text-sm">
          {t('equation.input')}
          <Textarea
            ref={field}
            className="max-h-[25dvh] min-h-16 font-mono"
            rows={display ? 4 : 2}
            spellCheck={false}
            data-testid="equation-source"
            aria-invalid={invalid === index}
            placeholder="E=mc^2"
            value={formulas[index]}
            onChange={(e) =>
              update({
                ...value,
                formulas: formulas.map((tex, i) =>
                  i === index ? e.target.value : tex,
                ),
              })
            }
          />
        </label>
        {!display && surrounding(index + 1)}
        {(error || confirm || hint) && (
          <p className="text-destructive text-sm" role="alert">
            {error || (confirm ? t('equation.removeHint') : hint)}
          </p>
        )}
        <div className="flex flex-wrap items-center justify-end gap-2">
          {!confirm && (original || formulas.length > 1) && (
            <Button
              variant="ghost"
              type="button"
              size="icon"
              className="text-destructive me-auto size-10"
              data-testid="equation-delete"
              aria-label={t('equation.remove')}
              title={t('equation.remove')}
              onClick={() => {
                if (formulas.length === 1) {
                  setConfirm(true)
                  return
                }
                update(without(current, index))
                focus(Math.min(index, formulas.length - 2))
              }}
            >
              <Trash2 aria-hidden />
            </Button>
          )}
          <Button
            variant="outline"
            type="button"
            data-testid="equation-cancel"
            onClick={() => (confirm ? setConfirm(false) : onClose())}
          >
            {t('structured.cancel')}
          </Button>
          {confirm ? (
            <Button
              variant="destructive"
              type="button"
              data-testid="equation-confirm-delete"
              onClick={() => submit(true)}
            >
              {t('structured.confirm')}
            </Button>
          ) : (
            <Button
              type="button"
              data-testid="equation-apply"
              disabled={!valid}
              onClick={() => submit()}
            >
              {t(original ? 'structured.save' : 'structured.insert')}
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
