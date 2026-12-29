import type { EditorView } from 'prosemirror-view'
import { useLayoutEffect, useRef, useState } from 'react'
import type { VisualAction } from '../editor/visual/visualCommands'

export type Tool = VisualAction | 'color' | 'clear' | 'block'
export const groups: Tool[][] = [
  ['undo', 'redo'],
  ['block', 'heading1', 'heading2', 'heading3'],
  ['bold', 'italic', 'strikethrough', 'inlineCode', 'color', 'clear'],
  ['bulletList', 'orderedList', 'taskList', 'quote'],
  ['link', 'image', 'attachment', 'table'],
]

// Budget the actual remaining space after navigation, save and page actions.
// Selection changes never add or remove slots. Always reserve overflow.
const priority: Tool[] = [
  'bold',
  'italic',
  'link',
  'bulletList',
  'color',
  'image',
  'table',
  'attachment',
  'block',
  'orderedList',
  'taskList',
  'clear',
  'heading1',
  'heading2',
  'undo',
  'redo',
  'strikethrough',
  'inlineCode',
  'quote',
  'heading3',
]
function capacity(width: number, slot: number) {
  const active = new Set<Tool[]>()
  let available = width - slot
  for (const [index, tool] of priority.entries()) {
    const group = groups.find((g) => g.includes(tool))!
    if (active.size && !active.has(group)) available -= 13
    active.add(group)
    available -=
      tool === 'block'
        ? 78
        : tool === 'color'
          ? slot + (slot >= 38 ? slot : 19)
          : slot
    if (available < 0) return index
  }
  return priority.length
}

export function useInlineToolbar() {
  const bar = useRef<HTMLDivElement>(null)
  const [menu, setMenu] = useState<'block' | 'table' | 'more'>()
  const [count, setCount] = useState(priority.length)
  useLayoutEffect(() => {
    const node = bar.current
    if (!node || typeof ResizeObserver === 'undefined') return
    const more = node.querySelector<HTMLElement>(
      '[data-testid="live-commands"]',
    )!
    const measure = () => {
      if (!more.offsetWidth || !node.clientWidth) return
      const next = capacity(node.clientWidth, more.offsetWidth)
      const focused =
        document.activeElement?.closest<HTMLElement>('[data-tool]')
      if (
        focused &&
        node.contains(focused) &&
        priority.indexOf(focused.dataset.tool as Tool) >= next
      )
        more.focus({ preventScroll: true })
      // Radix doesn't emit onOpenChange when its trigger is unmounted.
      // Release the saved selection before the strip is rearranged.
      setMenu((open) =>
        open && open !== 'more' && priority.indexOf(open) >= next
          ? undefined
          : open,
      )
      setCount(next)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    observer.observe(more)
    return () => observer.disconnect()
  }, [])
  return { bar, menu, setMenu, visible: new Set(priority.slice(0, count)) }
}

export function toolbarKeys(
  event: React.KeyboardEvent<HTMLDivElement>,
  focus: () => void,
) {
  const { currentTarget: bar, target, key } = event
  // Menu items are rendered through a portal and manage their own keys.
  if (
    !bar.contains(target as Node) ||
    event.defaultPrevented ||
    event.nativeEvent.isComposing ||
    event.ctrlKey ||
    event.metaKey ||
    event.altKey ||
    event.shiftKey
  )
    return
  if (key === 'Escape') {
    if (
      (target as HTMLElement).hasAttribute('aria-haspopup') &&
      !bar.hasAttribute('data-keyboard')
    )
      return
    event.preventDefault()
    event.stopPropagation()
    delete bar.dataset.keyboard
    focus()
    return
  }
  const tools = Array.from(
    bar.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'),
  )
  const index = tools.findIndex((el) => el === target)
  if (index < 0) return
  const next =
    key === 'Home'
      ? 0
      : key === 'End'
        ? tools.length - 1
        : key === 'ArrowRight' || key === 'ArrowDown'
          ? (index + 1) % tools.length
          : key === 'ArrowLeft' || key === 'ArrowUp'
            ? (index + tools.length - 1) % tools.length
            : -1
  if (next < 0) return
  event.preventDefault()
  tools[next].focus({ preventScroll: true })
}

// Keep a menu attached to its trigger. Only adjust if its actual footprint
// would cover the active line (not merely because the caret is above mid-page).
export function menuPlacement(
  view: EditorView,
  trigger: HTMLElement,
  width: number,
) {
  const b = trigger.getBoundingClientRect()
  const vp = window.visualViewport
  const top = vp?.offsetTop ?? 0
  const bottom = top + (vp?.height ?? window.innerHeight)
  const docked = b.top > (top + bottom) / 2
  const side = docked ? ('top' as const) : ('bottom' as const)
  const available = docked ? b.top - top - 14 : bottom - b.bottom - 14
  const base = { side, sideOffset: 6 }
  const { anchor, head } = view.state.selection
  const a = view.coordsAtPos(head)
  const z = anchor === head ? a : view.coordsAtPos(anchor)
  const start = Math.min(a.top, z.top),
    end = Math.max(a.bottom, z.bottom)
  const left = Math.min(a.left, z.left),
    right = Math.max(a.right, z.right)
  const gap = docked ? b.top - end - 12 : start - b.bottom - 12
  if (end < top || start > bottom) return base
  const edge = (vp?.offsetLeft ?? 0) + 8
  const limit = edge + (vp?.width ?? window.innerWidth) - 16
  const x = Math.max(edge, b.right - width)
  if (left > x + width + 4 || right < x - 4) return base
  // Prefer a small horizontal adjustment or scrolling within the menu.
  if (left - width - 8 >= edge && x + width - left < b.width)
    return { ...base, alignOffset: b.right - left + 8 }
  if (right + 8 + width <= limit && right - x < b.width)
    return { ...base, alignOffset: b.right - right - 8 - width }
  if (gap >= 108)
    return {
      ...base,
      style: {
        maxHeight: `min(${Math.floor(gap)}px, var(--radix-dropdown-menu-content-available-height))`,
      },
    }
  const shift = docked ? b.top - start + 6 : end - b.bottom + 6
  if (shift > 0 && available - shift >= 96)
    return { ...base, sideOffset: Math.ceil(shift) }
  return base
}
