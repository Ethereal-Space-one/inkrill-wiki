import { history, undo } from 'prosemirror-history'
import { EditorState, TextSelection } from 'prosemirror-state'
import { CellSelection, TableMap, selectedRect } from 'prosemirror-tables'
import { describe, expect, it } from 'vitest'
import { readVisualDraft, writeVisualDraft } from './model'
import { actions } from './visualCommands'
import {
  insertedCellSelection,
  visualTableActions,
} from './visualTableCommands'

const source =
  '前段\n\n| 名称 | 金额 | 说明 |\n| --- | ---: | --- |\n| 甲 | 10 | A |\n| 乙 | 20 | B |\n\n尾段'

function quickAdd(action: 'addRow' | 'addColumn', rect: boolean) {
  const draft = readVisualDraft(source)
  const { doc } = draft
  const table = doc.child(1)
  const start = doc.child(0).nodeSize + 1
  const at = (row: number, column: number) =>
    start + TableMap.get(table).positionAt(row, column, table)
  const selection = rect
    ? CellSelection.create(doc, at(2, 1), at(1, 0))
    : TextSelection.create(doc, at(1, 1) + 2)
  const before = EditorState.create({ doc, selection, plugins: [history()] })
  let after = before
  visualTableActions[action](before, (tr) => {
    after = before.apply(tr)
  })
  const target = insertedCellSelection(before, after, action)
  expect(target).toBeInstanceOf(TextSelection)
  const moved = after.apply(after.tr.setSelection(target!))
  let restored = moved
  undo(restored, (tr) => {
    restored = restored.apply(tr)
  })
  expect(restored.doc.eq(doc)).toBe(true)
  actions.redo!(restored, (tr) => {
    restored = restored.apply(tr)
  })
  expect(restored.selection.eq(target!)).toBe(true)
  const typed = restored.apply(restored.tr.insertText('新'))
  const saved = writeVisualDraft(draft, typed.doc)
  expect(readVisualDraft(saved).doc.eq(typed.doc)).toBe(true)
  return { row: selectedRect(typed).top, column: selectedRect(typed).left }
}

describe('visual table quick actions', () => {
  it('places the cursor in the new row or column beside the current cell', () => {
    expect(quickAdd('addRow', false)).toEqual({ row: 2, column: 1 })
    expect(quickAdd('addColumn', false)).toEqual({ row: 1, column: 2 })
  })

  it('starts at the first new cell along the edge of a reversed selection', () => {
    expect(quickAdd('addRow', true)).toEqual({ row: 3, column: 0 })
    expect(quickAdd('addColumn', true)).toEqual({ row: 1, column: 2 })
  })

  it('leaves the selection alone when the insert did not apply', () => {
    const before = EditorState.create({ doc: readVisualDraft(source).doc })
    expect(insertedCellSelection(before, before, 'addColumn')).toBeNull()
  })
})
