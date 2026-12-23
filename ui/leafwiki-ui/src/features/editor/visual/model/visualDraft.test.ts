import { fromMarkdown } from 'mdast-util-from-markdown'
import { normalizeTextColor } from '@/lib/markdownTextColor'
import { EditorState } from 'prosemirror-state'
import { describe, expect, it } from 'vitest'
import {
  getProtectedBlockPreview,
  getProtectedBlockRange,
  readVisualDraft,
  VisualMarkdownError,
  visualSchema,
  writeVisualDraft,
} from './index'

function replaceText(md: string, oldText: string, replacement: string) {
  const draft = readVisualDraft(md)
  let from = -1
  draft.doc.descendants((node, pos) => {
    if (node.text === oldText) from = pos
  })
  expect(from).toBeGreaterThan(0)
  const { tr } = EditorState.create({ doc: draft.doc })
  return writeVisualDraft(
    draft,
    tr.insertText(replacement, from, from + oldText.length).doc,
  )
}

function resizeColumn(markdown: string, column: number, width: number | null) {
  const draft = readVisualDraft(markdown)
  const tr = EditorState.create({ doc: draft.doc }).tr
  draft.doc.descendants((node, position, _parent, index) => {
    if (['table_header', 'table_cell'].includes(node.type.name)) {
      if (index === column) {
        tr.setNodeMarkup(position, null, {
          ...node.attrs,
          colwidth: width === null ? null : [width],
        })
      }
      return false
    }
  })
  return writeVisualDraft(draft, tr.doc)
}

