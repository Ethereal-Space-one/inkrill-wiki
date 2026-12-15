import { EditorState, TextSelection } from 'prosemirror-state'
import { readVisualDraft, writeVisualDraft, visualSchema } from './model'
import { preserveInlineInput } from './visualInlineInput'

function edit(
  markdown: string,
  selected: string,
  text: string,
  perKey = false,
) {
  const draft = readVisualDraft(markdown)
  const from = 1 + draft.doc.firstChild!.textContent.indexOf(selected)
  const selection = TextSelection.create(
    draft.doc,
    from,
    from + selected.length,
  )
  let state = EditorState.create({ doc: draft.doc, selection })
  let source = markdown
  for (const key of perKey ? text : [text]) {
    const tr = state.tr.insertText(key)
    preserveInlineInput(state, tr)
    state = state.apply(tr)
    source = writeVisualDraft(draft, state.doc)
  }
  return source
}

describe('inline replacement', () => {
  it.each([
    ['前[旧稿](#note)后', '前[新文](#note)后'],
    [
      '前[旧稿][doc]后\n\n[doc]: /guide "说明"',
      '前[新文][doc]后\n\n[doc]: /guide "说明"',
    ],
    ['前==**旧稿**==后', '前==**新文**==后'],
    [
      '前[旧稿](<https://example.org/a b> "title")后',
      '前[新文](<https://example.org/a b> "title")后',
    ],
  ])('retains only the shared inline marks in %s', (before, after) => {
    expect(edit(before, '旧稿', '新文')).toBe(after)
  })
  it.each([
    ['<old@example.org>', 'old@example.org', 'new@example.org'],
    ['<https://old.org>', 'https://old.org', 'https://new.org'],
  ])(
    'keeps a retyped address and target together for %s',
    (original, old, next) => {
      expect(edit(original, old, next, true)).toBe('<' + next + '>')
    },
  )
  it('preserves explicitly different destinations and titled links', () => {
    const next = 'https://new.org'
    expect(edit('[old](https://original.org)', 'old', next, true)).toBe(
      '[https://new.org](https://original.org)',
    )
    expect(
      edit('[https://old.org](https://old.org "title")', 'old', 'new', true),
    ).toBe('[https://new.org](https://old.org "title")')
  })
  it('does not extend a removed mark across surrounding text', () => {
    expect(edit('前==旧稿==后', '旧稿后', '新文')).toBe('前新文')
    expect(edit('前[旧稿](/docs)后', '旧稿', '')).toBe('前后')
  })
  it('retains pasted spaces outside highlight boundaries and inside a run', () => {
    expect(edit('前=r=旧稿==后', '旧稿', ' 新文 ')).toBe('前 =r=新文== 后')
    expect(edit('前==旧稿==后', '旧稿', ' ')).toBe('前 后')
    expect(edit('前==甲旧稿乙==后', '旧稿', ' 新文 ')).toBe(
      '前==甲 新文 乙==后',
    )
  })
  it('keeps the target of an explicitly pasted link', () => {
    const draft = readVisualDraft('前[旧稿](/docs)后')
    const selection = TextSelection.create(draft.doc, 2, 4)
    const state = EditorState.create({ doc: draft.doc, selection })
    const mark = visualSchema.marks.link.create({ href: '/new' })
    const tr = state.tr
      .replaceSelectionWith(visualSchema.text('新文', [mark]), false)
      .setMeta('paste', true)
      .setMeta('uiEvent', 'paste')
    preserveInlineInput(state, tr)
    expect(writeVisualDraft(draft, tr.doc)).toBe('前[新文](/new)后')
  })
})
