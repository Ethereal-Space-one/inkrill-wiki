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
import {
  Fragment,
  useCallback,
  useRef,
  useEffect,
  useLayoutEffect,
  useState,
} from 'react'
import { Check, MoreHorizontal } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useToolbarStore } from './toolbarStore'

const primaryActions = new Set(['edit-page', 'page-permalink', 'live-find'])
const organizationActions = new Set([
  'rename-page',
  'copy-page',
  'move-page',
  'sort-children',
  'pin-page',
])

function pageGroup(id: string) {
  if (organizationActions.has(id)) return 'organize'
  if (id === 'live-download' || id === 'print-page') return 'export'
  if (id === 'delete-page') return 'delete'
  return 'read'
}

function navigateToolbar(event: React.KeyboardEvent<HTMLDivElement>) {
  // The Radix menu is portalled. Its keystrokes still bubble through React.
  if (
    event.defaultPrevented ||
    event.nativeEvent.isComposing ||
    event.nativeEvent.keyCode === 229 ||
    event.ctrlKey ||
    event.altKey ||
    event.metaKey ||
    event.shiftKey ||
    !event.currentTarget.contains(event.target as Node)
  )
    return
  const keys = ['ArrowLeft', 'ArrowRight', 'Home', 'End']
  if (!keys.includes(event.key)) return
  const items = Array.from(
    event.currentTarget.querySelectorAll<HTMLButtonElement>('button:enabled'),
  )
  const index = items.findIndex((item) => item === event.target)
  if (index < 0) return
  event.preventDefault()
  const delta = event.key === 'ArrowLeft' ? -1 : 1
  const next =
    event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? items.length - 1
        : (index + delta + items.length) % items.length
  items[next].focus({ preventScroll: true })
}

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
  const { t } = useTranslation('viewer')
  const buttons = useToolbarStore((state) => state.buttons)
  const pageMenu = buttons.some((b) => b.id === 'page-permalink')
  const canManage = buttons.some((b) => b.id === 'delete-page')
  const label = t(pageMenu ? 'toolbar.pageActions' : 'toolbar.moreActions')
  const visibleButtons: typeof buttons = []
  const overflowButtons: typeof buttons = []
  for (const [index, button] of buttons.entries()) {
    const primary = pageMenu ? primaryActions.has(button.id) : index < 2
    if (primary && (!compact || button.id === 'edit-page'))
      visibleButtons.push(button)
    else overflowButtons.push(button)
  }

  const [menuOpen, setMenuOpen] = useState(false)
  const [current, setCurrent] = useState<string>()
  const trigger = useRef<HTMLButtonElement>(null)
  const tabStop =
    current === 'more' ||
    visibleButtons.some((b) => b.id === current && !b.disabled)
      ? current
      : (visibleButtons.find((b) => !b.disabled)?.id ?? 'more')
  // Move focus just before removing the focused action. Never pull it
  // back from the document, an open dialog or a sidebar being resized.
  const actionRef = useCallback((node: HTMLButtonElement | null) => {
    if (!node) return
    return () => {
      if (document.activeElement === node) {
        trigger.current?.focus({ preventScroll: true })
        // Focus events are suspended while React detaches the old button.
        setCurrent('more')
      }
    }
  }, [])
  useLayoutEffect(() => {
    // An open menu can lose its focused item when the toolbar expands.
    setMenuOpen(false)
  }, [compact, pageMenu, canManage])

  return (
    <div
      className="flex items-center gap-1"
      role={pageMenu ? 'toolbar' : undefined}
      aria-label={pageMenu ? label : undefined}
      onKeyDown={pageMenu ? navigateToolbar : undefined}
    >
      {visibleButtons.map((button) => (
        <ToolbarButton
          key={button.id}
          ref={pageMenu ? actionRef : undefined}
          tabIndex={pageMenu ? (tabStop === button.id ? 0 : -1) : undefined}
          onFocus={pageMenu ? () => setCurrent(button.id) : undefined}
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
        <DropdownMenu modal={false} open={menuOpen} onOpenChange={setMenuOpen}>
          <DropdownMenuTrigger asChild>
            <Button
              ref={trigger}
              tabIndex={pageMenu ? (tabStop === 'more' ? 0 : -1) : undefined}
              onFocus={pageMenu ? () => setCurrent('more') : undefined}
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
            aria-label={label}
            collisionPadding={8}
            onKeyDown={(event) => {
              if (
                pageMenu &&
                event.key === 'Tab' &&
                !event.nativeEvent.isComposing
              ) {
                event.preventDefault()
                setMenuOpen(false)
              }
            }}
            onCloseAutoFocus={(event) => {
              // In focus view, Find moves into this menu. Let its input keep
              // focus instead of Radix returning to the overflow button.
              if (!focusFind.current) {
                preserveDocumentFocus(event)
                return
              }
              focusFind.current = false
              const input = document.querySelector<HTMLInputElement>(
                '.app-layout__find-root input',
              )
              if (input) {
                event.preventDefault()
                input.focus({ preventScroll: true })
              }
            }}
            align="end"
            data-keyboard={keyboard || undefined}
            className="page-action-menu page-operation-list max-h-[var(--radix-dropdown-menu-content-available-height)] w-64 max-w-[calc(100vw-1rem)] overflow-y-auto overscroll-contain print:hidden"
          >
            {overflowButtons.map((button, index) => (
              <Fragment key={button.id}>
                {index > 0 &&
                  (button.destructive ||
                    (pageMenu &&
                      pageGroup(button.id) !==
                        pageGroup(overflowButtons[index - 1].id))) && (
                    <DropdownMenuSeparator />
                  )}
                <DropdownMenuItem
                  onSelect={() => {
                    focusFind.current = button.id === 'live-find'
                    button.action()
                  }}
                  disabled={button.disabled}
                  className={cn(
                    'cursor-pointer',
                    button.destructive &&
                      'text-destructive focus:text-destructive',
                  )}
                  data-testid={`${button.id}-menu-item`}
                >
                  {button.icon}
                  <span className="min-w-0 wrap-anywhere">{button.label}</span>
                  {button.active && <Check size={14} className="ml-auto" />}
                  {button.hotkey && (
                    <DropdownMenuShortcut className="page-menu-keys shrink-0">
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
