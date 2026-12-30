import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Check } from 'lucide-react'
import type { EditorState } from 'prosemirror-state'
import type { EditorView } from 'prosemirror-view'
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import {
  commandTarget,
  dispatchInline,
  type CommandSession,
} from './inlineCommandActions'
import {
  maxStatusLength,
  prepareInlineToken,
  removeInlineToken,
  tokenTarget,
  validStatusLabel,
  type TokenInput,
} from './inlineTokenCommands'
import {
  isTokenDate,
  tokenColors,
  type TokenColor,
  type TokenKind,
} from './inlineTokenSyntax'
import './inlineTokens.css'

const emojiGroups = [
  { key: 'emojiFaces', icons: '😀 😊 😂 🥳 🤔 😅 👍 👏 🙏 💪 👋 🤝' },
  { key: 'emojiSymbols', icons: '❤️ 💡 🔥 🎉 ⭐ 🚀 ✅ ❌ ⚠️ ❓ 📌 📅' },
  { key: 'emojiWork', icons: '📝 💬 🎯 🔔 ☕ 🌱' },
] as const
const statuses = [
  ['todo', 'gray'],
  ['doing', 'blue'],
  ['done', 'green'],
  ['blocked', 'red'],
] as const

function localDay(offset = 0) {
  const day = new Date()
  day.setDate(day.getDate() + offset)
  return [
    day.getFullYear(),
    String(day.getMonth() + 1).padStart(2, '0'),
    String(day.getDate()).padStart(2, '0'),
  ].join('-')
}

type SessionRef = { current: CommandSession | null }

