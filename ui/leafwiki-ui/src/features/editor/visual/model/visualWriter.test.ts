import type { Node } from 'prosemirror-model'
import { EditorState, TextSelection } from 'prosemirror-state'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createVisualDraftWriter,
  readVisualDraft,
  VisualMarkdownError,
  visualSchema,
  writeVisualDraft,
} from './index'
import { actions } from '../visualCommands'
import * as parser from './readMarkdown'

afterEach(() => {
  vi.restoreAllMocks()
})

function session(markdown: string) {
  const draft = readVisualDraft(markdown)
  const write = createVisualDraftWriter(draft)
  const parse = vi.spyOn(parser, 'readMarkdown')
  return {
    doc: draft.doc,
    check(doc: Node, paragraph?: string) {
      const expected = writeVisualDraft(draft, doc)
      parse.mockClear()
      expect(write(doc)).toBe(expected)
      if (paragraph) {
        expect(parse.mock.calls.map(([source]) => source)).toEqual([paragraph])
      } else if (expected !== markdown) {
        expect(parse.mock.calls.map(([source]) => source)).toContain(expected)
      }
      return expected
    },
    reject(doc: Node, reason: VisualMarkdownError['reason']) {
      const error = new VisualMarkdownError(reason)
      expect(() => writeVisualDraft(draft, doc)).toThrow(error)
      expect(() => write(doc)).toThrow(error)
    },
  }
}

function replace(doc: Node, text: string, next: string) {
  let from = -1
  doc.descendants((node, pos) => {
    if (node.text === text) from = pos
  })
  expect(from).toBeGreaterThan(0)
  return EditorState.create({ doc }).tr.insertText(
    next,
    from,
    from + text.length,
  ).doc
}

