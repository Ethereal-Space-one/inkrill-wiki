// The panel is mounted only after a selection exists, often in the middle of
// a drag. Observe the editor for its entire lifetime without capturing the
// pointer or cancelling native selection, scrolling or long-press gestures.
export function trackSelectionPointer(dom: HTMLElement) {
  const owner = dom.ownerDocument
  const active = new Set<number>()
  let notify: (() => void) | undefined

  function press(event: PointerEvent) {
    if (event.button !== 0) return
    active.add(event.pointerId)
    notify?.()
  }
  function release(event: PointerEvent) {
    if (active.delete(event.pointerId) && !active.size) notify?.()
  }
  // The mouse can be released outside the browser without a pointerup here.
  function resume(event: PointerEvent) {
    if (event.pointerType === 'mouse' && !event.buttons) release(event)
  }
  function reset() {
    if (!active.size) return
    active.clear()
    notify?.()
  }

  dom.addEventListener('pointerdown', press, true)
  dom.addEventListener('pointermove', resume, true)
  owner.addEventListener('pointerup', release, true)
  owner.addEventListener('pointercancel', release, true)
  owner.defaultView?.addEventListener('blur', reset)
  return {
    get pressed() {
      return active.size > 0
    },
    onChange(listener?: () => void) {
      notify = listener
    },
    destroy() {
      notify = undefined
      active.clear()
      dom.removeEventListener('pointerdown', press, true)
      dom.removeEventListener('pointermove', resume, true)
      owner.removeEventListener('pointerup', release, true)
      owner.removeEventListener('pointercancel', release, true)
      owner.defaultView?.removeEventListener('blur', reset)
    },
  }
}
