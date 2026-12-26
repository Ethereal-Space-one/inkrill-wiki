import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuShortcut,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { preserveDocumentFocus } from './returnToPageActions'
import { ToolbarButton } from '@/features/toolbar/ToolbarButton'
import { cn } from '@/lib/utils'
import { Fragment, useRef, useEffect, useState } from 'react'
import { Check, MoreHorizontal } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useToolbarStore } from './toolbarStore'

const VISIBLE_BUTTONS = 2

export function Toolbar({ compact = false }: { compact?: boolean }) {
  const focusFind = useRef(false)
  // Touch devices can have a physical keyboard. Navigation keys and
  // shortcuts are stronger evidence than the width of the viewport.
  const [keyboard, setKeyboard] = useState(false)
  useEffect(() => {
    if (keyboard) return
    function detect(e: KeyboardEvent) {
      if (
        !e.isComposing &&
        (['Tab', 'Home', 'End', 'PageUp', 'PageDown'].includes(e.key) ||
          e.key.startsWith('Arrow') ||
          e.ctrlKey ||
          e.metaKey)
      )
        setKeyboard(true)
    }
    window.addEventListener('keydown', detect, true)
    return () => window.removeEventListener('keydown', detect, true)
  }, [keyboard])
  const visibleCount = compact ? 0 : VISIBLE_BUTTONS
  const { t } = useTranslation('viewer')
  const buttons = useToolbarStore((state) => state.buttons)
  const visibleButtons = buttons.slice(0, visibleCount)
  const overflowButtons = buttons.slice(visibleCount)
  const pageMenu = buttons.some((b) => b.id === 'page-permalink')
  const label = t(pageMenu ? 'toolbar.pageActions' : 'toolbar.moreActions')
  const organize = buttons.some((b) => b.id === 'rename-page')
    ? 'rename-page'
    : 'copy-page'

  return (
    <div className="flex items-center gap-1">
      {visibleButtons.map((button) => (
        <ToolbarButton
          key={button.id}
          permalink={button.id === 'page-permalink'}
          testId={`${button.id}-button`}
          hotkey={button.hotkey}
          label={button.label}
          onClick={button.action}
          icon={button.icon}
          disabled={button.disabled}
          active={button.active}
          variant={button.variant}
          className={button.className}
        />
      ))}

      {overflowButtons.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="outline"
              size="icon"
              className="h-8 w-8 shadow-xs"
              aria-label={label}
              data-page-actions=""
              title={label}
              data-testid="toolbar-overflow-button"
            >
              <MoreHorizontal size={18} />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            collisionPadding={8}
            onCloseAutoFocus={(event) => {
              // In focus view, Find moves into this menu. Let its input keep
              // focus instead of Radix returning to the overflow button.
              if (!focusFind.current) {
                preserveDocumentFocus(event)
                return
              }
              focusFind.current = false
              const input =
                document.querySelector<HTMLInputElement>('.inline-find input')
              if (input) {
                event.preventDefault()
                input.focus({ preventScroll: true })
              }
            }}
            align="end"
            data-keyboard={keyboard || undefined}
            className="page-action-menu page-operation-list max-h-[var(--radix-dropdown-menu-content-available-height)] w-60 max-w-[95vw] overflow-y-auto overscroll-contain print:hidden"
          >
            {overflowButtons.map((button, index) => (
              <Fragment key={button.id}>
                {index > 0 &&
                  (button.destructive ||
                    button.id === organize ||
                    button.id === 'live-find' ||
                    button.id === 'live-download') && <DropdownMenuSeparator />}
                <DropdownMenuItem
                  onSelect={() => {
                    focusFind.current = button.id === 'live-find'
                    button.action()
                  }}
                  disabled={button.disabled}
                  className={cn(
                    'cursor-pointer',
                    button.destructive && 'text-red-600',
                  )}
                  data-testid={`${button.id}-menu-item`}
                >
                  {button.icon}
                  <span>{button.label}</span>
                  {button.active && <Check size={14} className="ml-auto" />}
                  {button.hotkey && (
                    <DropdownMenuShortcut className="page-menu-keys">
                      {button.hotkey}
                    </DropdownMenuShortcut>
                  )}
                </DropdownMenuItem>
              </Fragment>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  )
}
