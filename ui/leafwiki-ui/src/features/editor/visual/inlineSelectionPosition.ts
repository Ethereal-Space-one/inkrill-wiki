import type { Selection } from 'prosemirror-state'
import type { EditorView } from 'prosemirror-view'

type Placement = {
  left: number
  top: number
  right: number
  bottom: number
  column: number
  width: number
  height: number
  gap: number
  start: number
  end: number
}

// Measure only the candidate row and its immediate neighbours. Never make
// a DOM range across the whole selection, a long paragraph, list or table.
function textGap(row: Element, top: number, height: number) {
  const range = row.ownerDocument.createRange()
  let edge = 0
  let limit = Infinity
  for (const el of [row.previousElementSibling, row, row.nextElementSibling]) {
    if (!el) continue
    const box = el.getBoundingClientRect()
    if (box.bottom <= top || box.top >= top + height) continue
    if (box.height > height * 3) return
    const line = el.matches('li')
      ? el.querySelector(':scope > div > p:only-child')
      : el
    if (!line?.matches('p,h1,h2,h3,h4,h5,h6')) return
    if (el.hasAttribute('data-task-progress')) {
      // The progress indicator floats outside the DOM text range.
      const progress = parseFloat(getComputedStyle(el, '::before').width)
      if (!Number.isFinite(progress)) return
      limit = Math.min(limit, box.right - progress - 8)
    }
    range.selectNodeContents(line)
    edge = Math.max(edge, range.getBoundingClientRect().right)
  }
  return { edge, limit }
}

export function inlineSelectionPosition(
  view: EditorView,
  selection: Selection,
  box: Placement,
) {
  const { left, right, top, bottom, width, height, gap, start, end, column } =
    box
  if (right - left < width || bottom - top < height) return

  const obstacles = [
    ...view.dom.getElementsByClassName('live-peer-caret'),
    ...(view.dom.parentElement?.querySelectorAll(
      '.live-peer-label[data-visible]',
    ) ?? []),
  ].map((el) => el.getBoundingClientRect())

  function place(row: number, minLeft = left) {
    if (row < top || row + height > bottom) return
    const peers = obstacles.filter(
      (rect) =>
        rect.height && rect.bottom > row - 4 && rect.top < row + height + 4,
    )
    const options = [
      Math.max(column, minLeft),
      ...peers.flatMap((rect) => [rect.right + 6, rect.left - width - 6]),
    ]
    for (const x of options) {
      if (x < minLeft || x < left || x + width > right) continue
      if (
        peers.every((rect) => x >= rect.right + 6 || x + width <= rect.left - 6)
      )
        return { column: x, row }
    }
  }

  const { $from, $to } = selection
  const selected =
    $from.depth && $from.sameParent($to) ? view.nodeDOM($from.before()) : null
  if (selected instanceof HTMLElement) {
    const block = selected.closest('li,table') ?? selected
    const bounds = block.getBoundingClientRect()
    const editor = view.dom.getBoundingClientRect()
    function blankAt(el: Element, row: number, padding: number) {
      if (row < Math.max(top, editor.top) || row + height > bottom) return
      const gap = textGap(el, row, height)
      if (!gap || (!gap.edge && row < end && row + height > start)) return
      const candidate = place(row, gap.edge ? gap.edge + padding : left)
      return candidate && candidate.column + width <= gap.limit
        ? candidate
        : undefined
    }
    if (
      bounds.height &&
      bounds.height <= 3 * height &&
      block.parentElement === view.dom
    ) {
      // Start above the entire paragraph, even for a selection on line two.
      // Shift alongside short headings; do not cover the preceding words.
      const above = blankAt(
        block,
        Math.min(start, bounds.top) - gap - height,
        12,
      )
      if (above) return above
      const below = blankAt(block, Math.max(end, bounds.bottom) + gap, 12)
      if (below) return below
    }
    if (bounds.height && !selected.closest('table')) {
      const beside = blankAt(block, (start + end - height) / 2, 20)
      if (beside) return beside
      // On a phone two full lines may surround a selection. Look for a
      // spare strip beside a nearby heading before docking at a far edge.
      let prev = block.previousElementSibling
      let next = block.nextElementSibling
      for (let i = 0; i < 2 && (prev || next); i++) {
        for (const neighbour of [prev, next]) {
          if (!neighbour) continue
          const rect = neighbour.getBoundingClientRect()
          // Narrow headings often have asymmetric margins. Keep the panel
          // inside that gap instead of covering a few pixels of the next row.
          const before =
            neighbour.previousElementSibling?.getBoundingClientRect()
          const after = neighbour.nextElementSibling?.getBoundingClientRect()
          const min = before ? before.bottom + 3 : top
          const max = (after ? after.top - 3 : bottom) - height
          if (max < min) continue
          const row = Math.min(
            max,
            Math.max(min, (rect.top + rect.bottom - height) / 2),
          )
          if (row + height + gap > start && row < end + gap) continue
          const empty = blankAt(neighbour, row, 10)
          if (empty) return empty
        }
        prev = prev?.previousElementSibling ?? null
        next = next?.nextElementSibling ?? null
      }
    }
  }

  // The remaining space must still leave the selected text and touch
  // handles clear. The header's Aa command remains available if neither fits.
  const above = () => (top + height + gap <= start ? place(top) : undefined)
  const below = () =>
    bottom - height - gap >= end ? place(bottom - height) : undefined
  return start - top > bottom - end
    ? (above() ?? below())
    : (below() ?? above())
}
