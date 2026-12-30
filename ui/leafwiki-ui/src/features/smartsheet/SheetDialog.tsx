import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, Download, TableProperties, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import type { TFunction } from 'i18next'
import type { EditorView } from 'prosemirror-view'
import type { EditorState } from 'prosemirror-state'
import type { Node } from 'prosemirror-model'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { sessionGuard } from '@/lib/api/browserSession'
import { sessionMatches } from '../editor/editorSession'
import { applyStructured } from '../collaboration/StructuredBlockCommands'
import { readStructured } from '../collaboration/StructuredBlockSource'
import type { CommandSession } from '../collaboration/inlineCommandActions'
import { useInterruptedSheet } from './interrupted'
import { SheetEditor } from './SheetEditor'
import {
  newId,
  readSheet,
  writeSheet,
  type Field,
  type Sheet,
  type SheetView,
} from './model'
import { downloadSheet, downloadUnfinished } from './exports'
import { planSheetMerge, type SheetMergePlan } from './merge'
import { SheetPreview, type SheetCell } from './SheetPreview'

export type SheetTarget = { view: EditorView; state: EditorState } & (
  | { original: Node; initial: Sheet; cell?: SheetCell }
  | { original?: undefined; initial?: undefined; cell?: undefined }
)

function newSheet(t: TFunction<'editor'>): Sheet {
  const fields: Field[] = [
    { id: newId(), name: t('smartSheet.name'), type: 'text', options: [] },
    {
      id: newId(),
      name: t('smartSheet.status'),
      type: 'select',
      options: [
        t('smartSheet.todo'),
        t('smartSheet.doing'),
        t('smartSheet.complete'),
      ],
    },
    { id: newId(), name: t('smartSheet.due'), type: 'date', options: [] },
    { id: newId(), name: t('smartSheet.points'), type: 'number', options: [] },
    { id: newId(), name: t('smartSheet.done'), type: 'checkbox', options: [] },
  ]
  const views: SheetView[] = (['grid', 'board', 'cards'] as const).map(
    (kind) => ({
      kind,
      id: newId(),
      name: t(`sheetEditor.${kind}`),
      groupBy: kind === 'board' ? fields[1].id : '',
      filters: [],
      sorts: [],
    }),
  )
  const row = {
    id: newId(),
    cells: Object.fromEntries(fields.map((f) => [f.id, ''])),
  }
  return {
    kind: 'smartsheet',
    version: 1,
    id: newId(),
    title: t('smartSheet.title'),
    fields,
    rows: [row],
    views,
    defaultView: views[0].id,
  }
}

type Choice = 'local' | 'remote'
type Review = {
  plan: SheetMergePlan
  source: string
  choices: Choice[]
  changed: boolean
}

// If another editor replaces the node, only a unique stable sheet ID can
// identify its successor. Never infer a target from a title or an ordinal.
function findSheet(doc: Node, id: string) {
  const sheets = doc.children.filter((n) => {
    if (n.attrs.kind !== 'smartsheet') return false
    const sheet = readStructured(n)
    return sheet?.kind === 'smartsheet' && sheet.id === id
  })
  return sheets.length === 1 ? sheets[0] : undefined
}

