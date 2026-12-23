import {
  defaultKeymap,
  history,
  redo,
  undo,
  undoDepth,
} from '@codemirror/commands'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import {
  EditorSelection,
  EditorState,
  Prec,
  Transaction,
} from '@codemirror/state'
import { EditorView, keymap, runScopeHandlers } from '@codemirror/view'
import { describe, expect, it, vi } from 'vitest'
import {
  getSourceLinkText,
  insertCodeBlock,
  insertHeadingAtStart,
  insertMarkdownBlock,
  insertSourceLink,
  insertWrappedText,
  replaceFilenameInText,
  tabIndentKeyBinding,
  tabIndentUnit,
} from './editorCommands'
import { listBackspaceKeyBinding } from './markdownListCommands'

// Runs the Tab / Shift-Tab binding against a real EditorState and returns the
// resulting document and cursor head. `head`/`anchor` default to a collapsed
// cursor; `extraCursors` adds further collapsed cursors.
function runTab(
  doc: string,
  {
    anchor,
    head = anchor,
    shift = false,
    extraCursors = [],
    readOnly = false,
  }: {
    anchor: number
    head?: number
    shift?: boolean
    extraCursors?: number[]
    readOnly?: boolean
  },
) {
  const state = EditorState.create({
    doc,
    selection: EditorSelection.create([
      EditorSelection.range(anchor, head),
      ...extraCursors.map((cursor) => EditorSelection.cursor(cursor)),
    ]),
    extensions: [
      markdown({ base: markdownLanguage }),
      tabIndentUnit,
      EditorState.allowMultipleSelections.of(true),
      EditorState.readOnly.of(readOnly),
    ],
  })
  let next = state
  const command = shift ? tabIndentKeyBinding.shift : tabIndentKeyBinding.run
  const handled = command!({
    state,
    dispatch: (tr: Transaction) => {
      next = tr.state
    },
  } as unknown as EditorView)
  return {
    handled,
    doc: next.doc.toString(),
    head: next.selection.main.head,
  }
}

function runTabAtEnd(doc: string) {
  return runTab(doc, { anchor: doc.length })
}

// Whether Markdown really reads the document as a list inside a list item.
function hasNestedList(doc: string) {
  let nested = false
  markdownLanguage.parser.parse(doc).iterate({
    enter: (node) => {
      if (
        /^(Bullet|Ordered)List$/.test(node.name) &&
        node.node.parent?.name === 'ListItem'
      ) {
        nested = true
      }
    },
  })
  return nested
}

