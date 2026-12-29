import { isInTable } from 'prosemirror-tables'
import type { EditorView } from 'prosemirror-view'

// Only the document column scrolls. Mobile keyboards can shrink the layout,
// cover part of it, or pan the visual viewport without resizing the window.
export function watchInlineViewport(view: EditorView, host: HTMLElement) {
  const scroller = host.closest<HTMLElement>('#scroll-container')
  if (
    !scroller ||
    !(
      navigator.maxTouchPoints ||
      window.matchMedia?.('(pointer: coarse)').matches
    )
  )
    return
  const dom = view.dom
  const viewport = window.visualViewport
  const article = host.closest('article')
  let frame = 0
  let inset = 0
  const root = document.documentElement
  let restingHeight = window.innerHeight
  let restingWidth = window.innerWidth
  let writing = false
  const toolsHeight = 48

  function writingMode(next: boolean) {
    if (next !== writing) {
      writing = next
      root.toggleAttribute('data-inline-keyboard', next)
      if (!next) {
        root.style.removeProperty('--writing-top')
        root.style.removeProperty('--writing-bottom')
      }
    }
    if (next) {
      const y = viewport?.offsetTop ?? 0
      root.style.setProperty('--writing-top', y + 'px')
      root.style.setProperty(
        '--writing-bottom',
        y + (viewport?.height ?? window.innerHeight) + 'px',
      )
    }
  }

  function reserve(space: number) {
    if (space === inset) return
    inset = space
    if (space) host.style.setProperty('--inline-keyboard-inset', space + 'px')
    else host.style.removeProperty('--inline-keyboard-inset')
  }

  const reveal = () => {
    frame = 0
    // Retain the dock while a command owns focus. Moving its trigger
    // during a touch would dismiss the menu before the click arrives.
    const inTools =
      writing &&
      document.activeElement?.closest(
        '.inline-command-menu, .inline-status, .visual-editor__selection, [data-testid="live-slash-query"]',
      )
    if (restingWidth !== window.innerWidth) {
      restingWidth = window.innerWidth
      restingHeight = window.innerHeight
    }
    if (
      view.isDestroyed ||
      host.hidden ||
      !view.editable ||
      (!view.hasFocus() && !inTools) ||
      (viewport && viewport.scale > 1.01)
    ) {
      if (!view.isDestroyed && !view.hasFocus() && !inTools)
        restingHeight = window.innerHeight
      writingMode(false)
      reserve(0)
      return
    }
    const height = viewport?.height ?? window.innerHeight
    // Allow for browser chrome collapsing, split screens and hardware
    // keyboards. Only compact the live editor on short or occluded screens.
    const compact =
      height <= 380 ||
      Math.max(restingHeight, window.innerHeight) - height >= 110
    writingMode(compact && host.classList.contains('inline-document'))
    const dock =
      writing && (!view.state.selection.empty || isInTable(view.state))
        ? toolsHeight
        : 0
    const bounds = scroller.getBoundingClientRect()
    const y = viewport?.offsetTop ?? 0
    const top = Math.max(bounds.top, y)
    const bottom = Math.min(bounds.bottom, y + height - dock)
    if (bottom <= top) return

    // Reserve extra scroll travel only for an overlay keyboard. Changing
    // the host padding leaves the editable DOM, history and table width alone.
    reserve(Math.ceil(bounds.bottom - bottom))
    if (!view.hasFocus()) return
    const selection = dom.ownerDocument.getSelection()
    if (
      !selection?.rangeCount ||
      !dom.contains(selection.anchorNode) ||
      !dom.contains(selection.focusNode)
    )
      return
    let rect: Pick<DOMRect, 'top' | 'bottom'> = selection
      .getRangeAt(0)
      .getBoundingClientRect()
    if (rect.bottom <= rect.top) {
      // Empty paragraphs may have no native range box.
      if (!selection.isCollapsed || view.composing) return
      rect = view.coordsAtPos(view.state.selection.head)
    }
    const spare = bottom - top - (rect.bottom - rect.top)
    if (spare <= 0) return
    const gap = Math.min(24, Math.floor(spare / 2))
    if (rect.bottom > bottom - gap)
      scroller.scrollTop += Math.ceil(rect.bottom - bottom + gap)
    else if (rect.top < top + gap)
      scroller.scrollTop -= Math.ceil(top + gap - rect.top)
  }

  function schedule() {
    if (!frame) frame = requestAnimationFrame(reveal)
  }
  // Do not follow normal scroll or selectionchange. Dragging a handle or
  // reading elsewhere while the keyboard stays open must not snap back.
  const observer =
    typeof ResizeObserver !== 'undefined' ? new ResizeObserver(schedule) : null
  observer?.observe(scroller)
  if (article) observer?.observe(article)
  const events = ['focus', 'blur', 'input', 'compositionend', 'keyup', 'click']
  for (const event of events) dom.addEventListener(event, schedule)
  const trackTools = () => {
    if (writing) schedule()
  }
  document.addEventListener('focusin', trackTools)
  document.addEventListener('focusout', trackTools)
  window.addEventListener('resize', schedule)
  viewport?.addEventListener('resize', schedule)
  viewport?.addEventListener('scroll', schedule)
  return () => {
    if (frame) cancelAnimationFrame(frame)
    observer?.disconnect()
    for (const event of events) dom.removeEventListener(event, schedule)
    writingMode(false)
    document.removeEventListener('focusin', trackTools)
    document.removeEventListener('focusout', trackTools)
    window.removeEventListener('resize', schedule)
    viewport?.removeEventListener('resize', schedule)
    viewport?.removeEventListener('scroll', schedule)
    reserve(0)
  }
}
