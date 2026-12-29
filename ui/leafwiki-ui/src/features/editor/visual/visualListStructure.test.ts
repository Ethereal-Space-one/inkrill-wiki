import { history, redo, undo, undoDepth } from 'prosemirror-history'
import {
  AllSelection,
  EditorState,
  TextSelection,
  type Command,
} from 'prosemirror-state'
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
import { activeLineFormats, visualFormatState } from './visualFormatState'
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

const examples = {
  paragraph: 'Target',
  bulletList: '- Target',
  orderedList: '1. Target',
  taskList: '- [ ] Target',
  quote: '> Target',
  codeBlock: '```\nTarget\n```',
}
const formats = Object.keys(examples) as (keyof typeof examples)[]

describe('contextual block commands', () => {
  // The five pairs of matching actions cancel. The 20 other pairs replace
  // and all ten transitions to/from plain text share the same command path.
  for (const from of formats) {
    it.each(formats.filter((to) => from !== 'paragraph' || to !== from))(
      from + ' → %s round trips as one undoable change',
      (to) => {
        const source = 'Before\n\n' + examples[from] + '\n\nAfter'
        const { state, target, draft } = sample(source)
        const expected = to === from ? 'paragraph' : to
        expect(activeLineFormats(state.selection.$from)).toEqual([from])
        expect(isVisualActionAvailable(state, to)).toBe(true)
        const tr = prepareVisualLineAction(state, target, to)!
        expect(tr).not.toBeNull()
        const changed = state.apply(tr)
        expect(activeLineFormats(changed.selection.$from)).toEqual([expected])
        expect(apply(state, actions[to]!).doc.eq(changed.doc)).toBe(true)
        const saved = writeVisualDraft(draft, changed.doc)
        expect(saved).toBe('Before\n\n' + examples[expected] + '\n\nAfter')
        expect(readVisualDraft(saved).doc.eq(changed.doc)).toBe(true)
        expect(undoDepth(changed)).toBe(1)
        const restored = apply(changed, undo)
        expect(restored.doc.eq(state.doc)).toBe(true)
        expect(apply(restored, redo).doc.eq(changed.doc)).toBe(true)
      },
    )
  }

  it.each([1, 2, 3, 4, 5, 6])(
    'can toggle heading %i back to a rich paragraph',
    (level) => {
      const { state, draft } = sample(
        '#'.repeat(level) + ' **Target** [Ref](/doc)',
      )
      const action = ('heading' + level) as VisualAction
      expect(activeLineFormats(state.selection.$from)).toEqual([action])
      expect(writeVisualDraft(draft, apply(state, actions[action]!).doc)).toBe(
        '**Target** [Ref](/doc)',
      )
    },
  )

  it.each([
    ['> 4. Target', 'orderedList', '> Target'],
    ['> 4. Target', 'quote', '4. Target'],
    ['> 4. Target', 'paragraph', 'Target'],
    ['> ```\n> Target\n> ```', 'quote', '```\nTarget\n```'],
    ['> ```\n> Target\n> ```', 'codeBlock', '> Target'],
    ['> ```\n> Target\n> ```', 'paragraph', 'Target'],
    [
      '> Before\n>\n> Target\n>\n> After',
      'orderedList',
      '> Before\n\n1. Target\n\n> After',
    ],
  ] as const)(
    'removes only the requested layer of %s via %s',
    (source, action, expected) => {
      const { state, draft } = sample(source)
      expect(activeLineFormats(state.selection.$from)).toContain('quote')
      const changed = apply(state, actions[action]!)
      const saved = writeVisualDraft(draft, changed.doc)
      expect(saved).toBe(expected)
      expect(readVisualDraft(saved).doc.eq(changed.doc)).toBe(true)
      expect(apply(changed, undo).doc.eq(state.doc)).toBe(true)
    },
  )

  it.each([
    'Target\n\n- Tail',
    '- Target\n\nTail',
    'Target\n\n- [x] Done\n\nTail',
    'Target\n\n> Tail\n>\n> Untouched',
    '> Target\n\nTail',
    'Target\n\n| A |\n| --- |\n| B |\n\nTail',
  ])(
    'rejects partially convertible multi-block selections in either direction: %s',
    (source) => {
      const { state, draft } = sample(source, 'Target', 'Tail')
      const { from, to } = state.selection
      for (const direction of [true, false]) {
        const selection = TextSelection.create(
          state.doc,
          direction ? from : to + 1,
          direction ? to + 1 : from,
        )
        const selected = state.apply(state.tr.setSelection(selection))
        for (const action of [
          'codeBlock',
          'heading2',
          'paragraph',
          'quote',
          'orderedList',
        ] as const)
          blocked(selected, action)
        expect(selected.selection.eq(selection)).toBe(true)
        expect(undoDepth(selected)).toBe(0)
        expect(writeVisualDraft(draft, selected.doc)).toBe(source)
      }
    },
  )

  it('keeps select-all safe for plain documents and refuses a mixed list', () => {
    function whole(source: string) {
      const { state } = sample(source)
      return state.apply(state.tr.setSelection(new AllSelection(state.doc)))
    }
    const selected = whole('Target\n\nNext')
    const changed = apply(selected, actions.codeBlock!)
    expect(
      changed.doc.children.every((node) => node.type.name === 'code_block'),
    ).toBe(true)
    blocked(whole('Target\n\n- Next'), 'codeBlock')
  })

  it('converts all plain paragraphs to code together', () => {
    const { state } = sample('Target\n\nTail', 'Target', 'Tail')
    const selected = state.apply(
      state.tr.setSelection(
        TextSelection.create(
          state.doc,
          state.selection.from,
          state.selection.to + 1,
        ),
      ),
    )
    const changed = apply(selected, actions.codeBlock!)
    expect(changed.doc.children.map((node) => node.type.name)).toEqual([
      'code_block',
      'code_block',
    ])
    expect(apply(changed, undo).doc.eq(state.doc)).toBe(true)
  })

  it.each([
    ['4. [x] Target', 'taskList', '4. Target'],
    ['4. [x] Target', 'orderedList', '- [x] Target'],
    ['4. [x] Target', 'bulletList', '- [x] Target'],
    ['4. [ ] Target', 'orderedList', '- [ ] Target'],
    ['- [x] Target', 'orderedList', '1. [x] Target'],
    [
      '4. [x] Before\n5. [x] Target\n6. [ ] After',
      'taskList',
      '4. [x] Before\n5. Target\n6. [ ] After',
    ],
    ['- [x] Target\n  - Child', 'taskList', '- Target\n  - Child'],
  ] as const)(
    'separates numbering and completion in %s via %s',
    (source, action, expected) => {
      const { state, draft, target } = sample(source)
      if (source.startsWith('4.'))
        expect(activeLineFormats(state.selection.$from)).toEqual([
          'taskList',
          'orderedList',
        ])
      const changed = state.apply(
        prepareVisualLineAction(state, target, action)!,
      )
      const saved = writeVisualDraft(draft, changed.doc)
      expect(saved).toBe(expected)
      expect(readVisualDraft(saved).doc.eq(changed.doc)).toBe(true)
      expect(undoDepth(changed)).toBe(1)
      expect(apply(changed, undo).doc.eq(state.doc)).toBe(true)
    },
  )

  it('never silently loses completion on a format change', () => {
    const { state } = sample('- [x] Target')
    for (const action of [
      'bulletList',
      'quote',
      'codeBlock',
      'heading2',
    ] as const)
      blocked(state, action)
    expect(apply(state, actions.taskList!).doc.textContent).toBe('Target')
  })

  it('preserves mixed task checkboxes when changing the marker on a selection', () => {
    const { state, draft } = sample(
      '- [x] Target\n- [ ] Last',
      'Target',
      'Last',
    )
    const selected = state.apply(
      state.tr.setSelection(
        TextSelection.create(
          state.doc,
          state.selection.from,
          state.selection.to + 2,
        ),
      ),
    )
    blocked(selected, 'bulletList')
    const numbered = apply(selected, actions.orderedList!)
    expect(writeVisualDraft(draft, numbered.doc)).toBe(
      '1. [x] Target\n2. [ ] Last',
    )
    expect(apply(numbered, actions.orderedList!).doc.eq(state.doc)).toBe(true)
  })

  it.each([
    [
      '- [x] Owner\n\n  > Target\n- After',
      'codeBlock',
      '- [x] Owner\n\n  ```\n  Target\n  ```\n- After',
    ],
    [
      '- [x] Owner\n\n  ```\n  Target\n  ```\n- After',
      'quote',
      '- [x] Owner\n\n  > Target\n- After',
    ],
  ] as const)(
    'replaces the continuation style without nesting or changing the owner: %s',
    (source, action, expected) => {
      const { state, draft } = sample(source)
      const changed = apply(state, actions[action]!)
      expect(writeVisualDraft(draft, changed.doc)).toBe(expected)
      expect(apply(changed, undo).doc.eq(state.doc)).toBe(true)
    },
  )

  it('keeps an outer quote when only part of the enclosed list is targeted', () => {
    const { state } = sample('> 2. Before\n> 3. Target\n> 4. After')
    blocked(state, 'quote')
    expect(activeLineFormats(state.selection.$from)).toEqual([
      'orderedList',
      'quote',
    ])
  })

  it('restores a completed middle row in a numbered list after a save and reopen', () => {
    const source = '4. Before\n5. [x] Target\n6. After'
    const { state, draft } = sample(source)
    const changed = apply(state, actions.orderedList!)
    const saved = writeVisualDraft(draft, changed.doc)
    expect(saved).toBe('4. Before\n\n- [x] Target\n\n5. After')
    const reopened = sample(saved)
    const restored = apply(reopened.state, actions.orderedList!)
    expect(writeVisualDraft(reopened.draft, restored.doc)).toBe(source)
  })
})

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
