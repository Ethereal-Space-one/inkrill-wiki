import type { Selection } from 'prosemirror-state'
import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import type { EditorView } from 'prosemirror-view'

type Props = {
  session: {
    view: EditorView
    handle: { focus: () => void }
    onSelectionEscape: (dismiss?: () => boolean) => void
  }
  selection: Selection
  children: ReactNode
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
  onOutsidePointerDown,
}: Props) {
  const { t } = useTranslation('editor')
  const ref = useRef<HTMLDivElement>(null)
  const { view } = session

  useLayoutEffect(() => {
    const panel = ref.current!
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
        // Hide formatting controls during a drag. A tap opens the link at
        // a caret after pointerup, while touch browsers still match :active.
        (!selection.empty && view.dom.matches(':active')) ||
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
      const bottom =
        Math.min(bounds.bottom, y + (viewport?.height ?? window.innerHeight)) -
        6
      if (end.bottom < top || start.top > bottom) {
        panel.hidden = true
        return
      }
      panel.hidden = false
      const { width, height } = panel.getBoundingClientRect()
      const above = start.top - height - 8
      const below = end.bottom + 8
      const row = above >= top ? above : below
      if (row + height > bottom || right - left < width) {
        panel.hidden = true
        return
      }
      const center = (start.left + end.left) / 2
      panel.style.left =
        Math.max(left, Math.min(center - width / 2, right - width)) + 'px'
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
    function keyboard(event: KeyboardEvent) {
      if (event.key === 'Escape' && !event.isComposing && dismiss()) {
        event.preventDefault()
        event.stopPropagation()
        return
      }
      if (event.altKey && event.key === 'F10' && !panel.hidden) {
        event.preventDefault()
        panel
          .querySelector<HTMLElement>('button:enabled, a[href]')
          ?.focus({ preventScroll: true })
      }
    }
    session.onSelectionEscape(dismiss)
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
    view.dom.addEventListener('keydown', keyboard)
    panel.addEventListener('keydown', keyboard)
    owner.addEventListener('pointerup', schedule)
    owner.addEventListener('focusin', schedule)
    owner.addEventListener('focusout', schedule)
    window.addEventListener('scroll', schedule, true)
    window.addEventListener('resize', schedule)
    window.visualViewport?.addEventListener('resize', schedule)
    window.visualViewport?.addEventListener('scroll', schedule)
    return () => {
      session.onSelectionEscape(undefined)
      cancelAnimationFrame(frame)
      resize?.disconnect()
      view.dom.removeEventListener('keydown', keyboard)
      panel.removeEventListener('keydown', keyboard)
      owner.removeEventListener('pointerup', schedule)
      owner.removeEventListener('pointerdown', outside)
      owner.removeEventListener('focusin', schedule)
      owner.removeEventListener('focusout', schedule)
      window.removeEventListener('scroll', schedule, true)
      window.removeEventListener('resize', schedule)
      window.visualViewport?.removeEventListener('resize', schedule)
      window.visualViewport?.removeEventListener('scroll', schedule)
    }
  }, [view, session, selection, onOutsidePointerDown])
  return createPortal(
    <div
      ref={ref}
      data-testid={testId}
      hidden
      role="group"
      data-allow-hotkeys="Escape"
      aria-label={t('visual.selectionFormats')}
      aria-keyshortcuts="Alt+F10"
      className="visual-editor__selection"
    >
      {children}
    </div>,
    view.dom.ownerDocument.body,
  )
}
