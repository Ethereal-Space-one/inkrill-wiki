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

  function reserve(space: number) {
    if (space === inset) return
    inset = space
    if (space) host.style.setProperty('--inline-keyboard-inset', space + 'px')
    else host.style.removeProperty('--inline-keyboard-inset')
  }

  const reveal = () => {
    frame = 0
    if (view.isDestroyed || host.hidden || !view.editable || !view.hasFocus()) {
      reserve(0)
      return
    }
    // A user inspecting a zoomed page must still be free to pan it.
    if (viewport && viewport.scale > 1.01) return
    const bounds = scroller.getBoundingClientRect()
    const y = viewport?.offsetTop ?? 0
    const top = Math.max(bounds.top, y)
    const bottom = Math.min(
      bounds.bottom,
      y + (viewport?.height ?? window.innerHeight),
    )
    if (bottom <= top) return

    // Reserve extra scroll travel only for an overlay keyboard. Changing
    // the host padding leaves the editable DOM, history and table width alone.
    reserve(Math.ceil(bounds.bottom - bottom))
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
  const events = ['focus', 'blur', 'input', 'compositionend', 'keyup']
  for (const event of events) dom.addEventListener(event, schedule)
  window.addEventListener('resize', schedule)
  viewport?.addEventListener('resize', schedule)
  viewport?.addEventListener('scroll', schedule)
  return () => {
    if (frame) cancelAnimationFrame(frame)
    observer?.disconnect()
    for (const event of events) dom.removeEventListener(event, schedule)
    window.removeEventListener('resize', schedule)
    viewport?.removeEventListener('resize', schedule)
    viewport?.removeEventListener('scroll', schedule)
    reserve(0)
  }
}
