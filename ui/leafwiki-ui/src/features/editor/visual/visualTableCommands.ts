import { Selection, type Command, type EditorState } from 'prosemirror-state'
import {
  addColumnAfter,
  addColumnBefore,
  addRowAfter,
  addRowBefore,
  cellAround,
  CellSelection,
  deleteColumn,
  deleteRow,
  deleteTable,
  inSameTable,
  moveTableColumn,
  moveTableRow,
  selectedRect,
} from 'prosemirror-tables'
import { visualSchema } from './model'

const { nodes } = visualSchema

export function insertVisualTable(rows: number, columns: number): Command {
  return (state, dispatch) => {
    const { $from, $to } = state.selection
    if (
      !Number.isSafeInteger(rows) ||
      !Number.isSafeInteger(columns) ||
      rows < 1 ||
      columns < 1 ||
      !$from.sameParent($to) ||
      $from.depth !== 1 ||
      !$from.parent.isTextblock
    ) {
      return false
    }
    if (!dispatch) return true

    const header = nodes.table_header.createAndFill()!
    const cell = nodes.table_cell.createAndFill()!
    const table = nodes.table.createChecked(
      null,
      Array.from({ length: rows }, (_, row) =>
        nodes.table_row.createChecked(
          null,
          Array.from({ length: columns }, () => (row === 0 ? header : cell)),
        ),
      ),
    )
    const tr = state.tr
    const position = $from.before()
    if ($from.parent.content.size) tr.insert(position, table)
    else tr.replaceWith(position, position + $from.parent.nodeSize, table)
    if (position + table.nodeSize === tr.doc.content.size) {
      tr.insert(tr.doc.content.size, nodes.paragraph.create())
    }
    dispatch(
      tr
        .setSelection(Selection.near(tr.doc.resolve(position + 1)))
        .scrollIntoView(),
    )
    return true
  }
}

function tableSelection(state: EditorState) {
  const selection = state.selection
  if (selection instanceof CellSelection) {
    const { $anchorCell, $headCell } = selection
    if (inSameTable($anchorCell, $headCell)) return { $anchorCell, $headCell }
    return null
  }
  const { $anchor, $head } = selection
  const $anchorCell = cellAround($anchor)
  const $headCell = cellAround($head)
  if (!$anchorCell || !$headCell || $anchorCell.pos !== $headCell.pos)
    return null
  return { $anchorCell, $headCell }
}

function tableRect(state: EditorState) {
  return tableSelection(state) ? selectedRect(state) : null
}

function addTableRow(before: boolean): Command {
  return (state, dispatch) => {
    const rect = tableRect(state)
    if (!rect || (before && rect.top === 0)) return false
    const insertRow = before ? addRowBefore : addRowAfter
    const rowIndex = before ? rect.top : rect.bottom
    return insertRow(
      state,
      dispatch &&
        ((tr) => {
          const tablePos = rect.tableStart - 1
          const table = tr.doc.nodeAt(tablePos)!
          const header = table.firstChild!
          table.forEach((row, rowOffset, index) => {
            if (index !== rowIndex) return
            row.forEach((cell, cellOffset, column) => {
              const { align, colwidth } = header.child(column).attrs
              if (
                cell.attrs.align !== align ||
                cell.attrs.colwidth?.[0] !== colwidth?.[0]
              ) {
                tr.setNodeMarkup(tablePos + 2 + rowOffset + cellOffset, null, {
                  ...cell.attrs,
                  align,
                  colwidth,
                })
              }
            })
          })
          dispatch(tr.scrollIntoView())
        }),
    )
  }
}

function addTableColumn(before: boolean): Command {
  return (state, dispatch) => {
    const rect = tableRect(state)
    if (!rect) return false
    const insertColumn = before ? addColumnBefore : addColumnAfter
    const columnIndex = before ? rect.left : rect.right
    return insertColumn(
      state,
      dispatch &&
        ((tr) => {
          const tablePos = rect.tableStart - 1
          const header = tr.doc.nodeAt(tablePos)!.firstChild!
          // The native command can insert a body cell in a header-only table.
          header.forEach((cell, offset, index) => {
            if (index === columnIndex && cell.type !== nodes.table_header) {
              tr.setNodeMarkup(tablePos + 2 + offset, nodes.table_header)
            }
          })
          dispatch(tr.scrollIntoView())
        }),
    )
  }
}