export function InlineTokenDialog({
  kind,
  view,
  state,
  session,
  onClose,
}: {
  kind: TokenKind
  view: EditorView
  state: EditorState
  session: SessionRef
  onClose: () => void
}) {
  const { t } = useTranslation('editor')
  const target = tokenTarget(state, kind)
  const token = target?.token
  const field = useId()
  const [open, setOpen] = useState(true)
  const [stale, setStale] = useState(false)
  const [color, setColor] = useState<TokenColor>(
    token?.kind === 'status' ? token.color : target?.text ? 'blue' : 'gray',
  )
  const [text, setText] = useState(() => target?.text || t('tokens.todo'))
  const [date, setDate] = useState(() =>
    token?.kind === 'date' ? token.date : target?.text || localDay(),
  )
  const valid = kind === 'date' ? isTokenDate(date) : validStatusLabel(text)
  function submit(input: TokenInput | null) {
    // Never reapply a stale position after navigation, a permission change,
    // or a peer edit. Cancelling and opening the dialog make no document edits.
    if (
      commandTarget(session.current, state) !== view ||
      view.isDestroyed ||
      !view.editable ||
      view.composing
    ) {
      setStale(true)
      return
    }
    const tr = input
      ? prepareInlineToken(state, input)
      : removeInlineToken(state, kind)
    if (!tr || (tr.docChanged && !dispatchInline(view, tr))) {
      toast.error(t('visual.restrictedFormat'))
      return
    }
    setOpen(false)
  }
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent
        data-testid="live-token-dialog"
        data-kind={kind}
        className="w-[calc(100%-1rem)] max-w-sm gap-3 rounded-2xl p-4"
        aria-describedby={undefined}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          onClose()
          if (!view.isDestroyed && session.current?.commandView() === view)
            view.focus()
        }}
      >
        <DialogTitle className="pe-8">{t('tokens.' + kind)}</DialogTitle>
        <form
          className="grid min-w-0 gap-3"
          onSubmit={(event) => {
            event.preventDefault()
            if (kind !== 'emoji' && valid)
              submit(kind === 'date' ? { kind, date } : { kind, text, color })
          }}
        >
          {kind === 'emoji' &&
            emojiGroups.map(({ key, icons }, group) => (
              <fieldset key={key} className="min-w-0">
                <legend className="text-muted-foreground mb-1 px-1 text-xs">
                  {t(`tokens.${key}`)}
                </legend>
                <div className="grid grid-cols-6 gap-0.5">
                  {icons.split(' ').map((choice, index) => (
                    <Button
                      key={choice}
                      type="button"
                      variant="ghost"
                      className="h-11 p-0 text-xl"
                      data-testid={'live-token-emoji-' + (group * 12 + index)}
                      onClick={() => submit({ kind, text: choice })}
                    >
                      {choice}
                    </Button>
                  ))}
                </div>
              </fieldset>
            ))}
          {kind === 'date' && (
            <div className="flex min-w-0 flex-wrap gap-2">
              <Input
                type="date"
                value={date}
                min="0001-01-01"
                max="9999-12-31"
                required
                data-testid="live-token-date"
                className="h-11 min-w-0"
                aria-label={t('tokens.date')}
                onChange={(e) => setDate(e.currentTarget.value)}
              />
              {(['today', 'tomorrow'] as const).map((key, i) => (
                <Button
                  type="button"
                  key={key}
                  variant="outline"
                  className="h-10 flex-1"
                  onClick={() => setDate(localDay(i))}
                >
                  {t('tokens.' + key)}
                </Button>
              ))}
            </div>
          )}
          {kind === 'status' && (
            <>
              <div className="flex flex-wrap gap-1">
                {statuses.map(([key, value]) => (
                  <button
                    key={key}
                    type="button"
                    data-testid={'live-token-preset-' + key}
                    className="hover:bg-hover focus-visible:ring-ring min-h-10 cursor-pointer rounded-lg px-0.5 text-sm focus-visible:ring-2"
                    onClick={() => {
                      setColor(value)
                      setText(t('tokens.' + key))
                    }}
                  >
                    <span data-inkrill-token="status" data-token-color={value}>
                      {t('tokens.' + key)}
                    </span>
                  </button>
                ))}
              </div>
              <label className="grid min-w-0 gap-1.5 text-sm font-medium">
                {t('tokens.label')}
                <Input
                  data-testid="live-token-label"
                  value={text}
                  className="h-11 min-w-0"
                  required
                  maxLength={maxStatusLength}
                  onChange={(e) => setText(e.currentTarget.value)}
                />
              </label>
              <div
                role="radiogroup"
                aria-label={t('tokens.color')}
                className="grid grid-cols-6 gap-1"
              >
                {tokenColors.map((value) => {
                  const name = t('visual.textColor.colors.' + value)
                  return (
                    <label
                      key={value}
                      className="hover:bg-hover relative grid h-11 place-items-center rounded-lg"
                      title={name}
                    >
                      <input
                        type="radio"
                        name={field}
                        value={value}
                        aria-label={name}
                        data-testid={'live-token-color-' + value}
                        className="peer absolute inset-0 h-full w-full cursor-pointer opacity-0"
                        checked={color === value}
                        onChange={() => setColor(value)}
                      />
                      <span
                        className="inkrill-token-swatch peer-focus-visible:outline-ring grid size-7 place-items-center rounded-full peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2"
                        data-token-color={value}
                        aria-hidden
                      >
                        {color === value && <Check size={17} strokeWidth={3} />}
                      </span>
                    </label>
                  )
                })}
              </div>
            </>
          )}
          {stale && (
            <p role="alert" className="text-destructive text-sm">
              {t('visual.targetChanged')}
            </p>
          )}
          <div className="flex flex-wrap items-center justify-end gap-1.5">
            {token && (
              <Button
                className="me-auto h-10 px-2"
                type="button"
                variant="ghost"
                disabled={stale}
                data-testid="live-token-remove"
                onClick={() => submit(null)}
              >
                {t('tokens.remove')}
              </Button>
            )}
            <Button
              type="button"
              variant="ghost"
              className="h-10 px-3"
              data-testid="live-token-cancel"
              onClick={() => setOpen(false)}
            >
              {t('tokens.cancel')}
            </Button>
            {kind !== 'emoji' && (
              <Button
                type="submit"
                disabled={stale || !valid}
                className="h-10"
                data-testid="live-token-apply"
              >
                {t(token ? 'tokens.save' : 'tokens.insert')}
              </Button>
            )}
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
