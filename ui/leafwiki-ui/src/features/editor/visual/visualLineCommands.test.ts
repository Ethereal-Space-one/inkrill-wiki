import { history, undo, undoDepth } from 'prosemirror-history'
import { EditorState, TextSelection } from 'prosemirror-state'
import { describe, expect, it } from 'vitest'
import { readVisualDraft, writeVisualDraft } from './model'
import { actions, isVisualActionAvailable } from './visualCommands'
import {
  findVisualLineTarget,
  prepareVisualLineAction,
  type VisualLineAction,
} from './visualLineCommands'

function fixture(markdown: string, text: string) {
  const draft = readVisualDraft(markdown)
  const state = EditorState.create({ doc: draft.doc })
  let position = -1
  state.doc.descendants((node, at) => {
    if (node.text === text) position = at + 1
  })
  expect(position).toBeGreaterThan(0)
  const target = findVisualLineTarget({ state }, position)
  expect(target).not.toBeNull()
  return {
    draft,
    state,
    target: target!,
    perform(action: VisualLineAction) {
      const transaction = prepareVisualLineAction(state, target!, action)
      expect(transaction).not.toBeNull()
      return state.apply(transaction!)
    },
  }
}

describe('visual line commands', () => {
  it.each(['bulletList', 'orderedList', 'taskList'] as const)(
    'shares reversible heading ↔ %s conversion and preserves reversed selections',
    (format) => {
      const { state, target, draft, perform } = fixture(
        'Before\n\n## **Target** [link](/wiki)\n\nAfter',
        'Target',
      )
      const selection = TextSelection.create(
        state.doc,
        target.position + 5,
        target.position + 2,
      )
      const selected = EditorState.create({
        doc: state.doc,
        selection,
        plugins: [history()],
      })
      expect(isVisualActionAvailable(selected, format)).toBe(true)
      let next = selected
      actions[format]!(selected, (tr) => {
        next = selected.apply(tr)
      })
      expect(next.doc.eq(perform(format).doc)).toBe(true)
      expect(next.selection.$anchor.parentOffset).toBe(5)
      expect(next.selection.$head.parentOffset).toBe(2)
      const saved = writeVisualDraft(draft, next.doc)
      expect(saved).toContain('**Target** [link](/wiki)')
      expect(readVisualDraft(saved).doc.eq(next.doc)).toBe(true)
      expect(undoDepth(next)).toBe(1)
      undo(next, (tr) => {
        const restored = next.apply(tr)
        expect(restored.doc.eq(state.doc)).toBe(true)
        expect(restored.selection.eq(selection)).toBe(true)
      })
      expect(isVisualActionAvailable(next, 'heading2')).toBe(true)
      actions.heading2!(next, (tr) => {
        const restored = next.apply(tr)
        expect(restored.doc.eq(state.doc)).toBe(true)
        expect(restored.selection.eq(selection)).toBe(true)
      })
    },
  )

  it('preserves ordered list origins across heading changes from the toolbar', () => {
    const { state, draft, target } = fixture('8. **Target**', 'Target')
    let edited = state.apply(
      state.tr.setSelection(
        TextSelection.create(state.doc, target.position + 1),
      ),
    )
    for (const format of ['heading2', 'heading4', 'orderedList'] as const) {
      expect(
        actions[format]!(edited, (tr) => {
          edited = edited.apply(tr)
        }),
      ).toBe(true)
    }
    expect(writeVisualDraft(draft, edited.doc)).toBe('8. **Target**')
  })

  it('keeps rich, nested, and table protections when evaluating toolbar conversions', () => {
    for (const [source, action] of [
      ['- **Target**', 'codeBlock'],
      ['- Parent\n  - Target', 'heading2'],
      ['| Header |\n| --- |\n| Target |', 'bulletList'],
    ] as const) {
      const { state } = fixture(source, 'Target')
      let position = 0
      state.doc.descendants((node, at) => {
        if (node.text === 'Target') position = at
      })
      const selected = state.apply(
        state.tr.setSelection(TextSelection.create(state.doc, position)),
      )
      expect(isVisualActionAvailable(selected, action)).toBe(false)
    }
  })

  it('formats the targeted line instead of the active editor selection', () => {
    const { draft, perform } = fixture(
      '## Before\n\n**Target**\n\nAfter',
      'Target',
    )
    const next = perform('heading4')
    expect(writeVisualDraft(draft, next.doc)).toBe(
      '## Before\n\n#### **Target**\n\nAfter',
    )
    expect(next.selection.$from.parent.textContent).toBe('Target')
  })

  it('renumbers following items when converting a list item to a heading', () => {
    const { draft, perform } = fixture(
      '4. Before\n5. **Target**\n6. After',
      'Target',
    )
    const next = perform('heading4')
    expect(writeVisualDraft(draft, next.doc)).toBe(
      '4. Before\n\n#### **Target**\n\n5. After',
    )

    const heading = fixture('## **Target**\n\nAfter', 'Target')
    expect(
      writeVisualDraft(heading.draft, heading.perform('taskList').doc),
    ).toBe('- [ ] **Target**\n\nAfter')
  })

  it.each(['heading4', 'quote', 'bulletList', 'taskList'] as const)(
    'restores a standalone imported number after converting the row to %s',
    (format) => {
      const { draft, perform } = fixture('8. **Target**', 'Target')
      const changed = perform(format)
      const target = findVisualLineTarget(
        { state: changed },
        changed.selection.from,
      )
      expect(target).not.toBeNull()
      const restored = prepareVisualLineAction(changed, target!, 'orderedList')
      expect(restored).not.toBeNull()
      expect(writeVisualDraft(draft, restored!.doc)).toBe('8. **Target**')
    },
  )

  it('rejoins a reopened numbered sequence without adding blank lines elsewhere', () => {
    const { draft, perform } = fixture(
      '4. Before\n\n**Target**\n\n5. After\n\n## Untouched ##\n',
      'Target',
    )
    expect(writeVisualDraft(draft, perform('orderedList').doc)).toBe(
      '4. Before\n5. **Target**\n6. After\n\n## Untouched ##\n',
    )
  })

  it('adds a new unchecked sibling after the current nested task and its children', () => {
    const { draft, perform } = fixture(
      '- Parent\n  - [x] Target\n    - Child\n  - [x] Neighbor\n- Last',
      'Target',
    )
    const next = perform('insertBelow')
    const typed = next.apply(next.tr.insertText('New row'))
    expect(writeVisualDraft(draft, typed.doc)).toBe(
      '- Parent\n  - [x] Target\n    - Child\n  - [ ] New row\n  - [x] Neighbor\n- Last',
    )
  })

  it('inserts beside an entire table without replacing any cell text', () => {
    const { draft, perform } = fixture(
      '| Header |\n| --- |\n| Value |\n\nAfter',
      'Value',
    )
    const next = perform('insertBelow')
    const typed = next.apply(next.tr.insertText('New line'))
    expect(writeVisualDraft(draft, typed.doc)).toBe(
      '| Header |\n| --- |\n| Value |\n\nNew line\n\nAfter',
    )
  })

  it.each(['table', 'link', 'image', 'attachment'] as const)(
    'keeps the selected text on the target line when opening %s',
    (action) => {
      const { state, target } = fixture('Before\n\nTarget\n\nAfter', 'Target')
      const selection = TextSelection.create(
        state.doc,
        target.position + 5,
        target.position + 2,
      )
      const selected = state.apply(state.tr.setSelection(selection))
      const tr = prepareVisualLineAction(selected, target, action)
      expect(tr?.doc).toBe(state.doc)
      expect(tr?.selection.eq(selection)).toBe(true)
    },
  )

  it('moves the insertion point to the target line when text elsewhere is selected', () => {
    const { state, target } = fixture('Before\n\nTarget\n\nAfter', 'Target')
    const selection = TextSelection.create(state.doc, 2, target.position + 2)
    const selected = state.apply(state.tr.setSelection(selection))
    const tr = prepareVisualLineAction(selected, target, 'link')
    expect(tr?.doc).toBe(state.doc)
    expect(tr?.selection.empty).toBe(true)
    expect(tr?.selection.from).toBe(target.position + 'Target'.length)
  })

  it('offers a paragraph below a table without offering inline insertion inside it', () => {
    const { state, target } = fixture('| Header |\n| --- |\n| Value |', 'Value')
    for (const action of ['table', 'link', 'image', 'attachment'] as const) {
      expect(prepareVisualLineAction(state, target, action)).toBeNull()
    }
    expect(prepareVisualLineAction(state, target, 'insertBelow')).not.toBeNull()
  })

  it('refuses stale targets and rich-text conversions that would drop formatting', () => {
    const { state, target } = fixture(
      '- **Target** [link](/wiki)\n- Next',
      'Target',
    )
    expect(prepareVisualLineAction(state, target, 'codeBlock')).toBeNull()
    const changed = state.apply(state.tr.insertText('Edited'))
    expect(prepareVisualLineAction(changed, target, 'heading2')).toBeNull()
  })
})
