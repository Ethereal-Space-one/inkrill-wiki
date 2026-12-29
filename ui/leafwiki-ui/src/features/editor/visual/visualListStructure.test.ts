import { history, redo, undo, undoDepth } from 'prosemirror-history'
import { EditorState, TextSelection, type Command } from 'prosemirror-state'
import { describe, expect, it, vi } from 'vitest'
import { readVisualDraft, writeVisualDraft } from './model'
import {
  actions,
  changeListIndent,
  listBackspace,
  enterListItem,
  isVisualActionAvailable,
  type VisualAction,
} from './visualCommands'
import { visualFormatState } from './visualFormatState'
import {
  findVisualLineTarget,
  prepareVisualLineAction,
} from './visualLineCommands'

function sample(source: string, from = 'Target', to?: string) {
  const draft = readVisualDraft(source)
  const { doc } = draft
  const at = (label: string) => {
    let pos = -1
    doc.descendants((node, start) => {
      if (node.text === label) pos = start
    })
    expect(pos).toBeGreaterThan(0)
    return pos
  }
  const start = at(from)
  const state = EditorState.create({
    doc,
    selection: TextSelection.create(doc, start, to ? at(to) : start),
    plugins: [history()],
  })
  const target = findVisualLineTarget({ state }, start)!
  return { state, draft, target }
}

function apply(state: EditorState, command: Command) {
  let result = state
  expect(
    command(state, (tr) => {
      result = state.apply(tr)
    }),
  ).toBe(true)
  expect(result.doc.eq(state.doc)).toBe(false)
  return result
}

function blocked(state: EditorState, action: VisualAction) {
  const send = vi.fn()
  expect(isVisualActionAvailable(state, action)).toBe(false)
  expect(actions[action]!(state, send)).toBe(false)
  expect(send).not.toHaveBeenCalled()
}