describe('tabIndentKeyBinding', () => {
  it('inserts an indent at the cursor instead of shifting the whole line', () => {
    // Cursor sits mid-line inside "## Heading" -> "## Hea|ding"
    const { handled, doc } = runTab('## Heading', { anchor: 6 })
    expect(handled).toBe(true)
    expect(doc).toBe('## Hea\tding')
    // Regression: the old `indentWithTab` produced "\t## Heading".
    expect(doc.startsWith('\t')).toBe(false)
  })

  it('indents the whole bullet line when the cursor is right after the list marker', () => {
    // Simulates pressing Enter on a list item ("- item 1\n- ") and then pressing Tab
    const initial = '- item 1\n- '
    const { handled, doc, head } = runTab(initial, { anchor: initial.length })
    expect(handled).toBe(true)
    expect(doc).toBe('- item 1\n\t- ')
    expect(head).toBe('- item 1\n\t- '.length)
  })

  it.each([
    { label: 'dash', input: '- a\n- ', expected: '- a\n\t- ' },
    { label: 'asterisk', input: '* a\n* ', expected: '* a\n\t* ' },
    { label: 'plus', input: '+ a\n+ ', expected: '+ a\n\t+ ' },
    {
      label: 'item below a nested sibling',
      input: '- a\n\t- b\n\t- ',
      expected: '- a\n\t- b\n\t\t- ',
    },
    {
      label: 'item that returned to the outer level',
      input: '- a\n\t- b\n- ',
      expected: '- a\n\t- b\n\t- ',
    },
    {
      label: 'unchecked task',
      input: '- [ ] a\n- [ ] ',
      expected: '- [ ] a\n\t- [ ] ',
    },
    {
      label: 'checked task',
      input: '- [x] a\n- [x] ',
      expected: '- [x] a\n\t- [x] ',
    },
    { label: 'loose list', input: '- a\n\n- ', expected: '- a\n\n\t- ' },
    {
      label: 'item after a continuation line',
      input: '- a\n  more\n- ',
      expected: '- a\n  more\n\t- ',
    },
    {
      label: 'item in a blockquote',
      input: '> - a\n> - ',
      expected: '> - a\n> \t- ',
    },
  ])('nests a $label', ({ input, expected }) => {
    const { handled, doc } = runTabAtEnd(input)
    expect(handled).toBe(true)
    expect(doc).toBe(expected)
    expect(hasNestedList(doc)).toBe(true)
  })

  it.each([
    { label: 'item 1.', input: '1. a\n1. ', expected: '1. a\n\t1. ' },
    { label: 'item 2.', input: '1. a\n2. ', expected: '1. a\n\t1. ' },
    { label: 'item 2)', input: '1) a\n2) ', expected: '1) a\n\t1) ' },
    { label: 'item 10.', input: '9. a\n10. ', expected: '9. a\n\t1. ' },
  ])(
    'restarts numbering when nesting ordered $label, because only 1 can start a nested list',
    ({ input, expected }) => {
      const { handled, doc, head } = runTabAtEnd(input)
      expect(handled).toBe(true)
      expect(doc).toBe(expected)
      expect(head).toBe(expected.length)
      expect(hasNestedList(doc)).toBe(true)
    },
  )

  it('nests an item that already has text when the cursor is right after the marker', () => {
    const { doc, head } = runTab('- a\n- b', { anchor: '- a\n- '.length })
    expect(doc).toBe('- a\n\t- b')
    expect(head).toBe('- a\n\t- '.length)
  })

  it.each([
    { label: 'first item of a list', input: '- ' },
    { label: 'first item of an ordered list', input: '1. ' },
    { label: 'first task', input: '- [ ] ' },
    { label: 'first item below a paragraph', input: 'text\n\n- ' },
    { label: 'first item of a nested list', input: '- a\n\t- ' },
    { label: 'item in a different list', input: '- a\n1. ' },
    { label: 'list line in a code fence', input: '```\n- a\n- ' },
    { label: 'numbered line in a code fence', input: '```\n1. a\n2. ' },
    { label: 'marker without a space', input: '- a\n-' },
  ])(
    'inserts a literal tab for $label, since indenting would break the list',
    ({ input }) => {
      const { handled, doc } = runTabAtEnd(input)
      expect(handled).toBe(true)
      expect(doc).toBe(`${input}\t`)
    },
  )

  it('nests every list item when all cursors qualify', () => {
    const initial = '- a\n- b\n- c'
    const { doc } = runTab(initial, {
      anchor: '- a\n- '.length,
      extraCursors: ['- a\n- b\n- '.length],
    })
    expect(doc).toBe('- a\n\t- b\n\t- c')
  })

  it('indents a line once when two cursors sit behind the same marker', () => {
    const { doc } = runTab('- a\n-  b', {
      anchor: '- a\n- '.length,
      extraCursors: ['- a\n-  '.length],
    })
    expect(doc).toBe('- a\n\t-  b')
  })

  it('falls back to literal tabs when any cursor does not qualify', () => {
    const { doc } = runTab('- a\n- b', {
      anchor: '- a'.length,
      extraCursors: ['- a\n- '.length],
    })
    expect(doc).toBe('- a\t\n- \tb')
  })

  it('leaves a read-only document alone', () => {
    const initial = '- a\n- '
    const { handled, doc } = runTab(initial, {
      anchor: initial.length,
      readOnly: true,
    })
    expect(handled).toBe(false)
    expect(doc).toBe(initial)
  })

  it('moves a nested item back out on Shift-Tab', () => {
    const { doc } = runTab('- a\n\t- b', {
      anchor: '- a\n\t- '.length,
      shift: true,
    })
    expect(doc).toBe('- a\n- b')
  })

  it('inserts a literal tab at the cursor when inside list item text', () => {
    // Cursor sits mid-text inside a list item: "- hello| world"
    const initial = '- hello world'
    const { handled, doc } = runTab(initial, { anchor: '- hello'.length })
    expect(handled).toBe(true)
    expect(doc).toBe('- hello\t world')
  })

  it('nests the new item when typing Enter then Tab in a real editor', () => {
    const view = new EditorView({
      state: EditorState.create({
        doc: '- a',
        selection: { anchor: '- a'.length },
        extensions: [
          markdown({ base: markdownLanguage }),
          tabIndentUnit,
          keymap.of([tabIndentKeyBinding]),
        ],
      }),
    })
    const press = (key: string) =>
      runScopeHandlers(view, new KeyboardEvent('keydown', { key }), 'editor')

    expect(press('Enter')).toBe(true)
    expect(press('Tab')).toBe(true)

    expect(view.state.doc.toString()).toBe('- a\n\t- ')
    expect(view.state.selection.main.head).toBe('- a\n\t- '.length)
    view.destroy()
  })

  it('nests a completed list item at the cursor and carries its body and children', () => {
    const initial = '- 父项\n- 子项\n\n  子项说明\n  - 孙项\n- 外部'
    const nested = '- 父项\n\t- 子项\n\n\t  子项说明\n\t  - 孙项\n- 外部'
    const { doc, head } = runTab(initial, { anchor: '- 父项\n- 子项'.length })
    expect(doc).toBe(nested)
    expect(head).toBe('- 父项\n\t- 子项'.length)
    expect(hasNestedList(doc)).toBe(true)
    expect(runTab(doc, { anchor: head, shift: true }).doc).toBe(initial)
  })

  it('keeps later children and paragraphs with their original parent when lifting an item', () => {
    const initial = '- 父项\n  - 子项\n  - 留下\n\n  父项说明\n- 后续'
    const { doc, head } = runTab(initial, {
      anchor: '- 父项\n  - 子项'.length,
      shift: true,
    })
    expect(doc).toBe('- 父项\n  - 留下\n\n  父项说明\n- 子项\n- 后续')
    expect(head).toBe('- 父项\n  - 留下\n\n  父项说明\n- 子项'.length)
  })

  it('nests a selection of consecutive items as siblings', () => {
    const initial = '- 父项\n- 第二项\n- 第三项'
    const { doc } = runTab(initial, {
      anchor: '- 父项\n- 第'.length,
      head: initial.length,
    })
    expect(doc).toBe('- 父项\n\t- 第二项\n\t- 第三项')
  })

  it('continues an existing numbered child list when indenting consecutive items', () => {
    const initial = '4. Parent\n\n   8. Child\n5. Next\n6. Last'
    const { doc } = runTab(initial, {
      anchor: initial.indexOf('Next'),
      head: initial.length,
    })
    expect(doc).toBe('4. Parent\n\n   8. Child\n   9. Next\n   10. Last')
    expect(hasNestedList(doc)).toBe(true)
  })

  it('starts a separate child list when its ordered marker delimiter differs', () => {
    const initial = '4. Parent\n   1) Existing\n5. New child'
    const { doc } = runTabAtEnd(initial)
    expect(doc).toBe('4. Parent\n   1) Existing\n   1. New child')
    const lists = markdownLanguage.parser
      .parse(doc)
      .topNode.firstChild?.firstChild?.getChildren('OrderedList')
    expect(lists).toHaveLength(2)
  })

  it('keeps an ordered item’s continuation attached after shortening its marker', () => {
    const initial = '9. 父项\n10. 子项\n\n    子项说明'
    const { doc } = runTab(initial, { anchor: '9. 父项\n10. 子项'.length })
    expect(doc).toBe('9. 父项\n\t1. 子项\n\n\t   子项说明')
    const tree = markdownLanguage.parser.parse(doc)
    const child =
      tree.topNode.firstChild!.firstChild!.getChild('OrderedList')!.firstChild!
    expect(child.getChildren('Paragraph')).toHaveLength(2)
  })

  it('indents every line when the selection spans multiple lines', () => {
    const { doc } = runTab('alpha\nbravo', {
      anchor: 0,
      head: 'alpha\nbravo'.length,
    })
    expect(doc).toBe('\talpha\n\tbravo')
  })

  it('dedents the current line on Shift-Tab', () => {
    const { doc } = runTab('\t\tindented', { anchor: 4, shift: true })
    expect(doc).toBe('\tindented')
  })
})

