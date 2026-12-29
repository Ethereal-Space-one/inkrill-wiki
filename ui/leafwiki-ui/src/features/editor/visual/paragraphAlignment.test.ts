import { history, redo, undo } from 'prosemirror-history'
import {
  AllSelection,
  EditorState,
  TextSelection,
  type Command,
} from 'prosemirror-state'
import { EditorView } from 'prosemirror-view'
import { describe, it, expect } from 'vitest'
import { clearInlineStyles } from '../../collaboration/inlineCommandActions'
import { livePaste } from '../../collaboration/livePaste'
import { sameProtectedBlocks } from '../../collaboration/protectedMarkdown'
import { readVisualDraft, visualSchema, writeVisualDraft } from './model'
import { alignParagraphs, canAlign, readAlignment } from './paragraphAlignment'
import { actions } from './visualCommands'
import { visualFormatState } from './visualFormatState'

function open(markdown: string, from = 1, to = from) {
  const draft = readVisualDraft(markdown)
  const { doc } = draft
  const state = EditorState.create({
    doc,
    selection: new TextSelection(doc.resolve(from), doc.resolve(to)),
    plugins: [history()],
  })
  const save = (next: EditorState) => writeVisualDraft(draft, next.doc)
  return { state, save }
}

function apply(state: EditorState, cmd: Command) {
  let next: EditorState | undefined
  expect(
    cmd(state, (tr) => {
      next = state.apply(tr)
    }),
  ).toBe(true)
  expect(next).toBeDefined()
  return next!
}

describe('paragraph alignment', () => {
  it('preserves the alignment of a single pasted paragraph without interrupting inline pastes', () => {
    const paste = (source: string) => {
      const { state } = open('')
      const data = {
        getData: (type: string) => (type === 'text/plain' ? source : ''),
        types: ['text/plain'],
      } as unknown as DataTransfer
      const tr = livePaste(state, data, false, true)
      if (!tr || !('doc' in tr)) throw new Error('No paste transaction')
      return tr.doc
    }
    const doc = paste('对齐\n<!-- inkrill:align=center -->')
    expect(doc.textContent).toBe('对齐')
    expect(doc.firstChild?.attrs.align).toBe('center')
    expect(
      paste('<u>文字</u>').firstChild?.firstChild?.marks[0].type.name,
    ).toBe('underline')
  })

  it.each(['center', 'right'] as const)(
    'aligns a top-level title to %s without changing the body or its protected source',
    (dir) => {
      const source = '# 我的项目\r\n\r\n__正文__\r\n\r\n$$\r\nx\r\n$$\r\n'
      const { state, save } = open(source)
      expect(canAlign(state)).toBe(true)
      expect(readAlignment(state)).toBe('left')
      const next = apply(state, alignParagraphs(dir))
      const aligned = save(next)
      expect(aligned).toBe(
        source.replace(
          '我的项目',
          '我的项目\r\n<!-- inkrill:align=' + dir + ' -->',
        ),
      )
      expect(sameProtectedBlocks(source, aligned)).toBe(true)
      const reopened = open(aligned)
      expect(readAlignment(reopened.state)).toBe(dir)
      expect(reopened.state.doc.firstChild?.attrs.level).toBe(1)
      expect(reopened.state.doc.firstChild?.textContent).toBe('我的项目')
      expect(
        reopened.save(apply(reopened.state, alignParagraphs('left'))),
      ).toBe(source)
      const undone = apply(next, undo)
      expect(save(undone)).toBe(source)
      expect(save(apply(undone, redo))).toBe(aligned)
    },
  )
  it('aligns a reverse selection once, retaining legacy heading and emphasis spelling and skipping the next paragraph', () => {
    const source = '甲\n===\n\n__乙__\n\n丙'
    const { state, save } = open(source, 7, 1)
    const result = apply(state, alignParagraphs('center'))
    expect(result.selection.anchor).toBe(7)
    expect(result.selection.head).toBe(1)
    expect(save(result)).toBe(
      '甲\n===\n<!-- inkrill:align=center -->\n\n__乙__\n<!-- inkrill:align=center -->\n\n丙',
    )
    expect(save(apply(result, undo))).toBe(source)
    const all = result.apply(
      result.tr.setSelection(new AllSelection(result.doc)),
    )
    expect(readAlignment(all)).toBeNull()
    expect(readAlignment(apply(all, alignParagraphs('right')))).toBe('right')
  })
  it('preserves pending typing marks and alignment through editing and a heading round trip', () => {
    const { state, save } = open('正文', 3)
    const pending = apply(state, actions.underline!)
    const aligned = apply(pending, alignParagraphs('right'))
    expect(visualFormatState(aligned).pressed.underline).toBe(true)
    expect(alignParagraphs('right')(aligned)).toBe(false)
    const typed = aligned.apply(aligned.tr.insertText('补充'))
    expect(save(typed)).toBe('正文<u>补充</u>\n<!-- inkrill:align=right -->')
    const title = apply(typed, actions.heading2!)
    expect(readAlignment(title)).toBe('right')
    expect(save(title)).toBe('## 正文<u>补充</u>\n<!-- inkrill:align=right -->')
    expect(save(apply(title, actions.heading2!))).toBe(save(typed))
  })
  it.each([
    '- 任务',
    '> 引用',
    '~~~\n代码\n~~~',
    '| A | B |\n|---|---|\n| C | D |',
    '---',
    '$$\nx\n$$',
  ])('refuses an entire mixed selection containing %s', (part) => {
    const { doc } = readVisualDraft('正文\n\n' + part)
    const state = EditorState.create({ doc, selection: new AllSelection(doc) })
    expect(canAlign(state)).toBe(false)
    expect(alignParagraphs('center')(state)).toBe(false)
    expect(readAlignment(state)).toBeNull()
  })
  it('preserves alignment when lifting a quote and after wrapping again', () => {
    const { state, save } = open('正文\n<!-- inkrill:align=right -->')
    const quoted = apply(state, actions.quote!)
    expect(canAlign(quoted)).toBe(false)
    const stored = save(quoted)
    expect(stored).toBe('> 正文\n> <!-- inkrill:align=right -->')
    expect(readVisualDraft(stored).doc.eq(quoted.doc)).toBe(true)
    expect(save(apply(quoted, actions.quote!))).toBe(save(state))
  })
  it.each(['bulletList', 'orderedList', 'taskList'] as const)(
    'retains alignment through wrapping and unwrapping a %s',
    (format) => {
      const { state, save } = open('正文\n<!-- inkrill:align=right -->')
      const wrapped = apply(state, actions[format]!)
      expect(canAlign(wrapped)).toBe(false)
      const stored = save(wrapped)
      expect(readVisualDraft(stored).doc.eq(wrapped.doc)).toBe(true)
      expect(save(apply(wrapped, actions[format]!))).toBe(save(state))
    },
  )
  it('keeps distinct alignments when converting multiple paragraphs to headings', () => {
    const source =
      '左\n\n中\n<!-- inkrill:align=center -->\n\n右\n<!-- inkrill:align=right -->'
    const { state, save } = open(source, 1, 8)
    const headings = apply(state, actions.heading2!)
    expect(readVisualDraft(save(headings)).doc.eq(headings.doc)).toBe(true)
    expect(save(apply(headings, actions.paragraph!))).toBe(source)
  })
  it.each([
    '<!-- inkrill:align=left -->',
    '<!-- inkrill:align=center;color:red -->',
    '<!-- inkrill:align=right -->\n\n嵌套',
  ])(
    'treats unrelated or separated metadata as protected source: %s',
    (marker) => {
      const source = '正文\n' + (marker.endsWith('嵌套') ? '\n' : '') + marker
      const { doc } = readVisualDraft(source)
      expect(doc.firstChild?.attrs.align).toBeNull()
      expect(doc.child(1).type).toBe(visualSchema.nodes.protected_block)
    },
  )
})

