import { history, undo, undoDepth } from 'prosemirror-history'
import type { Node } from 'prosemirror-model'
import {
  EditorState,
  TextSelection,
  type Command,
  type Transaction,
} from 'prosemirror-state'
import {
  CellSelection,
  deleteCellSelection,
  TableMap,
} from 'prosemirror-tables'
import { describe, expect, it, vi } from 'vitest'
import { readVisualDraft, writeVisualDraft } from './model'
import {
  insertVisualTable,
  visualTableActions as actions,
} from './visualTableCommands'

const source =
  '| A | B | C |\n| :--- | :---: | ---: |\n| a1 | b1 | c1 |\n| a2 | [b2](https://example.com) | **c2** |\n| a3 | b3 | c3 |'

function getTable(doc: Node) {
  return doc.children.find((node) => node.type.name === 'table')!
}

function cellPos(state: EditorState, row: number, column: number) {
  const table = getTable(state.doc)
  const map = TableMap.get(table)
  let tablePos = 0
  state.doc.forEach((node, pos) => {
    if (node === table) tablePos = pos
  })
  return tablePos + 1 + map.map[row * map.width + column]
}

function cursor(state: EditorState, row: number, column: number) {
  return state.apply(
    state.tr.setSelection(
      TextSelection.create(state.doc, cellPos(state, row, column) + 2),
    ),
  )
}

function cells(
  state: EditorState,
  anchor: [row: number, column: number],
  head: [row: number, column: number],
) {
  return state.apply(
    state.tr.setSelection(
      CellSelection.create(
        state.doc,
        cellPos(state, ...anchor),
        cellPos(state, ...head),
      ),
    ),
  )
}

function perform(state: EditorState, command: Command) {
  const dispatch = vi.fn((tr: Transaction) => {
    state = state.apply(tr)
  })
  expect(command(state)).toBe(true)
  expect(command(state, dispatch)).toBe(true)
  expect(dispatch).toHaveBeenCalledTimes(1)
  return state
}

function fixture(markdown = source) {
  const draft = readVisualDraft(markdown)
  return {
    state: EditorState.create({ doc: draft.doc }),
    verify(next: EditorState) {
      const saved = writeVisualDraft(draft, next.doc)
      const table = getTable(next.doc)
      if (table)
        expect(getTable(readVisualDraft(saved).doc).eq(table)).toBe(true)
      return saved
    },
  }
}

function grid(state: EditorState) {
  return getTable(state.doc).children.map((row) =>
    row.children.map((cell) => cell.textContent),
  )
}