describe('visual Markdown draft', () => {
  it.each(['#abc', ' AAbbCc ', '#AABBCC'])(
    'normalizes %j to six lowercase hex digits',
    (value) => {
      expect(normalizeTextColor(value)).toBe('#aabbcc')
    },
  )

  it.each(['red', 'rgb(0, 0, 0)', '#00112233', '#12345', '#abc; color: red'])(
    'rejects unsupported color %j',
    (value) => {
      expect(normalizeTextColor(value)).toBeNull()
    },
  )

  it('reads color spans alongside links, bold, highlights and inline code', () => {
    const markdown =
      'Before [<span style="color:#AbC;">**bold** and =r=mark== `code`</span>](/manual) after.'
    const draft = readVisualDraft(markdown)
    expect(draft.doc.firstChild?.type.name).toBe('paragraph')
    const marks = visualSchema.marks
    const runs = draft.doc.firstChild!.children
    for (const run of runs.slice(1, -1)) {
      expect(marks.link.isInSet(run.marks)?.attrs.href).toBe('/manual')
      expect(marks.text_color.isInSet(run.marks)?.attrs.color).toBe('#aabbcc')
    }
    expect(
      marks.strong.isInSet(runs.find((run) => run.text === 'bold')!.marks),
    ).toBeDefined()
    expect(
      marks.highlight.isInSet(runs.find((run) => run.text === 'mark')!.marks),
    ).toBeDefined()
    expect(
      marks.code.isInSet(runs.find((run) => run.text === 'code')!.marks),
    ).toBeDefined()
    expect(writeVisualDraft(draft, draft.doc)).toBe(markdown)
  })

  it('writes color inside link labels and preserves other marks through Markdown', () => {
    const draft = readVisualDraft(
      '=r=Across [**linked**](/manual) `code` after==',
    )
    const tr = EditorState.create({ doc: draft.doc }).tr
    const color = visualSchema.marks.text_color.create({ color: '#aabbcc' })
    const text = ['Across ', 'linked', 'code']
    draft.doc.descendants((node, pos) => {
      if (node.isText && text.includes(node.text!)) {
        tr.addMark(pos, pos + node.nodeSize, color)
      }
    })
    const saved = writeVisualDraft(draft, tr.doc)
    expect(saved).toContain(
      '[<span style="color: #aabbcc">**linked**</span>](/manual)',
    )
    expect(saved).toContain('<span style="color: #aabbcc">`code`</span>')
    expect(readVisualDraft(saved).doc.eq(tr.doc)).toBe(true)
  })

  it('writes colored table cells and preserves escaped pipes', () => {
    const draft = readVisualDraft(
      '| A | B |\n| --- | --- |\n| left\\|right | other |',
    )
    const tr = EditorState.create({ doc: draft.doc }).tr
    draft.doc.descendants((node, pos) => {
      if (node.text === 'left|right') {
        tr.addMark(
          pos,
          pos + node.nodeSize,
          visualSchema.marks.text_color.create({ color: '#aabbcc' }),
        )
      }
    })
    const saved = writeVisualDraft(draft, tr.doc)
    expect(saved).toContain('<span style="color: #aabbcc">left\\|right</span>')
    expect(readVisualDraft(saved).doc.eq(tr.doc)).toBe(true)
  })

  it.each([
    '<span style="color: #abc; background: red">x</span>',
    '<span style="color: #abc" class="label">x</span>',
    '<span style="color: #1234">x</span>',
    '<span style="color: red">x</span>',
    '<span style="color: #abc">x',
    '<span style="color: #abc"></span>',
    '<span style="color: #abc"><em>x</em></span>',
  ])('retains unrelated or malformed HTML %j as protected source', (html) => {
    const input = `Before ${html} after.`
    const draft = readVisualDraft(input)
    expect(draft.doc.firstChild?.type.name).toBe('protected_block')
    expect(writeVisualDraft(draft, draft.doc)).toBe(input)
  })

  it.each([
    '',
    '  \r\n  \r\n',
    '\uFEFF  # 标题 🥀 ##\r\n\r\n  One\n\n\nSecond  \r\n  ',
    '~~~js title="example"\ncode\n~~~\n\nA  \nB\n',
    '## Mixed\n\n7. Ordered\n  - [x] Task\n    1. Nested\n',
    '| A | B |\n| --- | :---: |\n| x | y |\n',
  ])('round trips without editing %j', (source) => {
    const draft = readVisualDraft(source)
    expect(writeVisualDraft(draft, draft.doc)).toBe(source)
  })

  it('replaces only the edited block and leaves source spacing and spellings intact', () => {
    const source =
      "\uFEFF  # 样例 🥀 ##\r\n\r\n\r\nHere &amp; now\r\n\t\r\n+ entry\r\n\r\n[ID]:  </p File> 'title'\r\n  "
    expect(replaceText(source, 'Here & now', 'Updated')).toBe(
      source.replace('Here &amp; now', 'Updated'),
    )
  })

  it('retains untouched blocks across separate edits in one transaction', () => {
    const draft = readVisualDraft('Old\n\n  # Title ##\n\nLast\n')
    const tr = EditorState.create({ doc: draft.doc }).tr
    const last = draft.doc.child(0).nodeSize + draft.doc.child(1).nodeSize + 1
    tr.insertText('New last', last, last + 4)
    tr.insertText('New', 1, 4)
    expect(writeVisualDraft(draft, tr.doc)).toBe(
      'New\n\n  # Title ##\n\nNew last\n',
    )
  })

  it('updates nested mixed lists and keeps the order and task state', () => {
    const source = '7. Ordered\n  - [x] Task\n    1. Nested\n\nAfter\n'
    const list = readVisualDraft(source).doc.child(0)
    expect(list.type.name).toBe('ordered_list')
    expect(list.attrs.order).toBe(7)
    const task = list.child(0).child(1).child(0)
    expect(task.attrs.checked).toBe(true)
    expect(task.child(1).type.name).toBe('ordered_list')
    const result = replaceText(source, 'Nested', 'Updated')
    const updated = readVisualDraft(result).doc.child(0)
    expect(updated.child(0).child(1).child(0).child(1).textContent).toBe(
      'Updated',
    )
    expect(result.endsWith('\n\nAfter\n')).toBe(true)
  })

  it.each([
    {
      name: 'standard two-space indentation',
      source: '- Outer\n  - Nested\n\n    Continuation\n  - Next\n',
    },
    {
      name: 'standard four-space indentation',
      source:
        '-   Outer\n    -   Nested\n\n        Continuation\n    -   Next\n',
    },
    {
      name: 'legacy two-space indentation under an ordered item',
      source: '7. Outer\r\n  - Nested\r\n\r\n    Continuation\r\n  - Next\r\n',
    },
  ])('keeps a child paragraph with $name', ({ source }) => {
    const nestedItem = (markdown: string) =>
      readVisualDraft(markdown).doc.child(0).child(0).child(1).child(0)
    expect(
      nestedItem(source).children.map((child) => child.textContent),
    ).toEqual(['Nested', 'Continuation'])
    const updated = replaceText(source, 'Nested', 'Changed')
    expect(
      nestedItem(updated).children.map((child) => child.textContent),
    ).toEqual(['Changed', 'Continuation'])
    const rootList = fromMarkdown(updated).children[0]
    if (rootList.type !== 'list') throw new Error('Expected a root list')
    const childList = rootList.children[0].children[1]
    if (childList.type !== 'list') throw new Error('Expected a nested list')
    expect(childList.children[0].children).toMatchObject([
      { type: 'paragraph', children: [{ value: 'Changed' }] },
      { type: 'paragraph', children: [{ value: 'Continuation' }] },
    ])
  })

  it('preserves code indentation within a normalized legacy sublist', () => {
    const source = [
      '> 7. Outer',
      '>   - Nested',
      '>',
      '>     ~~~md',
      '>     - code example',
      '>       - further indentation',
      '>     ~~~',
      '>   - Next',
    ].join('\n')
    const code = (markdown: string) =>
      readVisualDraft(markdown)
        .doc.child(0)
        .child(0)
        .child(0)
        .child(1)
        .child(0)
        .child(1)
    expect(code(source).type.name).toBe('code_block')
    expect(code(source).textContent).toBe(
      '- code example\n  - further indentation',
    )
    const updated = replaceText(source, 'Nested', 'Changed')
    expect(code(updated).textContent).toBe(code(source).textContent)
  })

  it('preserves leading spaces in indented code that resembles a nested list', () => {
    const draft = readVisualDraft('    1. Example\n      - code item\n')
    const code = draft.doc.child(0)
    expect(code.type.name).toBe('code_block')
    expect(code.textContent).toBe('1. Example\n  - code item')
  })

  it('starts a new list context after a blockquote ends', () => {
    const draft = readVisualDraft('> 1. Outer\n>   - Child\n\n>   - Separate')
    const [outer, separate] = draft.doc.children
    expect(outer.child(0).child(0).child(1).textContent).toBe('Child')
    expect(separate.child(0).type.name).toBe('bullet_list')
    expect(separate.textContent).toBe('Separate')
  })

  it('only adds a separator at the affected boundary after a block type change', () => {
    const draft = readVisualDraft('# Old\nNeighbor\n## Last ##\n')
    const tr = EditorState.create({ doc: draft.doc }).tr
    expect(
      writeVisualDraft(
        draft,
        tr.setNodeMarkup(0, visualSchema.nodes.paragraph).doc,
      ),
    ).toBe('Old\n\nNeighbor\n## Last ##\n')
  })

  it('retains table headers, alignment, and inline formatting when editing a cell', () => {
    const source =
      '| Header | Title | Third |\n| :--- | :---: | ---: |\n| **Bold** | `a\\|b` | ~~gone~~ |\n'
    const result = replaceText(source, 'Title', 'Changed')
    const table = readVisualDraft(result).doc.child(0)
    expect(table.type.name).toBe('table')
    const headers = table.child(0)
    expect(headers.child(0).type.name).toBe('table_header')
    expect(headers.child(0).attrs.align).toBe('left')
    expect(headers.child(1).attrs.align).toBe('center')
    expect(headers.child(2).attrs.align).toBe('right')
    expect(
      table.child(1).child(0).firstChild?.firstChild?.marks[0].type.name,
    ).toBe('strong')
    expect(table.child(1).child(1).textContent).toBe('a|b')
    expect(
      table.child(1).child(2).firstChild?.firstChild?.marks[0].type.name,
    ).toBe('strike')
  })

  it.each(['\n', '\r\n'])(
    'changes only table width metadata using %j line endings',
    (eol) => {
      const table = [
        '  |H| title|',
        '  |:-----|---:|',
        '  |**B**| [F](/asset) |',
      ].join(eol)
      const tail = `${eol}${eol}## Unchanged ##${eol}`
      const before = `Before${eol}${eol}`
      const original = before + table + tail
      const resized = resizeColumn(original, 0, 160)
      expect(resized).toBe(
        `${before}${table}${eol}<!-- leafwiki:table-widths=160,0 -->${tail}`,
      )

      const model = readVisualDraft(resized)
      expect(model.doc.childCount).toBe(3)
      const parsed = model.doc.child(1)
      for (const row of parsed.children) {
        expect(row.children.map((cell) => cell.attrs.colwidth)).toEqual([
          [160],
          null,
        ])
      }
      expect(writeVisualDraft(model, model.doc)).toBe(resized)
      expect(resizeColumn(resized, 0, null)).toBe(original)
    },
  )

  it.each(['> ', '  '])(
    'resizes and edits tables inside a container prefixed with %j',
    (prefix) => {
      const leading = prefix === '  ' ? '- Item\n\n' : ''
      const table = ['| A | B |', '| --- | ---: |', '| x | y |']
        .map((line) => prefix + line)
        .join('\n')
      const resized = resizeColumn(`${leading}${table}\n\nAfter`, 1, 280)
      expect(resized).toContain(
        `\n${prefix}<!-- leafwiki:table-widths=0,280 -->\n\nAfter`,
      )
      const updated = replaceText(resized, 'y', 'Changed')
      const model = readVisualDraft(updated)
      expect(model.doc.childCount).toBe(2)
      expect(model.doc.firstChild?.textContent).toContain('Changed')
      model.doc.descendants((node) => {
        if (node.type.name === 'table_row') {
          expect(node.children.map((cell) => cell.attrs.colwidth)).toEqual([
            null,
            [280],
          ])
        }
      })
    },
  )

  it.each([
    '<!-- leafwiki:table-widths=160 -->',
    '<!-- leafwiki:table-widths=160,47 -->',
    '<!-- leafwiki:table-widths=4097,160 -->',
    '<!-- unrelated -->',
    '\n<!-- leafwiki:table-widths=160,0 -->',
  ])(
    'leaves unrelated, invalid, or unattached comments protected %j',
    (comment) => {
      const source = `| A | B |\n| --- | --- |\n| x | y |\n${comment}`
      const draft = readVisualDraft(source)
      expect(
        draft.doc.child(0).firstChild?.firstChild?.attrs.colwidth,
      ).toBeNull()
      expect(draft.doc.child(1).type.name).toBe('protected_block')
      expect(replaceText(source, 'x', 'Changed')).toContain(comment.trim())
    },
  )

  it('rejects different widths in the same column', () => {
    const draft = readVisualDraft(
      '| A |\n| --- |\n| x |\n<!-- leafwiki:table-widths=160 -->',
    )
    const tr = EditorState.create({ doc: draft.doc }).tr
    draft.doc.descendants((node, position) => {
      if (node.type.name === 'table_cell') {
        tr.setNodeMarkup(position, null, { ...node.attrs, colwidth: [180] })
      }
    })
    expect(() => writeVisualDraft(draft, tr.doc)).toThrow(VisualMarkdownError)
  })

  it('preserves image metadata, internal attachment paths and reference destinations', () => {
    const source =
      'Old ![花](</assets/1/a b.png> "Image title"){width=62.5%} [manual][ Guide ] and [direct](/assets/1/文件.pdf#page=3)\n\n[GUIDE]:  </assets/1/user guide.pdf> \'Download\'\n'
    const updated = replaceText(source, 'Old ', 'Read ')
    const paragraph = readVisualDraft(updated).doc.child(0)
    expect(paragraph.child(1).attrs).toMatchObject({
      src: '/assets/1/a b.png',
      alt: '花',
      title: 'Image title',
      width: '62.5%',
    })
    expect(paragraph.child(3).marks[0].attrs).toMatchObject({
      href: '/assets/1/user guide.pdf',
      title: 'Download',
    })
    expect(paragraph.child(5).marks[0].attrs.href).toBe(
      '/assets/1/文件.pdf#page=3',
    )
    expect(updated).toContain('[manual][ Guide ]')
    expect(
      updated.endsWith("[GUIDE]:  </assets/1/user guide.pdf> 'Download'\n"),
    ).toBe(true)
  })

  it.each([
    ['mermaid', '  ~~~mermaid\r\nflowchart LR\r\nA --> B\r\n~~~'],
    ['math', '$$\nE = mc^2\n$$'],
    ['math', 'A $$x$$ followed by text.'],
    ['html', 'A <span data-example="source">test</span>'],
    [
      'special',
      ':::future-block Title\n\n# Heading inside\n\nBody [link][info]\n\n:::',
    ],
    ['special', 'Literal \\[\\[Wiki target|label]] plus ==highlight=='],
    ['special', 'Literal &#91;&#91;Page]]'],
    ['special', '[[Target|**formatted alias**]]'],
    ['special', '> [!NOTE]\n> Body'],
    ['reference', '[different]: /different "Reference"'],
  ])('protects %s source and maps its current offsets', (kind, source) => {
    const suffix = '\n\n[info]: </assets/info.pdf>\n  '
    const markdown = `Old\n\n${source}${suffix}`
    const draft = readVisualDraft(markdown)
    const protectedBlock = draft.doc.child(1)
    expect(protectedBlock.type.name).toBe('protected_block')
    expect(protectedBlock.attrs.kind).toBe(kind)
    const tr = EditorState.create({ doc: draft.doc }).tr
    tr.insertText('Rewritten', 1, 4)
    const result = writeVisualDraft(draft, tr.doc)
    expect(result).toBe(`Rewritten\n\n${source}${suffix}`)
    const range = getProtectedBlockRange(draft, tr.doc, protectedBlock.attrs.id)
    expect(range).toEqual({ from: 11, to: 11 + source.length })
    expect(result.slice(range?.from, range?.to)).toBe(source)
    const preview = getProtectedBlockPreview(protectedBlock)
    if (kind === 'reference') expect(preview).toBeNull()
    else expect(preview).toContain('[info]: </assets/info.pdf>')
  })

  it.each([
    '[[AlphaPage]]',
    '[[新目标|行内说明]]',
    'See [[Guide_v1.2|文档]] and [[Other]].',
  ])('keeps Wiki syntax editable in %s', (text) => {
    expect(replaceText('old', 'old', text)).toBe(text)
    expect(replaceText(text, text, text + '!')).toBe(text + '!')
  })

  it('preserves Wiki links, highlights and ordinary escapes in a modified paragraph', () => {
    expect(
      replaceText(
        'A [[Wiki target|label]] plus ==highlight==',
        'A [[Wiki target|label]] plus ',
        'New [[Wiki target|label]] plus ',
      ),
    ).toBe('New [[Wiki target|label]] plus ==highlight==')
    expect(replaceText('[[Page]]', '[[Page]]', 'plain')).toBe('plain')
    expect(replaceText('code', 'code', '[[unfinished')).toBe('\\[\\[unfinished')
  })

  it('keeps a Wiki link editable next to an unrelated escaped character', () => {
    const text = 'See \\[note] and [[Target]]'
    expect(readVisualDraft(text).doc.firstChild?.type.name).toBe('paragraph')
    expect(
      replaceText(
        text,
        'See [note] and [[Target]]',
        'See [note] and [[Updated]]',
      ),
    ).toContain('[[Updated]]')
  })

  it('keeps table Wiki links and cell breaks editable without admitting arbitrary HTML', () => {
    const table = '| A | B |\n| --- | --- |\n| [[Page]] | first<br/>last |'
    const changed = replaceText(table, 'last', 'final')
    expect(changed).toContain('[[Page]]')
    expect(changed).toContain('first<br>final')
    const protectedTable = readVisualDraft(
      table.replace('<br/>', '<br onclick="x">'),
    )
    expect(protectedTable.doc.firstChild?.type.name).toBe('protected_block')
  })

  it('rejects removing or duplicating an existing protected block', () => {
    const draft = readVisualDraft('Top\n\n$$x$$\n\nBottom')
    const { doc } = draft
    const protectedBlock = doc.child(1)
    expect(() =>
      writeVisualDraft(
        draft,
        visualSchema.nodes.doc.create(null, [doc.child(0), doc.child(2)]),
      ),
    ).toThrow(VisualMarkdownError)
    expect(() =>
      writeVisualDraft(draft, doc.copy(doc.content.addToEnd(protectedBlock))),
    ).toThrow(VisualMarkdownError)
  })

  it('accepts a protected block inserted as a parsed fragment and locates it', () => {
    const draft = readVisualDraft('Existing\n')
    const source = '<video src="/assets/1/media.mp4" controls></video>'
    const inserted = readVisualDraft(source).doc.child(0)
    const doc = draft.doc.copy(draft.doc.content.addToEnd(inserted))
    const result = writeVisualDraft(draft, doc)
    expect(result).toContain(source)
    expect(getProtectedBlockPreview(inserted)).toBe(source)
    const range = getProtectedBlockRange(draft, doc, inserted.attrs.id)
    expect(result.slice(range?.from, range?.to)).toBe(source)
  })

  it('leaves a new empty editing line usable while the text is unchanged', () => {
    const draft = readVisualDraft('Existing\n')
    const empty = visualSchema.nodes.paragraph.create()
    const doc = draft.doc.copy(draft.doc.content.addToEnd(empty))
    expect(writeVisualDraft(draft, doc)).toBe('Existing\n')
  })

  it('allows a hard break to be typed before the next line has text', () => {
    const draft = readVisualDraft('Existing')
    const paragraph = draft.doc.child(0)
    const doc = draft.doc.copy(
      draft.doc.content.replaceChild(
        0,
        paragraph.copy(
          paragraph.content.addToEnd(visualSchema.nodes.hard_break.create()),
        ),
      ),
    )
    expect(writeVisualDraft(draft, doc)).toBe('Existing')
    const tr = EditorState.create({ doc }).tr.insertText('New line', 10)
    expect(writeVisualDraft(draft, tr.doc)).toBe('Existing\\\nNew line')
  })

  it('preserves standalone reference links with no visible label', () => {
    const source = 'Old\n\n[](/different)\n\n[ ](/another)\n\nAfter\n'
    expect(replaceText(source, 'Old', 'New')).toBe(source.replace('Old', 'New'))
  })

  it('allows a new task checkbox to exist before any text is typed', () => {
    const draft = readVisualDraft('')
    const { nodes } = visualSchema
    const item = nodes.list_item.create(
      { checked: false },
      nodes.paragraph.create(),
    )
    const document = nodes.doc.create(
      null,
      nodes.bullet_list.create(null, item),
    )
    const result = writeVisualDraft(draft, document)
    expect(readVisualDraft(result).doc.child(0).child(0).attrs.checked).toBe(
      false,
    )
  })

  it('accepts bare URLs while preserving explicit links with equivalent labels', () => {
    const draft = readVisualDraft('')
    const url = 'https://example.test'
    const doc = visualSchema.nodes.doc.create(
      null,
      visualSchema.nodes.paragraph.create(null, visualSchema.text(url)),
    )
    const markdown = writeVisualDraft(draft, doc)
    expect(markdown).toBe(url)
    expect(readVisualDraft(markdown).doc.textContent).toBe(url)
    expect(
      readVisualDraft(`<${url}>`).doc.child(0).child(0).marks[0].attrs.href,
    ).toBe(url)
  })

  it('retains source offsets and line endings in older CR-only files', () => {
    const source = '# H\r\rOld\r\r<script>literal</script>\r'
    expect(replaceText(source, 'Old', 'New')).toBe(source.replace('Old', 'New'))
  })
})
