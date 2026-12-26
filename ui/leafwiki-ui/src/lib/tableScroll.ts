// A document can contain hundreds of tables. Read every pending table before
// changing any styles, including the scroll offset used by the edge fades.
type Measurement = () => (() => void) | undefined
const pending = new Set<Measurement>()
let frame: number | undefined

function flush() {
  frame = undefined
  const writes = Array.from(pending, (measure) => measure())
  pending.clear()
  for (const write of writes) write?.()
}

// Native scrolling stays in control. Only the track, fades and row reference
// change as the table moves; no cell content or selection is rewritten.
export function observeTableScroll(wrapper: HTMLDivElement | null) {
  const table = wrapper?.querySelector('table')
  if (!wrapper || !table || typeof ResizeObserver === 'undefined') return
  const { style } = wrapper
  let overflow = 0
  let pinned = 0
  let first: HTMLTableCellElement | undefined
  const paintScroll = (offset: number) => {
    const x = Math.min(overflow, Math.max(0, offset))
    style.setProperty(
      '--table-position',
      overflow ? `${(100 * x) / overflow}%` : '0%',
    )
    style.setProperty('--table-left', !pinned && x > 1 ? '12px' : '0px')
    style.setProperty('--table-right', overflow - x > 1 ? '12px' : '0px')
  }
  const scroll = () => paintScroll(wrapper.scrollLeft)
  const measure: Measurement = () => {
    if (!wrapper.closest('article.page-viewer__content')) return
    const width = wrapper.clientWidth
    const scrollWidth = wrapper.scrollWidth
    overflow = Math.max(0, scrollWidth - width)
    const cell = table.rows[0]?.cells[0]
    if (cell !== first) {
      if (first) observer.unobserve(first)
      if (cell) observer.observe(cell)
      first = cell
    }
    // A very wide identifier or a merged cell would conceal the other
    // columns. Fall back to unrestricted horizontal scrolling in that case.
    // The CSS defaults already describe a table that fits. On a shrink
    // from overflow, still clear the previous pin and scrollbar once.
    if (!overflow && style.getPropertyValue('--table-track') !== 'block') return
    const offset = wrapper.scrollLeft
    const reference = cell?.offsetWidth ?? 0
    pinned =
      overflow &&
      reference <= width * 0.38 &&
      !table.querySelector('[rowspan],[colspan]')
        ? reference
        : 0
    return () => {
      style.setProperty('--table-pin', pinned ? 'sticky' : 'relative')
      style.setProperty('--table-layer', pinned ? '1' : 'auto')
      style.setProperty(
        '--table-seam',
        pinned ? '1px 0 var(--color-surface-border)' : 'none',
      )
      style.setProperty('--table-inset', `${pinned}px`)
      style.setProperty('--table-track', overflow ? 'block' : 'none')
      style.setProperty(
        '--table-thumb',
        overflow
          ? `${(100 * (width - pinned)) / (scrollWidth - pinned)}%`
          : '100%',
      )
      paintScroll(offset)
    }
  }
  // Showing the track changes the wrapper height. Measure outside the
  // ResizeObserver delivery cycle to avoid a nested notification.
  const observer = new ResizeObserver(() => {
    pending.add(measure)
    frame ??= requestAnimationFrame(flush)
  })
  observer.observe(wrapper)
  observer.observe(table)
  wrapper.addEventListener('scroll', scroll, { passive: true })
  return () => {
    pending.delete(measure)
    if (!pending.size && frame !== undefined) {
      cancelAnimationFrame(frame)
      frame = undefined
    }
    observer.disconnect()
    wrapper.removeEventListener('scroll', scroll)
  }
}