describe('underlined inline text', () => {
  it.each([
    '[**加粗**](/guide)',
    '<span style="color: #245acc">文字</span>',
    '[**<span style="color: #245acc">文字</span>**](/guide)',
    '~~文字~~',
    '`文字`',
    '==文字==',
  ])('round-trips and toggles underlining together with %s', (source) => {
    const { state, save } = open(source, 3, 1)
    const marked = apply(state, actions.underline!)
    const stored = save(marked)
    expect(stored).toContain('<u>')
    const reopened = open(stored, 3, 1)
    expect(reopened.state.doc.eq(marked.doc)).toBe(true)
    expect(visualFormatState(reopened.state).pressed.underline).toBe(true)
    expect(save(apply(marked, actions.underline!))).toBe(source)
    expect(save(apply(marked, undo))).toBe(source)
  })
  it('clears underlining but keeps the link and paragraph alignment', () => {
    const { state, save } = open(
      '[<u>链接</u>](/target)\n<!-- inkrill:align=right -->',
      1,
      3,
    )
    const view = new EditorView(document.body, { state })
    try {
      expect(view.dom.querySelector('p')?.style.textAlign).toBe('right')
      expect(view.dom.querySelector('u')).toHaveTextContent('链接')
      expect(clearInlineStyles(view)).toBe(true)
      expect(save(view.state)).toBe(
        '[链接](/target)\n<!-- inkrill:align=right -->',
      )
    } finally {
      view.destroy()
    }
  })
  it('distinguishes mixed formatting and fills a partial selection before clearing it', () => {
    const { state, save } = open('甲<u>乙</u>丙', 1, 4)
    expect(visualFormatState(state).pressed.underline).toBe('mixed')
    const uniform = apply(state, actions.underline!)
    expect(save(uniform)).toBe('<u>甲乙丙</u>')
    expect(save(apply(uniform, actions.underline!))).toBe('甲乙丙')
  })
  it.each([
    '<u onclick="bad()">文字</u>',
    '<u>未闭合',
    '<u></u>',
    '<u>甲</span>',
  ])('does not silently adopt unknown HTML from %s', (source) => {
    const { doc } = readVisualDraft(source)
    expect(doc.firstChild?.type).toBe(visualSchema.nodes.protected_block)
  })
})
