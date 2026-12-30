import type { EditorState } from 'prosemirror-state'
import type { EditorView } from 'prosemirror-view'

type TargetStatus = 'ready' | 'unplaced' | 'offscreen' | 'stale'
type Target = {
  tap?: { x: number; y: number }
  placed: boolean
  current: () => EditorView | undefined
  listeners: Set<() => void>
}

const targets = new WeakMap<EditorView, Target>()

// ProseMirror always supplies an initial selection, often in the page title.
// Only a deliberate focus or local selection gives it meaning for the toolbar.
// Keep the target through toolbar focus, but never transfer it to another view.
export function trackInlineTarget(
  view: EditorView,
  current: Target['current'],
) {
  const target: Target = { placed: false, current, listeners: new Set() }
  targets.set(view, target)
  // The document can accept a tap before React mounts the line menu on
  // the next frame, or while a previous range hides its controls.
  const paper = view.dom.closest<HTMLElement>('.inline-document') ?? view.dom
  function pointer(e: PointerEvent) {
    if (e.pointerType === 'touch') {
      if (
        e.type === 'pointerup' &&
        e.target instanceof Node &&
        view.dom.contains(e.target)
      )
        target.tap = { x: e.clientX, y: e.clientY }
    } else if (!e.buttons && target.tap) {
      // WebKit may replay a compatibility mouse move at the original tap
      // when the soft keyboard scrolls a different node under that point.
      // Retain the caret anchor until the pointer really moves or clicks.
      if (
        e.type === 'pointermove' &&
        e.pointerType === 'mouse' &&
        Math.abs(target.tap.x - e.clientX) < 1 &&
        Math.abs(target.tap.y - e.clientY) < 1
      )
        return
      target.tap = undefined
    }
  }
  paper.addEventListener('pointerup', pointer, true)
  paper.addEventListener('pointermove', pointer, true)
  return {
    update(placed = target.placed) {
      target.placed = placed
      target.listeners.forEach((fn) => fn())
    },
    destroy() {
      paper.removeEventListener('pointerup', pointer, true)
      paper.removeEventListener('pointermove', pointer, true)
      targets.delete(view)
      target.listeners.forEach((fn) => fn())
      target.listeners.clear()
    },
  }
}

export function inlineTargetTouched(view: EditorView) {
  return !!targets.get(view)?.tap
}

export function subscribeInlineTarget(view: EditorView, callback: () => void) {
  const target = targets.get(view)
  if (!target) return () => {}
  target.listeners.add(callback)
  const scroller = view.dom.closest('#scroll-container')
  const viewport = window.visualViewport
  let frame = 0
  const schedule = () => {
    if (frame) return
    frame = requestAnimationFrame(() => {
      frame = 0
      if (!view.isDestroyed) callback()
    })
  }
  const resize =
    typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule)
  resize?.observe(view.dom)
  if (scroller) resize?.observe(scroller)
  view.dom.addEventListener('scroll', schedule, true)
  scroller?.addEventListener('scroll', schedule)
  window.addEventListener('scroll', schedule)
  window.addEventListener('resize', schedule)
  viewport?.addEventListener('scroll', schedule)
  viewport?.addEventListener('resize', schedule)
  return () => {
    target.listeners.delete(callback)
    cancelAnimationFrame(frame)
    resize?.disconnect()
    view.dom.removeEventListener('scroll', schedule, true)
    scroller?.removeEventListener('scroll', schedule)
    window.removeEventListener('scroll', schedule)
    window.removeEventListener('resize', schedule)
    viewport?.removeEventListener('scroll', schedule)
    viewport?.removeEventListener('resize', schedule)
  }
}

// Reading the toolbar state on each keystroke must not force a layout.
// Measure the caret only when a command actually needs to act on it.
export function inlineTargetPlaced(view: EditorView) {
  const target = targets.get(view)
  return !!target?.placed && target.current() === view && view.dom.isConnected
}

// Measure the active end only. Long selections can span many screens and a
// full DOM Range over a large table or chapter is expensive on every scroll.
function location(view: EditorView) {
  const { head, anchor } = view.state.selection
  const caret = view.coordsAtPos(head, head > anchor ? -1 : 1)
  const scroller = view.dom.closest<HTMLElement>('#scroll-container')
  const bounds = scroller?.getBoundingClientRect()
  const viewport = window.visualViewport
  const x = viewport?.offsetLeft ?? 0
  const y = viewport?.offsetTop ?? 0
  const top = Math.max(y, bounds?.top ?? y)
  const bottom = Math.min(
    y + (viewport?.height ?? window.innerHeight),
    bounds?.bottom ?? Infinity,
  )
  const table = view
    .domAtPos(head)
    .node.parentElement?.closest<HTMLElement>('.tableWrapper')
  const box = table?.getBoundingClientRect()
  const left = Math.max(x, bounds?.left ?? x, box?.left ?? x)
  const right = Math.min(
    x + (viewport?.width ?? window.innerWidth),
    bounds?.right ?? Infinity,
    box?.right ?? Infinity,
  )
  const row = (caret.top + caret.bottom) / 2
  const column = (caret.left + caret.right) / 2
  const vertical = row < top || row > bottom
  const horizontal = column < left || column > right
  return {
    visible: !vertical && !horizontal,
    reveal() {
      if (vertical) {
        const delta = row - (top + bottom) / 2
        if (scroller) scroller.scrollTop += delta
        else window.scrollBy(0, delta)
      }
      if (horizontal && table) table.scrollLeft += column - (left + right) / 2
    },
  }
}

export function inlineTargetStatus(
  view?: EditorView,
  saved?: EditorState,
): TargetStatus {
  if (!view) return saved ? 'stale' : 'unplaced'
  const target = targets.get(view)
  if (
    !target ||
    target.current() !== view ||
    !view.dom.isConnected ||
    (saved && view.state !== saved)
  )
    return 'stale'
  if (!target.placed) return 'unplaced'
  return location(view).visible ? 'ready' : 'offscreen'
}

// Restoring a target is a navigation action, never a formatting command.
// Focus restores the native selection without dispatching or writing history.
export function revealInlineTarget(view: EditorView, saved = view.state) {
  const status = inlineTargetStatus(view, saved)
  if (status === 'stale' || status === 'unplaced') return false
  view.focus()
  if (view.isDestroyed || view.state !== saved) return false
  location(view).reveal()
  return true
}