export function SheetDialog({
  target,
  pageId,
  generation,
  session,
  userId,
  writable,
  onClose,
}: {
  target: SheetTarget
  pageId: string
  generation?: string
  session: { current: CommandSession | null }
  userId: string
  writable: boolean
  onClose: () => void
}) {
  const { t } = useTranslation('editor')
  const { view, state, initial, original } = target
  const [currentSession] = useState(sessionGuard)
  const ownsDraft = () => currentSession() && sessionMatches(userId)
  const [start] = useState(() => initial ?? newSheet(t))
  const [value, setValue] = useState(start)
  const [review, setReview] = useState<Review>()
  const [confirm, setConfirm] = useState<'remove' | 'discard'>()
  const [stale, setStale] = useState(false)
  const valid = !!writeSheet(value)
  const dirty = value !== start
  const blocked = stale || !writable
  const finish = useInterruptedSheet(
    { userId, pageId, generation },
    dirty ? value : undefined,
    onClose,
  )
  useEffect(() => {
    if (!dirty) return
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = true
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])
  function cancel() {
    if (confirm) {
      setConfirm(undefined)
      return
    }
    if (review) {
      setReview(undefined)
      return
    }
    if (dirty) setConfirm('discard')
    else finish()
  }
  function reject() {
    setConfirm(undefined)
    setReview(undefined)
    setStale(true)
  }
  function commit(remove = false) {
    if (
      !writable ||
      view.isDestroyed ||
      !view.editable ||
      !ownsDraft() ||
      session.current?.commandView() !== view
    )
      return reject()
    let current = original
    let next = remove ? null : value
    let merged = false
    if (original && initial) {
      if (view.state.doc !== state.doc) {
        if (findSheet(state.doc, initial.id) !== original) return reject()
        current = findSheet(view.state.doc, initial.id)
      }
      if (!current) return reject()
      if (current.attrs.source !== original.attrs.source || review) {
        const remote = readStructured(current)
        if (remove || remote?.kind !== 'smartsheet') return reject()
        const plan = planSheetMerge(initial, value, remote)
        if (!plan) return reject()
        const changed = !!review && review.source !== current.attrs.source
        if (changed || (!review && plan.differences.length > 0)) {
          setReview({
            plan,
            source: current.attrs.source,
            choices: [],
            changed,
          })
          return
        }
        next = plan.resolve(review?.choices ?? [])
        if (!next) return reject()
        merged = plan.sharedEdit
      }
    } else if (state !== view.state) return reject()
    if (!applyStructured(view, view.state, next, current)) return reject()
    if (merged) toast.success(t('smartSheet.merged'))
    finish()
  }
  function download() {
    try {
      if (!ownsDraft()) return toast.error(t('smartSheet.exportFailed'))
      if (valid) downloadSheet(value)
      else downloadUnfinished(value)
    } catch {
      toast.error(t('smartSheet.exportFailed'))
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) cancel()
      }}
    >
      <DialogContent
        aria-describedby={undefined}
        data-testid="sheet-dialog"
        className="w-[calc(100%-1rem)] max-w-5xl gap-3 rounded-2xl p-3 sm:p-5"
        onOpenAutoFocus={(e) => {
          if (target.cell) e.preventDefault()
        }}
        onCloseAutoFocus={(e) => {
          e.preventDefault()
          if (!view.isDestroyed && view.editable) view.focus()
        }}
      >
        <DialogTitle className="flex items-center gap-2 pe-9 text-base">
          <TableProperties className="size-4" aria-hidden />
          {t(initial ? 'smartSheet.edit' : 'smartSheet.label')}
        </DialogTitle>
        {/* Keep the in-progress field edit, including the last valid option
            name, alive when Escape temporarily opens a confirmation. */}
        {!review && (
          <fieldset
            hidden={!!confirm}
            disabled={blocked || !!confirm}
            className="min-w-0"
          >
            <SheetEditor
              value={value}
              onChange={setValue}
              initialCell={target.cell}
            />
          </fieldset>
        )}
        {blocked && (
          <p
            role="alert"
            data-testid="sheet-stale"
            className="text-destructive text-sm"
          >
            {t('smartSheet.stale')}
          </p>
        )}
        {!valid && !confirm && !review && (
          <p role="alert" className="text-destructive text-sm">
            {t('smartSheet.invalid')}
          </p>
        )}
        {confirm ? (
          <p role="alert" className="text-sm">
            {t(
              confirm === 'remove' ? 'smartSheet.remove' : 'smartSheet.discard',
            )}
          </p>
        ) : (
          review && <ConflictList review={review} update={setReview} />
        )}
        <footer className="bg-background sticky -bottom-3 flex flex-wrap items-center justify-end gap-2 border-t py-2 sm:-bottom-5">
          {initial && !confirm && !review && !blocked && (
            <Button
              type="button"
              size="icon"
              variant="ghost"
              className="text-destructive me-auto"
              aria-label={t('structured.remove')}
              title={t('structured.remove')}
              data-testid="sheet-remove"
              onClick={() => setConfirm('remove')}
            >
              <Trash2 />
            </Button>
          )}
          {blocked && dirty && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="me-auto"
              data-testid="sheet-draft"
              onClick={download}
            >
              <Download />
              {t('smartSheet.draft')}
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            data-testid="sheet-cancel"
            onClick={cancel}
          >
            {t(review || confirm ? 'smartSheet.back' : 'structured.cancel')}
          </Button>
          {confirm ? (
            <Button
              type="button"
              variant="destructive"
              data-testid={'sheet-confirm-' + confirm}
              disabled={blocked && confirm === 'remove'}
              onClick={() => (confirm === 'remove' ? commit(true) : finish())}
            >
              {t(
                confirm === 'remove'
                  ? 'structured.confirm'
                  : 'comments.discard',
              )}
            </Button>
          ) : review ? (
            <Button
              type="button"
              data-testid="sheet-confirm-merge"
              disabled={
                blocked ||
                review.plan.differences.some((_, i) => !review.choices[i])
              }
              onClick={() => commit()}
            >
              {t('smartSheet.apply')}
            </Button>
          ) : (
            <Button
              type="button"
              data-testid="sheet-save"
              disabled={!valid || blocked}
              onClick={() => commit()}
            >
              {t(initial ? 'structured.save' : 'structured.insert')}
            </Button>
          )}
        </footer>
      </DialogContent>
    </Dialog>
  )
}

