import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import {
  ChevronsUpDown,
  ChevronDown,
  MessageSquareText,
  Trash2,
} from 'lucide-react'
import type { Node } from 'prosemirror-model'
import type { EditorState } from 'prosemirror-state'
import type { EditorView } from 'prosemirror-view'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { CommandSession } from './inlineCommandActions'
import { applyStructured } from './StructuredBlockCommands'
import {
  calloutTypes,
  hasImplicitTitle,
  readStructured,
  type TextBlockValue,
} from './StructuredBlockSource'

type Props = {
  kind: TextBlockValue['kind']
  view: EditorView
  state: EditorState
  onClose: () => void
} & (
  | { original: Node; session?: never }
  | { session: { current: CommandSession | null }; original?: never }
)

export function StructuredBlockDialog({
  kind,
  view,
  state,
  original,
  session,
  onClose,
}: Props) {
  const { t } = useTranslation('editor')
  const [value, setValue] = useState<TextBlockValue>(() => {
    const existing = original && readStructured(original)
    if (existing?.kind === kind) return existing
    return {
      kind,
      title: '',
      body: '',
      tone: 'info',
      expanded: false,
    }
  })
  const [confirm, setConfirm] = useState(false)
  const [error, setError] = useState('')
  const toggle = kind === 'toggle'
  function change(update: Partial<TextBlockValue>) {
    setValue({ ...value, ...update })
    setConfirm(false)
    setError('')
  }
  function current() {
    return (
      !view.isDestroyed &&
      view.editable &&
      !view.composing &&
      !view.dom.closest('[hidden]') &&
      (!session || session.current?.commandView() === view)
    )
  }
  function submit() {
    if (!current() || state !== view.state) {
      setError(t('visual.targetChanged'))
    } else if (applyStructured(view, state, confirm ? null : value, original)) {
      onClose()
    } else setError(t('structured.invalid'))
  }
  const Icon = toggle ? ChevronsUpDown : MessageSquareText
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent
        data-testid="structured-dialog"
        className="w-[calc(100%-1.5rem)] max-w-md gap-4 rounded-2xl p-4 sm:p-5"
        aria-describedby={undefined}
        onCloseAutoFocus={(e) => {
          e.preventDefault()
          if (current()) view.focus()
        }}
      >
        <DialogTitle className="flex items-center gap-2 pe-7 text-base">
          <Icon className="size-4" aria-hidden />
          {t('structured.' + kind)}
        </DialogTitle>
        <form
          className="grid min-w-0 gap-3 text-sm"
          onSubmit={(event) => {
            event.preventDefault()
            if (!confirm) submit()
          }}
        >
          <label className="grid min-w-0 gap-1.5">
            {t(toggle ? 'structured.title' : 'structured.optional')}
            <Input
              data-testid="structured-title"
              className="h-10"
              value={value.title}
              onChange={(e) => change({ title: e.target.value })}
              required={toggle}
            />
          </label>
          {toggle ? (
            <label className="flex min-h-8 items-center gap-2">
              <input
                className="size-4 accent-current"
                data-testid="structured-expanded"
                type="checkbox"
                checked={value.expanded}
                onChange={(e) => change({ expanded: e.target.checked })}
              />
              {t('structured.expanded')}
            </label>
          ) : (
            <label className="grid min-w-0 gap-1.5">
              {t('structured.tone')}
              <span className="relative">
                <select
                  data-testid="structured-type"
                  value={value.tone}
                  className="border-input bg-background focus-visible:ring-ring h-10 w-full appearance-none rounded-lg border ps-3 pe-9 text-base focus-visible:ring-2 focus-visible:outline-hidden md:text-sm"
                  onChange={(e) =>
                    change({ tone: e.target.value as TextBlockValue['tone'] })
                  }
                >
                  {calloutTypes.map((tone) => (
                    <option key={tone} value={tone}>
                      {t('structured.' + tone)}
                    </option>
                  ))}
                </select>
                <ChevronDown
                  className="text-muted-foreground pointer-events-none absolute end-3 top-3 size-4"
                  aria-hidden
                />
              </span>
            </label>
          )}
          <label className="grid min-w-0 gap-1.5">
            {t('structured.body')}
            <Textarea
              data-testid="structured-body"
              rows={4}
              className="max-h-[40dvh] min-h-24 resize-y"
              value={value.body}
              onChange={(e) => change({ body: e.target.value })}
              required
            />
          </label>
          {hasImplicitTitle(value) && (
            <p
              className="text-muted-foreground text-xs leading-relaxed"
              role="status"
            >
              {t('structured.autoTitle')}
            </p>
          )}
          {error && (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          )}
          {confirm && (
            <p role="alert" className="text-destructive">
              {t('structured.removeHint')}
            </p>
          )}
          <div className="flex flex-wrap items-center justify-end gap-2">
            {original && !confirm && (
              <Button
                data-testid="structured-delete"
                type="button"
                variant="ghost"
                size="icon"
                aria-label={t('structured.remove')}
                title={t('structured.remove')}
                className="text-destructive me-auto size-10"
                onClick={() => {
                  setConfirm(true)
                  setError('')
                }}
              >
                <Trash2 aria-hidden />
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              data-testid="structured-cancel"
              className="min-h-10"
              onClick={() => (confirm ? setConfirm(false) : onClose())}
            >
              {t('structured.cancel')}
            </Button>
            {confirm ? (
              <Button
                variant="destructive"
                data-testid="structured-confirm-delete"
                className="min-h-10"
                type="button"
                onClick={submit}
              >
                {t('structured.confirm')}
              </Button>
            ) : (
              <Button
                data-testid="structured-apply"
                className="min-h-10"
                type="submit"
                disabled={!value.body.trim() || (toggle && !value.title.trim())}
              >
                {t(original ? 'structured.save' : 'structured.insert')}
              </Button>
            )}
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
