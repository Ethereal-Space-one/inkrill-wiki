import type { Selection } from 'prosemirror-state'
import { isInTable } from 'prosemirror-tables'
import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import type { EditorView } from 'prosemirror-view'
import { inlineSelectionPosition } from './inlineSelectionPosition'
import type { trackSelectionPointer } from './visualSelectionPointer'

type Props = {
  session: {
    view: EditorView
    handle: { focus: () => void }
    selectionPointer?: ReturnType<typeof trackSelectionPointer>
    onSelectionEscape?: (dismiss?: () => boolean) => void
  }
  selection: Selection
  children: ReactNode
  avoidContext?: boolean
  contextual?: boolean
  menuOpen?: boolean
  testId?: string
  onOutsidePointerDown?: () => void
}

// Keep the tools outside contenteditable and outside the clipping scroll area.
// The document's existing hotkeys and transaction history remain in charge.
export function VisualSelectionTools({
  session,
  selection,
  children,
  testId,
  avoidContext = false,
  contextual = false,
  menuOpen = false,
  onOutsidePointerDown,
}: Props) {
  const { t } = useTranslation('editor')
  const ref = useRef<HTMLDivElement>(null)
  const { view, selectionPointer } = session

  useLayoutEffect(() => {
    const panel = ref.current!
    // The portalled menu owns focus but still uses this toolbar as its anchor.
    if (menuOpen) return
    const owner = view.dom.ownerDocument
    const scroller =
      view.dom.closest('.visual-editor__scroll, #scroll-container') ??
      owner.documentElement
    let frame = 0
    let dismissed = false
    function position() {
      frame = 0
      if (
        dismissed ||
        view.isDestroyed ||
        !view.state.selection.eq(selection) ||
        view.composing ||
        // Touch browsers can keep :active long after a completed double tap.
        (!selection.empty && selectionPointer?.pressed) ||
        (!view.hasFocus() && !panel.contains(owner.activeElement))
      ) {
        panel.hidden = true
        return
      }
      const start = view.coordsAtPos(selection.from, 1)
      const end = view.coordsAtPos(selection.to, -1)
      const bounds = scroller.getBoundingClientRect()
      const viewport = window.visualViewport
      const x = viewport?.offsetLeft ?? 0
      const y = viewport?.offsetTop ?? 0
      const left = Math.max(bounds.left, x) + 6
      const top = Math.max(bounds.top, y) + 6
      const right =
        Math.min(bounds.right, x + (viewport?.width ?? window.innerWidth)) - 6
      const dock =
        (avoidContext || contextual) &&
        owner.documentElement.hasAttribute('data-inline-keyboard')
          ? 48
          : 0
      const bottom =
        Math.min(
          bounds.bottom,
          y + (viewport?.height ?? window.innerHeight) - dock,
        ) - 6
      if (end.bottom < top || start.top > bottom || right <= left) {
        panel.hidden = true
        return
      }
      // Let buttons wrap before measuring the height at narrow zoom levels.
      panel.style.maxWidth = right - left + 'px'
      panel.hidden = false
      // Touch editing already reserves one row for commands. Reuse that
      // same row instead of obscuring a second line of the document.
      panel.toggleAttribute('data-docked', !!dock)
      if (dock) {
        panel.style.left = x + 4 + 'px'
        panel.style.top =
          y + (viewport?.height ?? window.innerHeight) - dock + 4 + 'px'
        return
      }
      const { width, height } = panel.getBoundingClientRect()
      // Leave room for native selection handles on touch screens. A very
      // short keyboard viewport may only have space for the normal gap.
      const gap =
        window.matchMedia?.('(pointer: coarse)').matches &&
        Math.max(start.top - top, bottom - end.bottom) >= height + 20
          ? 20
          : 8
      const above = start.top - height - gap
      const below = end.bottom + gap
      const center = (start.left + end.left) / 2
      const column = Math.max(left, Math.min(center - width / 2, right - width))
      // Prefer immediately above the text in prose. Lists and grids also
      // need to keep adjacent tasks, cell contents and progress readable.
      const structured =
        contextual &&
        (isInTable(view.state) ||
          selection.$from.depth > 1 ||
          selection.$to.depth > 1)
      if (avoidContext || structured) {
        const anchor = inlineSelectionPosition(view, selection, {
          left,
          top,
          right,
          bottom,
          column,
          width,
          height,
          gap,
          start: start.top,
          end: end.bottom,
        })
        if (anchor) {
          panel.style.left = anchor.column + 'px'
          panel.style.top = anchor.row + 'px'
          return
        }
        if (!contextual) {
          panel.hidden = true
          return
        }
      }
      // A page-wide selection may have neither edge on screen. In that
      // case tuck the strip against the edge opposite the active end.
      const row =
        above >= top
          ? above
          : below + height <= bottom || !contextual
            ? below
            : selection.head === selection.from
              ? bottom - height
              : top
      if (row + height > bottom || right - left < width) {
        panel.hidden = true
        return
      }
      panel.style.left = column + 'px'
      panel.style.top = row + 'px'
    }
    function schedule() {
      if (!frame) frame = requestAnimationFrame(position)
    }
    function dismiss() {
      if (panel.hidden) return false
      dismissed = panel.hidden = true
      session.handle.focus()
      return true
    }
    function tabStop() {
      if (!avoidContext && !contextual) return
      const controls = Array.from(panel.querySelectorAll('button'))
      const active =
        controls.find((el) => el === owner.activeElement && !el.disabled) ??
        controls.find((el) => !el.disabled)
      for (const button of controls)
        button.tabIndex = button === active ? 0 : -1
    }
    function keyboard(event: KeyboardEvent) {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.keyCode === 229 ||
        panel.hidden
      )
        return
      if (event.key === 'Escape' && dismiss()) {
        event.preventDefault()
        event.stopPropagation()
        return
      }
      const enter = event.altKey && !event.shiftKey && event.key === 'F10'
      if (
        !enter &&
        (event.currentTarget !== panel ||
          event.altKey ||
          event.ctrlKey ||
          event.metaKey ||
          event.shiftKey ||
          !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key))
      )
        return
      const controls = Array.from(
        panel.querySelectorAll<HTMLElement>('button:enabled, a[href]'),
      )
      if (!controls.length) return
      let index = 0
      if (event.key === 'End') index = controls.length - 1
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        const rtl = getComputedStyle(panel).direction === 'rtl'
        const step = (event.key === 'ArrowRight') !== rtl ? 1 : -1
        const current = controls.findIndex((el) => el === owner.activeElement)
        index = (current + step + controls.length) % controls.length
      }
      event.preventDefault()
      event.stopPropagation()
      controls[index].focus({ preventScroll: true })
    }
    tabStop()
    panel.addEventListener('focusin', tabStop)
    session.onSelectionEscape?.(dismiss)
    function outside(event: PointerEvent) {
      if (event.target instanceof Node && !panel.contains(event.target))
        onOutsidePointerDown?.()
    }
    if (onOutsidePointerDown) owner.addEventListener('pointerdown', outside)
    schedule()
    const resize =
      typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver(schedule)
    resize?.observe(scroller)
    resize?.observe(view.dom)
    resize?.observe(panel)
    view.dom.addEventListener('keydown', keyboard)
    panel.addEventListener('keydown', keyboard)
    selectionPointer?.onChange(schedule)
    owner.addEventListener('focusin', schedule)
    owner.addEventListener('focusout', schedule)
    window.addEventListener('scroll', schedule, true)
    window.addEventListener('resize', schedule)
    window.visualViewport?.addEventListener('resize', schedule)
    window.visualViewport?.addEventListener('scroll', schedule)
    return () => {
      panel.removeEventListener('focusin', tabStop)
      session.onSelectionEscape?.(undefined)
      cancelAnimationFrame(frame)
      resize?.disconnect()
      view.dom.removeEventListener('keydown', keyboard)
      panel.removeEventListener('keydown', keyboard)
      selectionPointer?.onChange()
      owner.removeEventListener('pointerdown', outside)
      owner.removeEventListener('focusin', schedule)
      owner.removeEventListener('focusout', schedule)
      window.removeEventListener('scroll', schedule, true)
      window.removeEventListener('resize', schedule)
      window.visualViewport?.removeEventListener('resize', schedule)
      window.visualViewport?.removeEventListener('scroll', schedule)
    }
  }, [
    view,
    session,
    selection,
    selectionPointer,
    onOutsidePointerDown,
    avoidContext,
    contextual,
    menuOpen,
  ])
  return createPortal(
    <div
      ref={ref}
      data-testid={testId}
      hidden
      role={avoidContext || contextual ? 'toolbar' : 'group'}
      data-inline-selection={avoidContext || contextual || undefined}
      data-allow-hotkeys="Escape"
      aria-label={t('visual.selectionFormats')}
      aria-keyshortcuts="Alt+F10"
      className="visual-editor__selection w-max flex-wrap"
    >
      {children}
    </div>,
    view.dom.ownerDocument.body,
  )
}