describe('list format deletion in the Markdown editor', () => {
  function editAtCaret(docWithCaret: string, key = 'Backspace') {
    const anchor = docWithCaret.indexOf('|')
    const view = new EditorView({
      state: EditorState.create({
        doc: docWithCaret.replace('|', ''),
        selection: { anchor },
        extensions: [
          markdown({ base: markdownLanguage }),
          Prec.highest(keymap.of([listBackspaceKeyBinding])),
          keymap.of(defaultKeymap),
        ],
      }),
    })
    runScopeHandlers(view, new KeyboardEvent('keydown', { key }), 'editor')
    const doc = view.state.doc.toString()
    const head = view.state.selection.main.head
    view.destroy()
    return doc.slice(0, head) + '|' + doc.slice(head)
  }

  it('removes a complete prefix, keeping its paragraph separate from other list items', () => {
    expect(editAtCaret('9. First\n10. |**Middle**\n11. Last')).toBe(
      '9. First\n\n|**Middle**\n\n10. Last',
    )
    expect(editAtCaret('1. |')).toBe('|')
    expect(editAtCaret('9. First\n10. |\n11. Last')).toBe(
      '9. First\n|\n10. Last',
    )
  })

  it.each([
    ['.', ')'],
    [')', '.'],
  ])(
    'keeps a blank row in the same numbered list when its %s marker is restored',
    (delimiter, independent) => {
      const following = `\n\n9${independent} Independent`
      const result = editAtCaret(
        `4${delimiter} First\n5${delimiter} |\n6${delimiter} Last${following}`,
      )
      expect(result).toBe(
        `4${delimiter} First\n|\n5${delimiter} Last${following}`,
      )
      const restored = result.replace('|', `5${delimiter} Middle`)
      const lists = markdownLanguage.parser
        .parse(restored)
        .topNode.getChildren('OrderedList')
      expect(lists.map((list) => list.getChildren('ListItem').length)).toEqual([
        3, 1,
      ])
    },
  )
  it('renumbers the affected list and adjusts continuation indentation across a digit boundary', () => {
    expect(
      editAtCaret(
        '8. |First\n9. Next\n10. Last\n    continued\n    - Child\n\n42) Unrelated',
      ),
    ).toBe(
      '|First\n\n8. Next\n9. Last\n   continued\n   - Child\n\n42) Unrelated',
    )
  })

  it('lifts an item one level and retains nested sibling ownership', () => {
    expect(
      editAtCaret('1. Parent\n   1. |Move\n      - Child\n   2. Stay\n2. Next'),
    ).toBe('1. Parent\n   1. Stay\n1. |Move\n   - Child\n2. Next')
  })

  it('keeps the current item’s continuation and nested list when removing the prefix', () => {
    expect(editAtCaret('1. |Hello\n   continued\n   8. Nested')).toBe(
      '|Hello\ncontinued\n\n8. Nested',
    )
    expect(editAtCaret('1. First\n2. |Middle\n   8. Child\n3. Last')).toBe(
      '1. First\n\n|Middle\n\n8. Child\n\n2) Last',
    )
  })

  it.each([
    ['-', '', '-'],
    ['*', '[ ] ', '*'],
    ['+', '[X] ', '+'],
    ['2.', '[x] ', '3.'],
  ])(
    'removes the %s prefix and a checkbox when present',
    (prefix, checkbox, following) => {
      expect(
        editAtCaret(
          `${prefix} Before\n${prefix} ${checkbox}|**Middle**\n${prefix} After`,
        ),
      ).toBe(`${prefix} Before\n\n|**Middle**\n\n${following} After`)
    },
  )

  it('outdents a checked task with its children and keeps other checkbox states', () => {
    expect(
      editAtCaret('- Parent\n  - [x] |Move\n    - Child\n  - [ ] Stay\n- Next'),
    ).toBe('- Parent\n  - [ ] Stay\n- [x] |Move\n  - Child\n- Next')
  })

  it('removes a blank task marker and leaves adjacent items separate', () => {
    expect(editAtCaret('- [x] First\n- [ ] |\n- [ ] Last')).toBe(
      '- [x] First\n|\n+ [ ] Last',
    )
    expect(editAtCaret('- |[x] mark in text', 'Delete')).toBe(
      '- |x] mark in text',
    )
  })

  it('leaves ordinary text deletion and forward Delete to the default keymap', () => {
    expect(editAtCaret('1. Al|pha')).toBe('1. A|pha')
    expect(editAtCaret('1. |Alpha', 'Delete')).toBe('1. |lpha')
  })
})