function ConflictList({
  review,
  update,
}: {
  review: Review
  update: (next: Review) => void
}) {
  const { t } = useTranslation('editor')
  const { plan, choices, changed } = review
  return (
    <div
      data-testid="sheet-conflicts"
      className="grid max-h-[55dvh] min-w-0 gap-3 overflow-auto text-sm"
    >
      {changed && (
        <strong data-testid="sheet-changed" role="alert">
          {t('smartSheet.changed')}
        </strong>
      )}
      {!!plan.differences.length && (
        <p>
          {t(plan.sharedEdit ? 'smartSheet.conflicts' : 'smartSheet.structure')}
        </p>
      )}
      {plan.differences.map((d, i) => (
        <div
          key={i}
          data-testid="sheet-conflict"
          className="grid min-w-0 gap-2 rounded-xl border p-3"
        >
          {d.cell && (
            <p>
              {t('smartSheet.position', { ...d.cell, row: d.cell.row - 1 })} ·{' '}
              {t('smartSheet.prior')} {d.original || '—'}
            </p>
          )}
          <div className="grid min-w-0 gap-2 sm:grid-cols-2">
            {(['local', 'remote'] as const).map((choice) => {
              const table = !d.cell && readSheet(d[choice])
              return (
                <div key={choice} className="min-w-0 space-y-2">
                  <button
                    type="button"
                    data-testid={'sheet-choose-' + choice}
                    aria-pressed={choices[i] === choice}
                    className="hover:bg-surface-alt aria-pressed:border-foreground aria-pressed:bg-primary aria-pressed:text-primary-foreground grid w-full min-w-0 content-start gap-1 rounded-lg border p-3 text-start"
                    onClick={() => {
                      const picks = choices.slice()
                      picks[i] = choice
                      update({ ...review, choices: picks })
                    }}
                  >
                    <strong className="flex items-center justify-between gap-1">
                      {t(
                        choice === 'local'
                          ? 'smartSheet.mine'
                          : 'smartSheet.peer',
                      )}
                      {choices[i] === choice && (
                        <Check aria-hidden className="size-4" />
                      )}
                    </strong>
                    {!table && (
                      <span
                        dir="auto"
                        className="max-h-36 overflow-auto [overflow-wrap:anywhere] whitespace-pre-wrap"
                      >
                        {d[choice] || '—'}
                      </span>
                    )}
                  </button>
                  {table && <SheetPreview sheet={table} />}
                </div>
              )
            })}
          </div>
        </div>
      ))}
    </div>
  )
}