describe('visual table commands', () => {
  it.each([
    ['start', 0, 0],
    ['middle', 2, 2],
    ['end', 6, 6],
    ['reverse selection', 5, 1],
  ] as const)(
    'places the table after the entire paragraph at %s',
    (_, anchor, head) => {
      const { state, verify } = fixture('## Title\n\n**Target**\n\nAfter')
      const start = state.doc.firstChild!.nodeSize + 1
      const selection = TextSelection.create(
        state.doc,
        start + anchor,
        start + head,
      )
      const selected = EditorState.create({
        doc: state.doc,
        selection,
        plugins: [history()],
      })
      const next = perform(selected, insertVisualTable(2, 2))
      expect(next.doc.child(2)).toBe(getTable(next.doc))
      expect(next.selection.from).toBe(cellPos(next, 0, 0) + 2)
      expect(verify(next)).toMatch(
        /^## Title\n\n\*\*Target\*\*\n\n\|[\s\S]+\|\n\nAfter$/,
      )
      expect(undoDepth(next)).toBe(1)
      const restored = perform(next, undo)
      expect(restored.doc.eq(state.doc)).toBe(true)
      expect(restored.selection.eq(selection)).toBe(true)
    },
  )

  it('replaces an empty paragraph in place and keeps a trailing writing line', () => {
    const { state, verify } = fixture('')
    const next = perform(state, insertVisualTable(2, 2))
    expect(next.doc.children.map((node) => node.type.name)).toEqual([
      'table',
      'paragraph',
    ])
    expect(verify(next)).toMatch(/^\|/)
  })

  it('respects an explicit placement above a heading and rejects multi-block selections', () => {
    const { state, verify } = fixture('## Keep\n\nAfter')
    const above = perform(state, insertVisualTable(2, 2, 'above'))
    expect(above.doc.firstChild).toBe(getTable(above.doc))
    expect(verify(above)).toMatch(/^\|[\s\S]+\|\n\n## Keep\n\nAfter$/)
    const range = TextSelection.create(state.doc, 2, state.doc.content.size - 1)
    const selected = state.apply(state.tr.setSelection(range))
    expect(insertVisualTable(2, 2)(selected)).toBe(false)
  })

  it('inserts custom dimensions without replacing neighboring text', () => {
    const { state, verify } = fixture('Keep this *text*')
    const next = perform(state, insertVisualTable(4, 2))
    expect(grid(next)).toEqual(Array.from({ length: 4 }, () => ['', '']))
    expect(getTable(next.doc).firstChild!.firstChild!.type.name).toBe(
      'table_header',
    )
    expect(getTable(next.doc).lastChild!.firstChild!.type.name).toBe(
      'table_cell',
    )
    expect(verify(next)).toContain('Keep this *text*')
    for (const [rows, columns] of [
      [0, 1],
      [1, 0],
      [1, 1.5],
      [Infinity, 2],
    ]) {
      expect(insertVisualTable(rows, columns)(state)).toBe(false)
    }
    expect(insertVisualTable(2, 2)(next)).toBe(false)
  })

  it('inserts a row on either side of a selected range and inherits alignment', () => {
    const { state, verify } = fixture()
    const selection = cells(state, [2, 1], [1, 0])
    for (const [action, index] of [
      [actions.addRowBefore, 1],
      [actions.addRow, 3],
    ] as const) {
      const next = perform(selection, action)
      expect(grid(next)[index]).toEqual(['', '', ''])
      expect(
        getTable(next.doc)
          .child(index)
          .children.map((cell) => cell.attrs.align),
      ).toEqual(['left', 'center', 'right'])
      verify(next)
    }
    expect(actions.addRowBefore(cursor(state, 0, 1))).toBe(false)
  })

  it('keeps resized columns through row insertion, column moves and reset', () => {
    const { state, verify } = fixture(
      `${source}\n<!-- leafwiki:table-widths=120,0,250 -->`,
    )
    const withRow = perform(cursor(state, 1, 1), actions.addRow)
    const rowWidths = (table: Node) =>
      table.children.map((row) =>
        row.children.map((cell) => cell.attrs.colwidth?.[0] ?? 0),
      )
    expect(rowWidths(getTable(withRow.doc))).toEqual(
      Array.from({ length: 5 }, () => [120, 0, 250]),
    )
    expect(verify(withRow)).toContain(
      '<!-- leafwiki:table-widths=120,0,250 -->',
    )

    const moved = perform(cursor(withRow, 2, 2), actions.moveColumnLeft)
    expect(rowWidths(getTable(moved.doc))).toEqual(
      Array.from({ length: 5 }, () => [120, 250, 0]),
    )
    expect(verify(moved)).toContain('<!-- leafwiki:table-widths=120,250,0 -->')

    const reset = perform(cursor(moved, 0, 1), actions.resetTableWidths)
    expect(rowWidths(getTable(reset.doc))).toEqual(
      Array.from({ length: 5 }, () => [0, 0, 0]),
    )
    expect(verify(reset)).not.toContain('leafwiki:table-widths')
    expect(actions.resetTableWidths(reset)).toBe(false)
  })

  it.each([
    [actions.addColumnBefore, ['', 'A', 'B']],
    [actions.addColumn, ['A', 'B', '']],
  ] as const)(
    'preserves the header when extending a header-only table',
    (action, expected) => {
      const { state, verify } = fixture('| A | B |\n| --- | ---: |')
      const column = action === actions.addColumnBefore ? 0 : 1
      const next = perform(cursor(state, 0, column), action)
      expect(grid(next)).toEqual([expected])
      expect(
        getTable(next.doc).firstChild!.children.map((cell) => cell.type.name),
      ).toEqual(['table_header', 'table_header', 'table_header'])
      verify(next)
      verify(perform(cursor(next, 0, 0), actions.addRow))
    },
  )

  it('promotes the first remaining row to the header and preserves column alignment', () => {
    const { state, verify } = fixture()
    const next = perform(cells(state, [1, 2], [0, 0]), actions.deleteRow)
    expect(grid(next)).toEqual([
      ['a2', 'b2', 'c2'],
      ['a3', 'b3', 'c3'],
    ])
    expect(verify(next)).toMatch(/\[b2\]\(https:\/\/example\.com\).*\*\*c2\*\*/)
  })

  it('only allows an explicit table deletion to remove the complete table', () => {
    const { state, verify } = fixture(`${source}\n\nKeep this paragraph`)
    const selection = cells(state, [0, 0], [3, 2])
    expect(actions.deleteRow(selection)).toBe(false)
    expect(actions.deleteColumn(selection)).toBe(false)
    expect(verify(perform(selection, actions.deleteTable))).toBe(
      '\n\nKeep this paragraph',
    )
    expect(verify(perform(cursor(state, 0, 0), actions.deleteTable))).toBe(
      '\n\nKeep this paragraph',
    )
    const onlyTable = fixture()
    expect(
      onlyTable.verify(
        perform(cursor(onlyTable.state, 2, 2), actions.deleteTable),
      ),
    ).toBe('')

    const next = perform(cells(state, [2, 0], [1, 1]), actions.deleteColumn)
    expect(grid(next)).toEqual([['C'], ['c1'], ['c2'], ['c3']])
    verify(next)
  })

  it('moves rows and columns with their content and alignment intact', () => {
    const { state, verify } = fixture()
    expect(actions.moveRowDown(cursor(state, 0, 0))).toBe(false)
    expect(actions.moveRowUp(cursor(state, 1, 0))).toBe(false)
    expect(actions.moveRowDown(cells(state, [1, 1], [2, 1]))).toBe(false)
    expect(actions.moveColumnRight(cells(state, [1, 0], [1, 1]))).toBe(false)

    const movedRow = perform(cursor(state, 2, 0), actions.moveRowUp)
    expect(grid(movedRow)[1]).toEqual(['a2', 'b2', 'c2'])
    expect(verify(perform(movedRow, actions.moveRowDown))).toBe(source)

    const movedColumn = perform(cursor(state, 2, 2), actions.moveColumnLeft)
    expect(grid(movedColumn).slice(0, 3)).toEqual([
      ['A', 'C', 'B'],
      ['a1', 'c1', 'b1'],
      ['a2', 'c2', 'b2'],
    ])
    expect(
      getTable(movedColumn.doc).firstChild!.children.map(
        (cell) => cell.attrs.align,
      ),
    ).toEqual(['left', 'right', 'center'])
    verify(movedColumn)
    expect(verify(perform(movedColumn, actions.moveColumnRight))).toBe(source)
  })

  it('selects complete rows or columns and clears a range without deleting structure', () => {
    const { state, verify } = fixture()
    const row = perform(cursor(state, 2, 1), actions.selectTableRow)
    expect(row.selection).toBeInstanceOf(CellSelection)
    expect((row.selection as CellSelection).isRowSelection()).toBe(true)
    expect(actions.selectTableRow(row)).toBe(false)

    const column = perform(cursor(state, 2, 1), actions.selectTableColumn)
    expect((column.selection as CellSelection).isColSelection()).toBe(true)
    const cleared = perform(column, deleteCellSelection)
    expect(grid(cleared)).toEqual([
      ['A', '', 'C'],
      ['a1', '', 'c1'],
      ['a2', '', 'c2'],
      ['a3', '', 'c3'],
    ])
    verify(cleared)
  })

  it('changes every cell in the selected columns to the same Markdown alignment', () => {
    const { state, verify } = fixture()
    const selection = cells(state, [2, 1], [1, 0])
    for (const [action, align] of [
      [actions.alignColumnLeft, 'left'],
      [actions.alignColumnCenter, 'center'],
      [actions.alignColumnRight, 'right'],
    ] as const) {
      const next = perform(selection, action)
      expect(grid(next)).toEqual(grid(state))
      expect(action(next)).toBe(false)
      for (const row of getTable(next.doc).children) {
        expect(row.children.map((cell) => cell.attrs.align)).toEqual([
          align,
          align,
          'right',
        ])
      }
      verify(next)
    }
  })
})