describe('replaceFilenameInText', () => {
  it('updates both the src filename and the alt text when the alt text matches the old filename', () => {
    const doc = '![old-name.png](/assets/old-name.png)'
    const result = replaceFilenameInText(doc, 'old-name.png', 'new-name.png')
    expect(result).toBe('![new-name.png](/assets/new-name.png)')
  })

  it('updates the src filename but preserves custom alt text that does not match the old filename', () => {
    const doc = '![a nice photo](/assets/old-name.png)'
    const result = replaceFilenameInText(doc, 'old-name.png', 'new-name.png')
    expect(result).toBe('![a nice photo](/assets/new-name.png)')
  })

  it('updates plain (non-image) markdown links the same way', () => {
    const doc = '[old-name.pdf](/assets/old-name.pdf)'
    const result = replaceFilenameInText(doc, 'old-name.pdf', 'new-name.pdf')
    expect(result).toBe('[new-name.pdf](/assets/new-name.pdf)')
  })

  it.each([
    ['legacy raw path', '![old (1).png](/assets/old (1).png)', 'old (1).png'],
    [
      'encoded path and escaped label',
      '![old \\[1\\].png](/assets/old%20%5B1%5D.png)',
      'old [1].png',
    ],
  ])('updates a filename with punctuation in a %s', (_name, doc, before) => {
    const result = replaceFilenameInText(doc, before, 'new (2).png')
    expect(result).toBe('![new (2).png](/assets/new%20%282%29.png)')
  })

  it('replaces every occurrence in the document', () => {
    const doc = [
      '![old-name.png](/assets/old-name.png)',
      'See also [old-name.png](/assets/old-name.png) below.',
    ].join('\n')
    const result = replaceFilenameInText(doc, 'old-name.png', 'new-name.png')
    expect(result).toBe(
      [
        '![new-name.png](/assets/new-name.png)',
        'See also [new-name.png](/assets/new-name.png) below.',
      ].join('\n'),
    )
  })

  it('does not match across multiple links on the same line', () => {
    const doc =
      '![foo.png](/assets/foo.png) and ![old-name.png](/assets/old-name.png)'
    const result = replaceFilenameInText(doc, 'old-name.png', 'new-name.png')
    expect(result).toBe(
      '![foo.png](/assets/foo.png) and ![new-name.png](/assets/new-name.png)',
    )
  })
})

