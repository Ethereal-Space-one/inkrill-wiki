import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { normalizeTextColor } from '@/lib/markdownTextColor'
import { Baseline } from 'lucide-react'
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { openVisualSession } from './visualSession'

type Session = ReturnType<typeof openVisualSession>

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
  const hexInput = useRef<HTMLInputElement>(null)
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
        className="w-[calc(100%-2rem)] max-w-sm rounded-lg"
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          hexInput.current?.focus()
          hexInput.current?.select()
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          onClose?.()
          session.handle.focus()
        }}
      >
        <DialogTitle>{label}</DialogTitle>
        <DialogDescription>{t('visual.textColor.hint')}</DialogDescription>
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            if (color) apply(color)
          }}
        >
          <div className="grid gap-1.5">
            <label className="text-sm font-medium" htmlFor={hexId}>
              {t('visual.textColor.hex')}
            </label>
            <div className="flex items-center gap-2">
              <Input
                type="color"
                className="w-12 shrink-0 cursor-pointer px-1 py-1"
                aria-label={t('visual.textColor.pick')}
                value={color ?? current ?? '#242d3b'}
                onChange={(event) => setDraft(event.target.value)}
              />
              <Input
                ref={hexInput}
                id={hexId}
                className="font-mono"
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
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={() => apply(null)}>
              {t('visual.textColor.default')}
            </Button>
            <Button type="submit" disabled={!color}>
              {t('visual.textColor.apply')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