describe('incremental visual draft writer', () => {
  it.each(['\n', '\r\n'])(
    'checks only split or joined prose and keeps later ranges valid with %j',
    (newline) => {
      const gap = newline.repeat(2)
      const original = [
        '## 标题',
        '核对记录',
        '结语',
        '[原稿][a]',
        '[a]: /guide',
      ].join(gap)
      const { doc, check } = session(original)
      const edited = replace(doc, '核对记录', '核对记录原始值')
      check(edited, '核对记录原始值')
      const pos = edited.firstChild!.nodeSize + 1 + '核对记录'.length
      const split = EditorState.create({ doc: edited }).tr.split(pos).doc
      expect(check(split, '核对记录' + gap + '原始值')).toBe(
        original.replace('核对记录', '核对记录' + gap + '原始值'),
      )
      const tail = replace(split, '结语', '结尾')
      check(tail, '结尾')
      const right = replace(tail, '原始值', '最新值')
      check(right, '最新值')
      const joined = EditorState.create({ doc: right }).tr.join(pos + 1).doc
      check(joined, '核对记录最新值')
      expect(check(replace(joined, '结尾', '完成'), '完成')).toBe(
        original.replace('核对记录', '核对记录最新值').replace('结语', '完成'),
      )
    },
  )

  it('checks the first words typed after Enter at the end of a paragraph locally', () => {
    const { doc, check } = session('正文\n\n尾注')
    const split = EditorState.create({ doc }).tr.split(3).doc
    expect(check(split)).toBe('正文\n\n尾注')
    const typed = EditorState.create({ doc: split }).tr.insertText(
      '继续',
      5,
    ).doc
    expect(check(typed, '正文\n\n继续')).toBe('正文\n\n继续\n\n尾注')
    check(replace(typed, '尾注', '更新'), '更新')
  })

  it('validates marked paragraphs and multiple changed regions in the full document', () => {
    const { doc, check } = session('首段\n\n**核对记录**\n\n末段')
    const split = EditorState.create({ doc }).tr.split(
      doc.firstChild!.nodeSize + 3,
    ).doc
    check(split)
    check(replace(doc, '末段', '末段已改'))
  })

  it.each(['\n', '\r\n'])(
    'rechecks only changed lines after offsets grow and shrink with %j',
    (newline) => {
      const gap = newline.repeat(2)
      const { doc, check } = session(['开头', '正文', '结语'].join(gap))
      const first = replace(doc, '开头', '十二月采购 𠮷')
      check(first, '十二月采购 𠮷')
      const middle = replace(first, '正文', '共计 280 元')
      check(middle, '共计 280 元')
      const shorter = replace(middle, '十二月采购 𠮷', '花')
      check(shorter, '花')
      const last = replace(shorter, '结语', '待核对')
      expect(check(last, '待核对')).toBe(
        ['花', '共计 280 元', '待核对'].join(gap),
      )
    },
  )

  it('rechecks references in context and recovers after a rejected deletion', () => {
    const definition = "[GUIDE]:  </assets/1/user guide.pdf> '下载'"
    const original = '正文\n\n参阅 [手册][ Guide ]\n\n结语\n\n' + definition
    const { doc, check, reject } = session(original)
    const first = replace(doc, '正文', '采购记录')
    check(first, '采购记录')
    const linked = replace(first, '参阅 ', '详见 ')
    expect(check(linked)).toBe(
      original.replace('正文', '采购记录').replace('参阅', '详见'),
    )
    const reference = linked.lastChild!
    expect(reference.attrs.kind).toBe('reference')
    reject(
      linked.copy(
        linked.content.cut(0, linked.content.size - reference.nodeSize),
      ),
      'protected',
    )
    expect(check(replace(linked, '结语', '已确认'), '已确认')).toContain(
      definition,
    )
  })

  it.each(['&#61;&#61;正文&#61;&#61;', '\\=\\=正文\\=\\='])(
    'rejects a highlight that changes how another line parses %j',
    (escaped) => {
      const { doc, check, reject } = session('标题\n\n' + escaped)
      const highlighted = readVisualDraft('标题==比较==').doc.child(0)
      reject(
        doc.copy(doc.content.replaceChild(0, highlighted)),
        'unrepresentable',
      )
      expect(check(replace(doc, '标题', '新标题'), '新标题')).toBe(
        '新标题\n\n' + escaped,
      )
    },
  )

  it('uses full validation for structural or simultaneous edits, then resumes local checks', () => {
    const { doc, check } = session('标题\n\n正文')
    const heading = visualSchema.nodes.heading.create(
      { level: 2 },
      doc.child(0).content,
    )
    const changed = doc.copy(doc.content.replaceChild(0, heading))
    expect(check(changed)).toBe('## 标题\n\n正文')
    const added = changed.copy(
      changed.content.addToEnd(
        visualSchema.nodes.paragraph.create(null, visualSchema.text('尾注')),
      ),
    )
    check(added)
    const both = replace(replace(added, '正文', '正文更新'), '尾注', '尾注更新')
    check(both)
    check(replace(both, '尾注更新', '确认'), '确认')
  })

  it('restores imported bytes on undo and validates edits on a new branch', () => {
    const original = '_原样_\r\n\r\n甲\r\n\r\n乙'
    const { doc, check } = session(original)
    const first = replace(doc, '甲', '第一笔')
    const second = replace(first, '乙', '第二笔')
    check(first, '第一笔')
    check(second, '第二笔')
    check(first, '乙')
    expect(check(doc)).toBe(original)
    expect(check(replace(doc, '乙', '新结论'), '新结论')).toBe(
      original.replace('乙', '新结论'),
    )
  })
})

describe('overlapping Markdown styles', () => {
  it('retains adjacent pasted emphasis and bold next to Chinese punctuation', () => {
    const { doc } = readVisualDraft('申请**报销，**_后续_&#x6e05;单')
    expect(doc.textContent).toBe('申请报销，后续清单')
    const written = writeVisualDraft(readVisualDraft(''), doc)
    expect(readVisualDraft(written).doc.eq(doc)).toBe(true)
  })

  it.each([
    '**采购合同**',
    '*复核，单*',
    '~~采购合同~~',
    '==A B3==',
    '[复核，单](/guide "说明")',
    '`采购合同`',
    '**~~采购合同~~**',
    '[**复核，单**](/guide "说明")',
    '<span style="color: #cc00ff">采购合同</span>',
  ])(
    'preserves the intended marks when formatting any range in %s',
    (fragment) => {
      const draft = readVisualDraft('前' + fragment + '后')
      const { doc } = draft
      expect(doc.textContent).toHaveLength(6)
      for (const action of [
        'bold',
        'italic',
        'strikethrough',
        'inlineCode',
      ] as const) {
        for (let from = 1; from <= 6; from++)
          for (let to = from + 1; to <= 7; to++) {
            const state = EditorState.create({
              doc,
              selection: TextSelection.create(doc, from, to),
            })
            const accepted = actions[action]!(state, ({ doc: next }) => {
              const markdown = writeVisualDraft(draft, next)
              expect(
                readVisualDraft(markdown).doc.eq(next),
                action + ' at ' + from + '..' + to + ' in ' + markdown,
              ).toBe(true)
            })
            expect(accepted).toBe(true)
          }
      }
    },
  )
})