function makeEditor(doc: string, anchor: number, head = anchor) {
  return new EditorView({
    state: EditorState.create({
      doc,
      selection: EditorSelection.single(anchor, head),
      extensions: [markdown({ base: markdownLanguage })],
    }),
  })
}

describe('source format history', () => {
  function withHistory(
    doc: string,
    anchor: number,
    check: (view: EditorView) => void,
  ) {
    vi.useFakeTimers({ toFake: ['Date'] })
    const view = new EditorView({
      state: EditorState.create({
        doc,
        selection: { anchor },
        extensions: [markdown({ base: markdownLanguage }), history()],
      }),
    })
    try {
      check(view)
    } finally {
      view.destroy()
      vi.useRealTimers()
    }
  }

  function type(view: EditorView, input: string) {
    const from = view.state.selection.main.head
    view.dispatch({
      changes: { from, insert: input },
      selection: { anchor: from + input.length },
      userEvent: 'input.type',
    })
  }

  it.each([
    [
      '- [x] First\n- [x] Target\n- [ ] Next',
      '- [x] First\n\nTarget\n\n- [ ] Next',
    ],
    ['- Parent\n  - [x] Target\n- Next', '- Parent\n- [x] Target\n- Next'],
  ])(
    'keeps list-format removal or outdent separate from immediate typing',
    (before, afterFormat) => {
      withHistory(before, before.indexOf('Target'), (view) => {
        expect(listBackspaceKeyBinding.run!(view)).toBe(true)
        expect(view.state.doc.toString()).toBe(afterFormat)
        type(view, 'X')
        const afterTyping = view.state.doc.toString()
        expect(afterTyping).toBe(afterFormat.replace('Target', 'XTarget'))
        expect(undo(view)).toBe(true)
        expect(view.state.doc.toString()).toBe(afterFormat)
        expect(undo(view)).toBe(true)
        expect(view.state.doc.toString()).toBe(before)
        expect(redo(view)).toBe(true)
        expect(view.state.doc.toString()).toBe(afterFormat)
        expect(redo(view)).toBe(true)
        expect(view.state.doc.toString()).toBe(afterTyping)
      })
    },
  )

  it('isolates a heading change from typing on both sides of the formatting operation', () => {
    withHistory('## Heading', 0, (view) => {
      type(view, '#')
      insertHeadingAtStart(view, 2)
      type(view, 'X')
      expect(view.state.doc.toString()).toBe('##X Heading')
      expect(undo(view)).toBe(true)
      expect(view.state.doc.toString()).toBe('## Heading')
      expect(undo(view)).toBe(true)
      expect(view.state.doc.toString()).toBe('### Heading')
      expect(undo(view)).toBe(true)
      expect(view.state.doc.toString()).toBe('## Heading')
    })
  })

  it('does not create an undo step for reapplying unchanged link or heading formatting', () => {
    withHistory('## [**Title**](/old "title")', 7, (view) => {
      insertHeadingAtStart(view, 2)
      expect(insertSourceLink(view, '**Title**', '/old')).toBe(true)
      expect(undoDepth(view.state)).toBe(0)
    })
  })

  it('keeps ordinary backward deletion and following input grouped', () => {
    withHistory('AB', 2, (view) => {
      const backspace = defaultKeymap.find(({ key }) => key === 'Backspace')
      expect(backspace?.run?.(view)).toBe(true)
      type(view, 'C')
      expect(view.state.doc.toString()).toBe('AC')
      expect(undo(view)).toBe(true)
      expect(view.state.doc.toString()).toBe('AB')
    })
  })
})