const removeTableRow: Command = (state, dispatch) => {
  const rect = tableRect(state)
  if (!rect || rect.bottom - rect.top === rect.map.height) return false
  return deleteRow(
    state,
    dispatch &&
      ((tr) => {
        if (rect.top === 0) {
          const tablePos = rect.tableStart - 1
          const oldHeader = rect.table.firstChild!
          tr.doc
            .nodeAt(tablePos)!
            .firstChild!.forEach((cell, offset, column) => {
              tr.setNodeMarkup(tablePos + 2 + offset, nodes.table_header, {
                ...cell.attrs,
                align: oldHeader.child(column).attrs.align,
              })
            })
        }
        dispatch(tr.scrollIntoView())
      }),
  )
}

const removeTableColumn: Command = (state, dispatch) => {
  const rect = tableRect(state)
  return (
    !!rect &&
    rect.right - rect.left < rect.map.width &&
    deleteColumn(state, dispatch)
  )
}

function moveRow(direction: -1 | 1): Command {
  return (state, dispatch) => {
    const rect = tableRect(state)
    if (!rect || rect.bottom - rect.top !== 1) return false
    const from = rect.top
    const to = from + direction
    if (from === 0 || to < 1 || to >= rect.map.height) return false
    return !dispatch || moveTableRow({ from, to })(state, dispatch)
  }
}

function moveColumn(direction: -1 | 1): Command {
  return (state, dispatch) => {
    const rect = tableRect(state)
    if (!rect || rect.right - rect.left !== 1) return false
    const from = rect.left
    const to = from + direction
    if (to < 0 || to >= rect.map.width) return false
    return !dispatch || moveTableColumn({ from, to })(state, dispatch)
  }
}

function alignColumn(align: 'left' | 'center' | 'right'): Command {
  return (state, dispatch) => {
    const rect = tableRect(state)
    if (!rect) return false
    const { left, right, map, table, tableStart } = rect
    const cells = map.cellsInRect({ left, right, top: 0, bottom: map.height })
    const tr = state.tr
    for (const position of cells) {
      const cell = table.nodeAt(position)!
      if (cell.attrs.align === align) continue
      if (!dispatch) return true
      tr.setNodeMarkup(tableStart + position, null, { ...cell.attrs, align })
    }
    if (!tr.docChanged) return false
    dispatch?.(tr.scrollIntoView())
    return true
  }
}

const resetTableWidths: Command = (state, dispatch) => {
  const rect = tableRect(state)
  if (
    !rect ||
    !rect.table.firstChild?.children.some((cell) => cell.attrs.colwidth)
  )
    return false
  if (!dispatch) return true
  const tr = state.tr
  rect.table.descendants((cell, offset) => {
    if (cell.type !== nodes.table_cell && cell.type !== nodes.table_header)
      return true
    if (cell.attrs.colwidth) {
      tr.setNodeMarkup(rect.tableStart + offset, null, {
        ...cell.attrs,
        colwidth: null,
      })
    }
    return false
  })
  dispatch(tr.scrollIntoView())
  return true
}

function selectCells(axis: 'row' | 'column'): Command {
  return (state, dispatch) => {
    const selection = tableSelection(state)
    if (!selection) return false
    const { $anchorCell, $headCell } = selection
    const next =
      axis === 'row'
        ? CellSelection.rowSelection($anchorCell, $headCell)
        : CellSelection.colSelection($anchorCell, $headCell)
    if (state.selection.eq(next)) return false
    dispatch?.(state.tr.setSelection(next).scrollIntoView())
    return true
  }
}

export const visualTableActions = {
  addRowBefore: addTableRow(true),
  addRow: addTableRow(false),
  addColumnBefore: addTableColumn(true),
  addColumn: addTableColumn(false),
  deleteRow: removeTableRow,
  deleteColumn: removeTableColumn,
  moveRowUp: moveRow(-1),
  moveRowDown: moveRow(1),
  moveColumnLeft: moveColumn(-1),
  moveColumnRight: moveColumn(1),
  alignColumnLeft: alignColumn('left'),
  alignColumnCenter: alignColumn('center'),
  alignColumnRight: alignColumn('right'),
  selectTableRow: selectCells('row'),
  selectTableColumn: selectCells('column'),
  resetTableWidths,
  deleteTable: (state, dispatch) =>
    !!tableSelection(state) && deleteTable(state, dispatch),
} satisfies Record<string, Command>