describe('formatting inside list items', () => {
  it.each(['Target', '> Target', '> > Target', '## Target', '**Target**'])(
    'leaves the owning task alone on a continuation: %s',
    (line) => {
      const { state, target } = sample(
        '- Before\n- [x] Owner\n\n  ' + line + '\n- After',
      )
      for (const action of ['bulletList', 'orderedList', 'taskList'] as const) {
        blocked(state, action)
        expect(prepareVisualLineAction(state, target, action)).toBeNull()
      }
      for (const outdent of [true, false]) {
        const send = vi.fn()
        expect(changeListIndent(outdent)(state, send)).toBe(true)
        expect(send).not.toHaveBeenCalled()
      }
      if (line === 'Target')
        expect(visualFormatState(state).block).toBe('paragraph')
    },
  )
  it('does not wrap an unselected parent when a quote crosses its last paragraph', () => {
    const { state } = sample(
      '- [x] Owner\n\n  Target\n\nLast',
      'Target',
      'Last',
    )
    blocked(state, 'quote')
  })
  it('rejects list conversions spanning from a continuation to the next item', () => {
    const { state } = sample('- [x] Owner\n\n  Target\n- End', 'End', 'Target')
    blocked(state, 'orderedList')
  })
  it.each([
    '- Target\n  - [x] Child',
    '1. Target\n   1. Child',
    '- [x] Target\n\n  > - Child',
    '- Target\n\n  Extra',
  ])('never detaches the contents of a compound item: %s', (source) => {
    const { state, target } = sample(source)
    for (const action of [
      'paragraph',
      'heading1',
      'heading6',
      'quote',
      'codeBlock',
    ] as const) {
      blocked(state, action)
      expect(prepareVisualLineAction(state, target, action)).toBeNull()
    }
    const send = vi.fn()
    expect(listBackspace()(state, send)).toBe(true)
    expect(changeListIndent(true)(state, send)).toBe(true)
    expect(send).not.toHaveBeenCalled()
  })
  it('keeps an empty parent and its children when pressing Enter or Backspace', () => {
    const { state } = sample('- [x] &#x20;\n  - [x] Child', ' ')
    for (const command of [
      enterListItem,
      listBackspace(),
      listBackspace({ allowNumberedSplit: true }),
    ]) {
      const send = vi.fn()
      expect(command(state, send)).toBe(true)
      expect(send).not.toHaveBeenCalled()
    }
  })
  it('protects an intermediate parent but excludes a parent at the next line start', () => {
    const source = '- Start\n- Target\n  - Child\n- Last'
    blocked(sample(source, 'Last', 'Start').state, 'paragraph')
    const { state, draft } = sample(source, 'Start', 'Target')
    const changed = apply(state, actions.paragraph!)
    expect(writeVisualDraft(draft, changed.doc)).toBe(
      'Start\n\n- Target\n  - Child\n- Last',
    )
  })
  it('still outdents an entire nested item with its descendants', () => {
    const { state, draft } = sample(
      '- Owner\n  - [x] Target\n    - Child\n  - Sibling',
    )
    const next = apply(state, changeListIndent(true))
    expect(writeVisualDraft(draft, next.doc)).toBe(
      '- Owner\n  - Sibling\n- [x] Target\n  - Child',
    )
  })
  it.each(['quote', 'paragraph'] as const)(
    'removes one quote with %s, preserving a backwards text selection, task and neighbors',
    (format) => {
      const source =
        '- [x] Owner\n\n  > Before\n  >\n  > **Target** [link](/page)\n  >\n  > After\n\n  - [x] Child\n- Next'
      const { state, draft, target } = sample(source)
      const start = state.selection.from
      const selected = state.apply(
        state.tr.setSelection(
          TextSelection.create(state.doc, start + 5, start + 1),
        ),
      )
      const next = apply(selected, actions[format]!)
      expect(next.selection.$anchor.parentOffset).toBe(5)
      expect(next.selection.$head.parentOffset).toBe(1)
      expect(
        next.doc.eq(
          state.apply(prepareVisualLineAction(state, target, format)!).doc,
        ),
      ).toBe(true)
      const saved = writeVisualDraft(draft, next.doc)
      expect(saved).toBe(
        source.replace(
          '  >\n  > **Target** [link](/page)\n  >',
          '\n  **Target** [link](/page)\n',
        ),
      )
      expect(readVisualDraft(saved).doc.eq(next.doc)).toBe(true)
      expect(undoDepth(next)).toBe(1)
      const restored = apply(next, undo)
      expect(restored.doc.eq(state.doc)).toBe(true)
      expect(restored.selection.eq(selected.selection)).toBe(true)
      expect(apply(restored, redo).doc.eq(next.doc)).toBe(true)
    },
  )
  it('exits one quote level at a time, even with a compact numbered item', () => {
    const { state, draft } = sample('4. Owner\n   > > Target')
    const next = apply(state, actions.quote!)
    expect(writeVisualDraft(draft, next.doc)).toBe('4. Owner\n   > Target')
    expect(writeVisualDraft(draft, apply(next, actions.paragraph!).doc)).toBe(
      '4. Owner\n\n   Target',
    )
  })
  it('does not lift an enclosing quote across a nested list', () => {
    const { state } = sample('- [x] Owner\n\n  > - Target')
    blocked(state, 'quote')
  })
  it('keeps the next paragraph quoted when a range ends at its start', () => {
    const { state, draft } = sample(
      '- [x] Owner\n\n  > Target\n  >\n  > Next',
      'Target',
      'Next',
    )
    const next = apply(state, actions.quote!)
    expect(writeVisualDraft(draft, next.doc)).toBe(
      '- [x] Owner\n\n  Target\n\n  > Next',
    )
  })
  it.each([
    '- > Target',
    '- [x] Owner\n  > Target\n  ---',
    '- [x] Owner\n  |a|\n  |---|\n  |b|\n  > Target',
    '- [x] Owner\n  - Child\n  > Target',
    '- Owner\n  - Child\n  > Target',
    '- [x] Owner\n  > Before\n  >\n  > Target\n  >\n  > After',
    '- [x] Owner\n  > Target\n  - [ ] Child',
    '1. > Target',
    '- > Target\n  - [ ] Child',
  ])('can reopen a compact item after leaving its quote: %s', (source) => {
    const { state, draft } = sample(source)
    const next = apply(state, actions.quote!)
    const saved = writeVisualDraft(draft, next.doc)
    const parsed = readVisualDraft(saved).doc
    expect(parsed.textContent).toBe(state.doc.textContent)
    expect(saved).not.toContain('> Target')
    expect(parsed.firstChild!.firstChild!.attrs.checked).toBe(
      state.doc.firstChild!.firstChild!.attrs.checked,
    )
    expect(undoDepth(next)).toBe(1)
    expect(apply(next, undo).doc.eq(state.doc)).toBe(true)
  })
})
