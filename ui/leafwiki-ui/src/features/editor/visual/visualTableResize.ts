import {
  DEFAULT_MARKDOWN_TABLE_WIDTH,
  MAX_MARKDOWN_TABLE_WIDTH,
  MIN_MARKDOWN_TABLE_WIDTH,
} from '@/lib/markdownTableWidths'
import { observeTableScroll } from '@/lib/tableScroll'
import type { Node } from 'prosemirror-model'
import type { Transaction } from 'prosemirror-state'
import {
  columnResizing,
  columnResizingPluginKey,
  TableMap,
  TableView,
  updateColumnsOnResize,
} from 'prosemirror-tables'
import { ReplaceAroundStep } from 'prosemirror-transform'
import type { EditorView, ViewMutationRecord } from 'prosemirror-view'

// Keep scrolling hints on the wrapper, outside the editable table cells.
class ScrollingTable extends TableView {
  private readonly stop = observeTableScroll(this.dom)

  ignoreMutation(record: ViewMutationRecord) {
    return (
      (record.type === 'attributes' &&
        record.target === this.dom &&
        record.attributeName === 'style') ||
      super.ignoreMutation(record)
    )
  }

  destroy() {
    this.stop?.()
  }
}

function boundedWidth(width: number) {
  return Math.max(
    MIN_MARKDOWN_TABLE_WIDTH,
    Math.min(MAX_MARKDOWN_TABLE_WIDTH, Math.round(width)),
  )
}

type Layout = {
  table: HTMLTableElement
  colgroup: HTMLTableColElement
  column: number
  widths: number[]
  observer: MutationObserver | null
}

function tableAtHandle(doc: Node, handle: number) {
  if (handle < 0) return null
  const cell = doc.resolve(handle)
  if (!cell.nodeAfter || cell.parent.type.spec.tableRole !== 'row') return null
  const node = cell.node(-1)
  const start = cell.start(-1)
  const map = TableMap.get(node)
  return { node, start, map, column: map.colCount(handle - start) }
}

function captureLayout(view: EditorView, handle: number): Layout | null {
  const active = tableAtHandle(view.state.doc, handle)
  if (!active) return null
  const wrapper = view.nodeDOM(active.start - 1)
  if (!(wrapper instanceof HTMLElement)) return null
  const table = wrapper.querySelector('table')
  const colgroup = table?.querySelector('colgroup')
  const headers = table?.rows[0]?.cells
  if (!table || !colgroup || headers?.length !== active.map.width) return null
  const widths = Array.from(headers, (cell, index) =>
    boundedWidth(
      active.node.firstChild?.child(index).attrs.colwidth?.[0] ||
        cell.offsetWidth ||
        DEFAULT_MARKDOWN_TABLE_WIDTH,
    ),
  )
  return { table, colgroup, widths, column: active.column, observer: null }
}

function keepAdjacentWidths(layout: Layout) {
  const active = layout.colgroup.children[layout.column] as
    HTMLTableColElement | undefined
  const proposed = Number.parseFloat(active?.style.width ?? '')
  if (!Number.isFinite(proposed)) return
  // The native drag only changes one model column. Keep the other columns at
  // their starting widths in its DOM preview, especially on the first drag.
  const widths = layout.widths.map((width, index) =>
    index === layout.column ? boundedWidth(proposed) : width,
  )
  widths.forEach((width, index) => {
    const col = layout.colgroup.children[index] as
      HTMLTableColElement | undefined
    const cssWidth = `${width}px`
    if (col && col.style.width !== cssWidth) col.style.width = cssWidth
  })
  const tableWidth = `${widths.reduce((total, width) => total + width, 0)}px`
  if (layout.table.style.width !== tableWidth)
    layout.table.style.width = tableWidth
  if (layout.table.style.minWidth) layout.table.style.minWidth = ''
}

export function createVisualTableResizing() {
  const plugin = columnResizing({
    View: ScrollingTable,
    handleWidth: 6,
    cellMinWidth: MIN_MARKDOWN_TABLE_WIDTH,
    defaultCellMinWidth: DEFAULT_MARKDOWN_TABLE_WIDTH,
  })
  let layout: Layout | null = null

  function clear() {
    layout?.observer?.disconnect()
    layout = null
  }

  function prepare(view: EditorView, tr: Transaction) {
    const state = view.state
    const resize = columnResizingPluginKey.getState(state)
    const meta = tr.getMeta(columnResizingPluginKey)
    if (meta?.setDragging) {
      clear()
      layout = resize ? captureLayout(view, resize.activeHandle) : null
      if (layout && typeof MutationObserver !== 'undefined') {
        const captured = layout
        layout.observer = new MutationObserver(() =>
          keepAdjacentWidths(captured),
        )
        layout.observer.observe(layout.colgroup, {
          attributes: true,
          attributeFilter: ['style'],
          subtree: true,
        })
      }
    } else if (meta?.setDragging === null || meta?.setHandle === -1) {
      const active = resize && tableAtHandle(state.doc, resize.activeHandle)
      if (layout && active)
        updateColumnsOnResize(
          active.node,
          layout.colgroup,
          layout.table,
          DEFAULT_MARKDOWN_TABLE_WIDTH,
        )
      clear()
    }

    if (!resize?.dragging || resize.activeHandle < 0 || !tr.docChanged)
      return { tr, resized: false }
    const handle = resize.activeHandle
    const original = tableAtHandle(state.doc, handle)
    if (!original) return { tr, resized: false }
    const cells = original.map.cellsInRect({
      left: original.column,
      right: original.column + 1,
      top: 0,
      bottom: original.map.height,
    })
    // Only isolate the library's resize transaction. An unrelated document
    // edit can arrive while a pointer drag is still in progress.
    if (
      tr.steps.length !== cells.length ||
      tr.steps.some(
        (step, index) =>
          !(step instanceof ReplaceAroundStep) ||
          step.from !== original.start + cells[index],
      )
    )
      return { tr, resized: false }
    const previousWidth = state.doc.nodeAt(handle)?.attrs.colwidth?.[0]
    const width = tr.doc.nodeAt(tr.mapping.map(handle, -1))?.attrs.colwidth?.[0]
    const active = tableAtHandle(tr.doc, tr.mapping.map(handle, -1))
    if (typeof width !== 'number' || previousWidth === width || !active)
      return { tr, resized: false }
    if (
      boundedWidth(width) === previousWidth ||
      Math.abs(width - resize.dragging.startWidth) < 1
    )
      return { tr: state.tr, resized: false }

    const widths =
      layout?.widths.length === active.map.width
        ? layout.widths
        : active.node.firstChild!.children.map(
            (cell) => cell.attrs.colwidth?.[0] ?? 0,
          )
    clear()
    active.map.map.forEach((offset, index) => {
      const column = index % active.map.width
      const cell = active.node.nodeAt(offset)!
      const nextWidth =
        column === active.column ? boundedWidth(width) : widths[column]
      if ((cell.attrs.colwidth?.[0] ?? 0) !== nextWidth) {
        tr.setNodeMarkup(active.start + offset, undefined, {
          ...cell.attrs,
          colwidth: nextWidth ? [nextWidth] : null,
        })
      }
    })
    return { tr, resized: true }
  }

  return { plugin, prepare, destroy: clear }
}
