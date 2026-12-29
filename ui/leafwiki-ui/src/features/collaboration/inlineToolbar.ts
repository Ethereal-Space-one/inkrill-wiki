import type { EditorView } from 'prosemirror-view'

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
