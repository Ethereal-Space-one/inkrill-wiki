import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogClose,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { normalizeTextColor } from '@/lib/markdownTextColor'
import { Baseline, Check, RotateCcw } from 'lucide-react'
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { openVisualSession } from './visualSession'

type Session = ReturnType<typeof openVisualSession>

const presets = [
  ['ink', '#25282d'],
  ['gray', '#5f6570'],
  ['red', '#c03737'],
  ['orange', '#ac4d08'],
  ['ochre', '#8b6402'],
  ['green', '#217647'],
  ['teal', '#09746d'],
  ['blue', '#245acc'],
  ['purple', '#7248bb'],
  ['rose', '#b23370'],
] as const

export function VisualTextColor({
  session,
  composing,
  onClose,
}: {
  session: Pick<
    Session,
    'getTextColor' | 'canSetTextColor' | 'setTextColor'
  > & {
    handle: Pick<Session['handle'], 'focus'>
  }
  composing: boolean
  onClose?: () => void
}) {
  const { t } = useTranslation('editor')
  const [draft, setDraft] = useState<string | null>(() =>
    onClose ? (session.getTextColor() ?? '') : null,
  )
  const palette = useRef<HTMLDivElement>(null)
  const paletteId = useId()
  const hexId = useId()
  const errorId = useId()
  const current = session.getTextColor()
  const color = normalizeTextColor(draft ?? '')
  const invalid = Boolean(draft?.trim()) && !color
  const label = t('visual.textColor.label')

  function apply(next: string | null) {
    session.setTextColor(next)
    setDraft(null)
  }

  return (
    <Dialog
      open={draft !== null}
      onOpenChange={(open) =>
        setDraft(open ? (session.getTextColor() ?? '') : null)
      }
    >
      {!onClose && (
        <DialogTrigger asChild>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="relative"
            title={label}
            aria-label={label}
            disabled={composing || !session.canSetTextColor()}
            onMouseDown={(event) => event.preventDefault()}
          >
            <Baseline aria-hidden="true" size={17} />
            {current && (
              <span
                aria-hidden="true"
                className="border-surface-border absolute inset-x-2 bottom-1 h-1 rounded-full border"
                style={{ backgroundColor: current }}
              />
            )}
          </Button>
        </DialogTrigger>
      )}
      <DialogContent
        className="w-[calc(100%-2rem)] max-w-sm gap-3 rounded-2xl p-4 sm:p-5"
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          // Keep the software keyboard closed until a precise value is wanted.
          const choice =
            palette.current?.querySelector<HTMLInputElement>('input:checked') ??
            palette.current?.querySelector<HTMLInputElement>('input')
          choice?.focus({ preventScroll: true })
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          onClose?.()
          session.handle.focus()
        }}
      >
        <DialogTitle className="pe-8">{label}</DialogTitle>
        <DialogDescription>{t('visual.textColor.hint')}</DialogDescription>
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            if (color) apply(color)
          }}
        >
          <div>
            <div className="flex flex-wrap items-center justify-between gap-x-2">
              <span id={paletteId} className="text-sm font-medium">
                {t('visual.textColor.presets')}
              </span>
              <Button
                type="button"
                variant="ghost"
                className="min-h-11 px-2"
                onClick={() => apply(null)}
              >
                <RotateCcw aria-hidden />
                {t('visual.textColor.default')}
              </Button>
            </div>
            <div
              ref={palette}
              role="radiogroup"
              aria-labelledby={paletteId}
              className="grid grid-cols-5 gap-1"
            >
              {presets.map(([key, value]) => {
                const name = t(`visual.textColor.colors.${key}`)
                return (
                  <label
                    key={key}
                    title={name}
                    className="hover:bg-hover relative grid min-h-11 cursor-pointer place-items-center rounded-lg"
                  >
                    <input
                      type="radio"
                      className="peer absolute inset-0 h-full w-full cursor-pointer opacity-0"
                      name={paletteId}
                      value={value}
                      checked={color === value}
                      aria-label={name}
                      onChange={() => setDraft(value)}
                    />
                    <span
                      aria-hidden
                      className="border-surface-border peer-focus-visible:outline-ring grid size-8 place-items-center rounded-full border text-white forced-color-adjust-none peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2"
                      style={{ backgroundColor: value }}
                    >
                      {color === value && <Check size={18} strokeWidth={3} />}
                    </span>
                  </label>
                )
              })}
            </div>
          </div>
          <div className="grid gap-1.5">
            <label className="text-sm font-medium" htmlFor={hexId}>
              {t('visual.textColor.hex')}
            </label>
            <div className="flex items-center gap-2">
              <Input
                type="color"
                className="h-11 w-12 shrink-0 cursor-pointer px-1 py-1"
                aria-label={t('visual.textColor.pick')}
                value={color ?? current ?? '#242d3b'}
                onChange={(event) => setDraft(event.target.value)}
              />
              <Input
                id={hexId}
                className="h-11 min-w-0 font-mono"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                placeholder="#RRGGBB"
                aria-invalid={invalid}
                aria-describedby={invalid ? errorId : undefined}
                value={draft ?? ''}
                onChange={(event) => setDraft(event.target.value)}
              />
            </div>
            {invalid && (
              <p id={errorId} className="text-destructive text-sm">
                {t('visual.textColor.invalid')}
              </p>
            )}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <DialogClose asChild>
              <Button type="button" variant="outline" className="min-h-11 px-2">
                {t('unsavedChangesDialog.cancelButton', { ns: 'common' })}
              </Button>
            </DialogClose>
            <Button type="submit" className="min-h-11 px-2" disabled={!color}>
              {t('visual.textColor.apply')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