describe('source formatting', () => {
  it('changes an ATX heading level in place and keeps the caret in the same text', () => {
    const doc = '> ## 原标题 ##'
    const view = makeEditor(doc, doc.indexOf('标'))
    try {
      insertHeadingAtStart(view, 3)
      expect(view.state.doc.toString()).toBe('> ### 原标题 ##')
      expect(view.state.selection.main.head).toBe('> ### 原'.length)
    } finally {
      view.destroy()
    }
  })

  it.each([
    {
      source: '原标题\n===\n\n正文',
      anchor: 1,
      expected: '### 原标题\n\n正文',
      caret: 5,
    },
    {
      source: '原标题\n---\n正文',
      anchor: 5,
      expected: '### 原标题\n正文',
      caret: 7,
    },
    {
      source: '> 原标题 #\n> ===\n> 正文',
      anchor: 4,
      expected: '> ### 原标题 \\#\n> 正文',
      caret: 8,
    },
    {
      source: '标题一\n标题二\n-------\n\n正文',
      anchor: 10,
      expected: '### 标题一 标题二\n\n正文',
      caret: 11,
    },
  ])(
    'converts Setext title in $source without retaining its underline',
    ({ source, anchor, expected, caret }) => {
      const view = makeEditor(source, anchor)
      try {
        insertHeadingAtStart(view, 3)
        expect(view.state.doc.toString()).toBe(expected)
        expect(view.state.selection.main.head).toBe(caret)
      } finally {
        view.destroy()
      }
    },
  )

  it('keeps explicit line breaks when changing the level of a multiline Setext title', () => {
    const source = '标题一  \n标题二\n===\n\n正文'
    const view = makeEditor(source, 2)
    try {
      insertHeadingAtStart(view, 2)
      expect(view.state.doc.toString()).toBe('标题一  \n标题二\n---\n\n正文')
      expect(view.state.selection.main.head).toBe(2)
    } finally {
      view.destroy()
    }
  })

  it('starts an empty title with the caret after the heading marker', () => {
    const view = makeEditor('', 0)
    try {
      insertHeadingAtStart(view, 2)
      expect(view.state.doc.toString()).toBe('## ')
      expect(view.state.selection.main.head).toBe(3)
    } finally {
      view.destroy()
    }
  })

  it('keeps the list marker when making the item text a heading', () => {
    const view = makeEditor('- 列表项', 4)
    try {
      insertHeadingAtStart(view, 2)
      expect(view.state.doc.toString()).toBe('- ## 列表项')
    } finally {
      view.destroy()
    }
  })

  it.each([
    ['| Column |\n| --- |\n| Data |', 'Column'],
    ['| Column |\n| --- |\n| Data |', 'Data'],
    ['- [x] Task\n- [ ] Neighbor', 'Task'],
    ['> - [x] Quoted task', 'Quoted'],
  ])(
    'keeps the %s structure when the selected text cannot be a heading',
    (source, selection) => {
      const view = makeEditor(source, source.indexOf(selection) + 1)
      try {
        insertHeadingAtStart(view, 2)
        expect(view.state.doc.toString()).toBe(source)
      } finally {
        view.destroy()
      }
    },
  )

  it('keeps an indented heading in its existing list item', () => {
    const source = '100. First\n     Heading\n101. Next'
    const view = makeEditor(source, source.indexOf('Heading'))
    try {
      insertHeadingAtStart(view, 2)
      expect(view.state.doc.toString()).toBe(
        '100. First\n     ## Heading\n101. Next',
      )
    } finally {
      view.destroy()
    }
  })

  it('leaves a lazy list continuation intact when a heading would split the list', () => {
    const source = '100. First\nHeading\n101. Next'
    const view = makeEditor(source, source.indexOf('Heading'))
    try {
      insertHeadingAtStart(view, 2)
      expect(view.state.doc.toString()).toBe(source)
    } finally {
      view.destroy()
    }
  })

  it('keeps an empty list marker when starting a heading', () => {
    const view = makeEditor('1.\n2. Next', 2)
    try {
      insertHeadingAtStart(view, 2)
      expect(view.state.doc.toString()).toBe('1. ## \n2. Next')
    } finally {
      view.destroy()
    }
  })

  it.each([
    ['=r=完成==', '=r=完成==', '完成'],
    ['以前 =r=完成== 以后', '完成', '以前 完成 以后'],
    ['==完成==', '完成', '完成'],
    ['=r=**完成**==', '**完成**', '**完成**'],
  ])('toggles complete highlights in %s', (source, selection, expected) => {
    const anchor = source.indexOf(selection)
    const view = makeEditor(source, anchor, anchor + selection.length)
    try {
      insertWrappedText(view, '==')
      expect(view.state.doc.toString()).toBe(expected)
    } finally {
      view.destroy()
    }
  })

  it('does not strip malformed highlight delimiters', () => {
    const source = '=r= 完成=='
    const view = makeEditor(source, 0, source.length)
    try {
      insertWrappedText(view, '==')
      expect(view.state.doc.toString()).toContain(source)
    } finally {
      view.destroy()
    }
  })

  it('uses valid emphasis inside a Chinese sentence and keeps the selected text', () => {
    const view = makeEditor('请核对资料', 1, 3)
    try {
      insertWrappedText(view, '*')
      const doc = view.state.doc.toString()
      expect(doc).toBe('请*核对*资料')
      expect(
        markdownLanguage.parser
          .parse(doc)
          .topNode.firstChild?.getChild('Emphasis'),
      ).toBeTruthy()
      const { from, to } = view.state.selection.main
      expect(view.state.sliceDoc(from, to)).toBe('核对')
      insertWrappedText(view, '*')
      expect(view.state.doc.toString()).toBe('请核对资料')
    } finally {
      view.destroy()
    }
  })

  it.each([
    ['**', 'StrongEmphasis', '申请报销，后继续', '报销，'],
    ['*', 'Emphasis', '申请报销，后继续', '报销，'],
    ['~~', 'Strikethrough', '申请报销，后继续', '报销，'],
    ['**', 'StrongEmphasis', '申请（报销）后继续', '（报销）'],
    ['**', 'StrongEmphasis', '申请（报销）后继续', '（报销'],
    ['*', 'Emphasis', '甲(AB)乙', '(AB)'],
    ['**', 'StrongEmphasis', '甲（字）𠮷', '（字）'],
  ])(
    'formats punctuation in %s and restores the exact source in %s / %s',
    (marker, node, source, selection) => {
      const start = source.indexOf(selection)
      const view = makeEditor(source, start + selection.length, start)
      try {
        insertWrappedText(view, marker)
        const { from, to, head } = view.state.selection.main
        expect(head).toBe(from)
        expect(view.state.sliceDoc(from, to)).toBe(selection)
        const mark = markdownLanguage.parser
          .parse(view.state.doc.toString())
          .topNode.firstChild?.getChild(node)
        expect(mark?.firstChild?.to).toBe(from)
        expect(mark?.lastChild?.from).toBe(to)
        insertWrappedText(view, marker)
        expect(view.state.doc.toString()).toBe(source)
        expect(view.state.selection.main.head).toBe(start)
        expect(view.state.selection.main.anchor).toBe(start + selection.length)
      } finally {
        view.destroy()
      }
    },
  )

  it.each([
    ['**申请报销流程**', '报销', '**申请**报销**流程**'],
    ['__申请报销流程__', '报销', '**申请**报销**流程**'],
    ['**open selected files**', 'selected', '**open** selected **files**'],
    ['**申请报销流程**', '申请', '申请**报销流程**'],
    ['**申请报销流程**', '流程', '**申请报销**流程'],
    ['**申请**报销**流程**', '报销', '**申请报销流程**'],
    [
      '甲&#x8BF7;**（报销）**&#x540E;乙',
      '（报销）',
      '甲&#x8BF7;（报销）&#x540E;乙',
    ],
  ])(
    'splits or joins strong emphasis without stacking markers in %s',
    (source, selection, expected) => {
      const start = source.indexOf(selection)
      const view = makeEditor(source, start, start + selection.length)
      try {
        insertWrappedText(view, '**')
        expect(view.state.doc.toString()).toBe(expected)
        const { from, to } = view.state.selection.main
        expect(view.state.sliceDoc(from, to)).toBe(selection)
        insertWrappedText(view, '**')
        expect(view.state.doc.toString()).toBe(source)
      } finally {
        view.destroy()
      }
    },
  )

  it.each([
    ['甲`报销`乙', '报销'],
    ['甲`报销`乙', '报'],
    ['[报销](/example)', 'example'],
    ['[报销](/example)', '/example'],
    ['```js\nconst x = 1\n```', 'const'],
  ])('leaves literal content intact in %s', (source, selection) => {
    const start = source.indexOf(selection)
    const view = makeEditor(source, start, start + selection.length)
    try {
      for (const mark of ['**', '*', '~~', '==']) {
        insertWrappedText(view, mark)
        expect(view.state.doc.toString()).toBe(source)
      }
    } finally {
      view.destroy()
    }
  })

  it('still removes existing underscore italics', () => {
    const view = makeEditor('_保留文字_', 1, 5)
    try {
      insertWrappedText(view, '*')
      expect(view.state.doc.toString()).toBe('保留文字')
    } finally {
      view.destroy()
    }
  })

  it('formats separate paragraphs and leaves a selected list marker intact', () => {
    const doc = '第一段\n\n第二段\n\n- 列表项'
    const view = makeEditor(doc, 0, doc.length)
    try {
      insertWrappedText(view, '**')
      expect(view.state.doc.toString()).toBe(
        '**第一段**\n\n**第二段**\n\n- **列表项**',
      )
      insertWrappedText(view, '**')
      expect(view.state.doc.toString()).toBe(doc)
    } finally {
      view.destroy()
    }
  })

  it('places a table in its own block and keeps text on both sides', () => {
    const view = makeEditor('前文后文', 2)
    try {
      insertMarkdownBlock(view, '| 列 |\n|---|\n| 值 |')
      const doc = view.state.doc.toString()
      expect(doc).toBe('前文\n\n| 列 |\n|---|\n| 值 |\n\n后文')
      expect(
        markdownLanguage.parser.parse(doc).topNode.getChild('Table'),
      ).toBeTruthy()
    } finally {
      view.destroy()
    }
  })

  it.each([
    ['Before [Linked](/reference) after', 'Linked'],
    ['Before **Bold** after', 'Bold'],
    ['Before ![Image](/asset) after', 'Image'],
    ['| Column |\n| --- |\n| Data |', 'Column'],
    ['- First\n- Next', 'First'],
    ['```txt\nExisting code\n```', 'Existing code'],
  ])(
    'leaves %s intact when selection cuts a Markdown structure',
    (source, selection) => {
      const anchor = source.indexOf(selection)
      const view = makeEditor(source, anchor, anchor + selection.length)
      try {
        insertCodeBlock(view)
        expect(view.state.doc.toString()).toBe(source)
      } finally {
        view.destroy()
      }
    },
  )

  it.each(['**Reference**', '[**Reference**](/old "title")'])(
    'preserves label formatting and title when replacing the selected link %s',
    (selection) => {
      const source = 'Before [**Reference**](/old "title") after'
      const anchor = source.indexOf(selection)
      const view = makeEditor(source, anchor, anchor + selection.length)
      try {
        const text = getSourceLinkText(view.state)
        expect(text).toBe('**Reference**')
        expect(insertSourceLink(view, text, '/new(2)')).toBe(true)
        expect(view.state.doc.toString()).toBe(
          'Before [**Reference**](/new\\(2\\) "title") after',
        )
      } finally {
        view.destroy()
      }
    },
  )

  it.each(['**Reference**', '***Reference***', '~~Reference~~'])(
    'keeps the formatting when only the complete visible label is selected inside %s',
    (label) => {
      const source = `[${label}](/old "title")`
      const anchor = source.indexOf('Reference')
      const view = makeEditor(source, anchor, anchor + 'Reference'.length)
      try {
        expect(getSourceLinkText(view.state)).toBe('Reference')
        expect(insertSourceLink(view, 'Reference', '/new')).toBe(true)
        expect(view.state.doc.toString()).toBe(`[${label}](/new "title")`)
      } finally {
        view.destroy()
      }
    },
  )

  it('leaves a partial formatted label intact', () => {
    const source = '[**Full label**](/old)'
    const view = makeEditor(source, 3, 7)
    try {
      expect(insertSourceLink(view, 'Full', '/new')).toBe(false)
      expect(view.state.doc.toString()).toBe(source)
    } finally {
      view.destroy()
    }
  })

  it('changes an existing link label without nesting another link', () => {
    const source = '[Old label](/old "title")'
    const view = makeEditor(source, 1, source.indexOf(']'))
    try {
      expect(insertSourceLink(view, 'New label', '/new')).toBe(true)
      expect(view.state.doc.toString()).toBe('[New label](/new "title")')
    } finally {
      view.destroy()
    }
  })

  it('leaves partial selections and their link intact', () => {
    const source = '[Old label](/old)'
    const view = makeEditor(source, 1, 4)
    try {
      expect(insertSourceLink(view, 'Old', '/new')).toBe(false)
      expect(view.state.doc.toString()).toBe(source)
    } finally {
      view.destroy()
    }
  })

  it('uses a wider fence when a selected code sample contains backticks', () => {
    const doc = '前文a ``` b后文'
    const view = makeEditor(doc, 2, doc.length - 2)
    try {
      insertCodeBlock(view)
      expect(view.state.doc.toString()).toBe(
        '前文\n\n````\na ``` b\n````\n\n后文',
      )
      expect(
        markdownLanguage.parser
          .parse(view.state.doc.toString())
          .topNode.getChild('FencedCode'),
      ).toBeTruthy()
    } finally {
      view.destroy()
    }
  })
})
