import { EditorState, TextSelection } from 'prosemirror-state'
import { CellSelection, TableMap } from 'prosemirror-tables'
import { describe, expect, it } from 'vitest'
import { readVisualDraft, visualSchema } from './model'
import { visualFormatState } from './visualFormatState'

function textState(source: string, from: number, to = from) {
  const { doc } = readVisualDraft(source)
  return EditorState.create({
    doc,
    selection: TextSelection.create(doc, from, to),
  })
}

describe('visual formatting feedback', () => {
  it('distinguishes stored typing marks from the preceding text', () => {
    const state = textState('**合同**原件', 3)
    expect(visualFormatState(state).pressed.bold).toBe(true)
    const next = state.apply(
      state.tr.setStoredMarks([visualSchema.marks.em.create()]),
    )
    const info = visualFormatState(next)
    expect(info.pressed).toMatchObject({ bold: false, italic: true })
    expect(info.hasSelection).toBe(false)
  })

  it('distinguishes mixed selections, including reversed ones', () => {
    const mixed = textState('前[**合同**](/guide)原件', 6, 2)
    expect(visualFormatState(mixed).pressed).toMatchObject({
      bold: 'mixed',
      link: 'mixed',
      italic: false,
    })
    const linked = textState('前[**合同**](/guide)原件', 4, 2)
    expect(visualFormatState(linked).pressed).toMatchObject({
      bold: true,
      link: true,
    })
  })

  it('does not count surrounding spaces or show a floating group for a blank range', () => {
    expect(
      visualFormatState(textState('前 **合同** 后', 2, 6)).pressed.bold,
    ).toBe(true)
    expect(
      visualFormatState(textState('前 **合同** 后', 2, 3)).hasSelection,
    ).toBe(false)
  })

  it('reports mixed blocks but excludes a selection ending at the next line start', () => {
    const source = '## 标题\n\n正文'
    expect(visualFormatState(textState(source, 1, 5)).block).toBe('heading2')
    expect(visualFormatState(textState(source, 1, 6)).block).toBe('mixed')
  })

  it('considers only the cells in the selected column', () => {
    const { doc } = readVisualDraft(
      '| 甲 | 乙 |\n|---|---|\n| **A** | B |\n| **C** | D |',
    )
    const table = doc.firstChild!
    const map = TableMap.get(table)
    const at = (row: number) => 1 + map.positionAt(row, 0, table)
    const selection = CellSelection.create(doc, at(2), at(1))
    expect(
      visualFormatState(EditorState.create({ doc, selection })).pressed.bold,
    ).toBe(true)
  })
})
