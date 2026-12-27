import { useHotKeysStore } from '@/stores/hotkeys'
import {
  DEFAULT_SIDEBAR_WIDTH,
  MAX_SIDEBAR_WIDTH,
  MIN_SIDEBAR_WIDTH,
  useSidebarStore,
} from '@/stores/sidebar'
import {
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { useTranslation } from 'react-i18next'

const MOBILE_SIDEBAR_WIDTH = 320
const MIN_CONTENT_WIDTH = 320
// Leave room for a 560px column, its gutters and a classic scrollbar.
const READING_SPACE = 600
const KEYBOARD_STEP = 10

function desktopLimit(viewport = window.innerWidth) {
  return Math.max(
    MIN_SIDEBAR_WIDTH,
    Math.min(viewport - MIN_CONTENT_WIDTH, MAX_SIDEBAR_WIDTH),
  )
}

function subscribeToResize(onResize: () => void) {
  window.addEventListener('resize', onResize)
  return () => window.removeEventListener('resize', onResize)
}

type Props = {
  children: ReactNode
  isMobile: boolean
  visible: boolean
  toggleRef: RefObject<HTMLButtonElement | null>
}

export function SidebarFrame({
  children,
  isMobile,
  visible,
  toggleRef,
}: Props) {
  const { t } = useTranslation('viewer')
  const frame = useRef<HTMLDivElement>(null)
  const preferred = useSidebarStore((s) => s.sidebarWidth)
  const customized = useSidebarStore((s) => s.sidebarWidthCustomized)
  const setSidebarWidth = useSidebarStore((s) => s.setSidebarWidth)
  const viewport = useSyncExternalStore(
    subscribeToResize,
    () => window.innerWidth,
    () => MAX_SIDEBAR_WIDTH + MIN_CONTENT_WIDTH,
  )
  const limit = desktopLimit(viewport)
  const [drag, setDrag] = useState<{ x: number; width: number } | null>(null)
  const [preview, setPreview] = useState<number | null>(null)
  const resizable = visible && !isMobile
  const adaptive = !customized && preferred === DEFAULT_SIDEBAR_WIDTH
  const pane = adaptive
    ? Math.min(preferred, viewport - READING_SPACE)
    : preferred
  // A narrower viewport temporarily caps the pane without replacing the saved preference.
  const width = isMobile
    ? MOBILE_SIDEBAR_WIDTH
    : Math.min(limit, Math.max(MIN_SIDEBAR_WIDTH, preview ?? pane))

  // The panel stays mounted for the slide animation and retained search state.
  const wasVisible = useRef(visible)
  useLayoutEffect(() => {
    if (!visible && frame.current?.contains(document.activeElement)) {
      toggleRef.current?.focus({ preventScroll: true })
    }
    if (isMobile && visible && !wasVisible.current) {
      frame.current?.focus({ preventScroll: true })
    }
    wasVisible.current = visible
  }, [visible, isMobile, toggleRef])

  // Stack above the page's Escape command and below any menus, search help
  // or dialogs opened from the drawer.
  useLayoutEffect(() => {
    if (!isMobile || !visible) return
    const { registerHotkey, unregisterHotkey } = useHotKeysStore.getState()
    const escape = {
      keyCombo: 'Escape',
      enabled: true,
      mode: ['view', 'edit', 'history', 'settings'],
      shouldHandle: () =>
        !document.activeElement?.closest(
          '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]',
        ),
      action: () => {
        useSidebarStore.getState().setSidebarVisible(false)
        toggleRef.current?.focus({ preventScroll: true })
      },
    }
    registerHotkey(escape)
    return () => unregisterHotkey(escape)
  }, [isMobile, visible, toggleRef])

  // The separator itself unmounts at the mobile breakpoint, before the panel closes.
  const gripRef = useCallback(
    (grip: HTMLDivElement | null) => {
      if (!grip) return
      return () => {
        if (document.activeElement === grip)
          toggleRef.current?.focus({ preventScroll: true })
      }
    },
    [toggleRef],
  )

  useLayoutEffect(() => {
    if (!drag) return

    const cancel = () => {
      setPreview(null)
      setDrag(null)
    }
    if (!resizable) {
      cancel()
      return
    }

    let lastWidth = drag.width
    const move = (event: MouseEvent) => {
      lastWidth = Math.min(
        desktopLimit(),
        Math.max(MIN_SIDEBAR_WIDTH, drag.width + event.clientX - drag.x),
      )
      setPreview(lastWidth)
    }
    const finish = () => {
      if (lastWidth !== drag.width)
        setSidebarWidth(Math.min(lastWidth, desktopLimit()))
      cancel()
    }
    document.addEventListener('mousemove', move)
    document.addEventListener('mouseup', finish)
    window.addEventListener('blur', cancel)
    return () => {
      document.removeEventListener('mousemove', move)
      document.removeEventListener('mouseup', finish)
      window.removeEventListener('blur', cancel)
    }
  }, [drag, resizable, setSidebarWidth])

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (
      drag ||
      event.defaultPrevented ||
      event.nativeEvent.isComposing ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey
    )
      return
    let next: number
    switch (event.key) {
      case 'ArrowLeft':
        next = Math.max(MIN_SIDEBAR_WIDTH, width - KEYBOARD_STEP)
        break
      case 'ArrowRight':
        next = Math.min(limit, width + KEYBOARD_STEP)
        break
      case 'Home':
        next = MIN_SIDEBAR_WIDTH
        break
      case 'End':
        next = limit
        break
      default:
        return
    }
    event.preventDefault()
    event.stopPropagation()
    if (next !== width) setSidebarWidth(next)
  }

  return (
    <div
      ref={frame}
      id="sidebar-container"
      role="complementary"
      aria-label={t('layout.library')}
      tabIndex={isMobile ? -1 : undefined}
      inert={!visible}
      className={
        'app-layout__sidebar-container ' +
        (drag ? '' : 'transition-[width] duration-200')
      }
      style={{
        width: visible ? width : 0,
        maxWidth: isMobile ? '100vw' : undefined,
        pointerEvents: visible ? 'auto' : 'none',
        // Keep the border off screen while the mobile sidebar is closed.
        marginLeft: isMobile && !visible ? '-4px' : '',
      }}
    >
      {resizable && (
        <div
          ref={gripRef}
          className="app-layout__sidebar-resizer"
          onMouseDown={(event) => {
            if (event.button !== 0) return
            event.preventDefault()
            event.stopPropagation()
            setDrag({ x: event.clientX, width })
          }}
          onKeyDown={onKeyDown}
          tabIndex={0}
          role="separator"
          aria-orientation="vertical"
          aria-controls="sidebar-panel"
          aria-label={t('layout.resizeSidebar')}
          aria-keyshortcuts="ArrowLeft ArrowRight Home End"
          aria-valuemin={MIN_SIDEBAR_WIDTH}
          aria-valuemax={limit}
          aria-valuenow={width}
          aria-valuetext={`${width} px`}
          data-resizing={!!drag}
          data-testid="sidebar-resize-handle"
        />
      )}
      {/* Keep the inner panel at its final width to avoid wrapping labels during the slide. */}
      <div
        id="sidebar-panel"
        className="app-layout__sidebar-panel transition-transform duration-200"
        style={{
          width,
          maxWidth: isMobile ? '100vw' : undefined,
          transform: visible ? 'translateX(0)' : 'translateX(-100%)',
        }}
      >
        {children}
      </div>
    </div>
  )
}
