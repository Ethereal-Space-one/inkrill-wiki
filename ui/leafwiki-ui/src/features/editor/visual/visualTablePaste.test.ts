import { fireEvent } from '@testing-library/dom'
import { TextSelection } from 'prosemirror-state'
import { CellSelection, TableMap } from 'prosemirror-tables'
import type { EditorView } from 'prosemirror-view'
import { readVisualDraft } from './model'
import { openVisualSession } from './visualSession'
import type { VisualTablePasteError } from './visualTablePaste'

const sessions: ReturnType<typeof openVisualSession>[] = []
const sourceTable =
  '| A | B | C |\n| :--- | ---: | :---: |\n| a | b | c |\n| d | e | f |'
const officeTable =
  '<meta charset="utf-8"><table><tbody><tr><td>001</td><td><b>x|y</b></td></tr>' +
  '<tr><td>&nbsp;</td><td><a href="/guide">Wiki</a></td></tr></tbody></table>'

function editor(markdown: string) {
  const host = document.body.appendChild(document.createElement('div'))
  const onChange = vi.fn<(markdown: string) => void>()
  const onTablePasteError =
    vi.fn<(error: VisualTablePasteError, pasteValues?: () => void) => void>()
  const session = openVisualSession(host, markdown, {
    update: vi.fn(),
    onChange,
    onOpenAssets: vi.fn(),
    onOpenLink: vi.fn(),
    onOpenSource: vi.fn(),
    addWidget: () => () => {},
    upload: vi.fn(),
    uploadFinished: vi.fn(),
    label: 'Document',
    uploadingLabel: () => 'Uploading',
    commandLabel: (action) => action,
    menuId: 'menu',
    onTablePasteError,
  })
  sessions.push(session)
  return { view: session.view, onChange, onTablePasteError }
}

function paste(view: EditorView, formats: Partial<Record<string, string>>) {
  fireEvent.paste(view.dom, {
    clipboardData: { getData: (type: string) => formats[type] ?? '' },
  })
}

function copy(view: EditorView) {
  const formats: Record<string, string> = {}
  fireEvent.copy(view.dom, {
    clipboardData: {
      clearData: () => {},
      setData: (type: string, value: string) => {
        formats[type] = value
      },
    },
  })
  return formats
}

function cellPosition(view: EditorView, row: number, column: number) {
  const table = view.state.doc.firstChild!
  return 1 + TableMap.get(table).positionAt(row, column, table)
}

function placeCursor(view: EditorView, row: number, column: number) {
  view.dispatch(
    view.state.tr.setSelection(
      TextSelection.create(view.state.doc, cellPosition(view, row, column) + 2),
    ),
  )
}

function values(view: EditorView) {
  return view.state.doc.firstChild?.children.map((row) =>
    row.children.map((cell) => cell.textContent),
  )
}

beforeEach(() => {
  Object.defineProperties(Range.prototype, {
    getClientRects: { configurable: true, value: () => [] },
    getBoundingClientRect: { configurable: true, value: () => new DOMRect() },
  })
})

afterEach(() => {
  for (const session of sessions.splice(0)) session.destroy()
  document.body.replaceChildren()
  Reflect.deleteProperty(Range.prototype, 'getClientRects')
  Reflect.deleteProperty(Range.prototype, 'getBoundingClientRect')
})

describe('visual table clipboard', () => {
  it('creates a GFM table with safe inline markup from a spreadsheet selection', () => {
    const { view, onChange, onTablePasteError } = editor('')
    paste(view, { 'text/html': officeTable })
    expect(values(view)).toEqual([
      ['001', 'x|y'],
      ['', 'Wiki'],
    ])
    const markdown = onChange.mock.lastCall?.[0]
    expect(markdown).toContain('**x\\|y**')
    expect(markdown).toContain('[Wiki](/guide)')
    expect(view.state.doc.lastChild?.type.name).toBe('paragraph')
    expect(
      readVisualDraft(markdown!).doc.firstChild?.eq(view.state.doc.firstChild!),
    ).toBe(true)
    expect(onTablePasteError).not.toHaveBeenCalled()
  })

  it('round trips HTML-only highlighted table cells copied between documents', () => {
    const source = editor(
      '| 重点 | 状态 |\n| --- | --- |\n| =r=待核== | ==完成== |',
    )
    source.view.dispatch(
      source.view.state.tr.setSelection(
        CellSelection.create(
          source.view.state.doc,
          cellPosition(source.view, 1, 0),
          cellPosition(source.view, 1, 1),
        ),
      ),
    )
    const { view, onChange } = editor(sourceTable)
    placeCursor(view, 1, 0)
    paste(view, { 'text/html': copy(source.view)['text/html'] })
    const md = onChange.mock.lastCall![0]
    expect(md).toContain('| =r=待核== | ==完成== | c |')
    expect(
      readVisualDraft(md).doc.firstChild?.eq(view.state.doc.firstChild!),
    ).toBe(true)
  })

  it('keeps spreadsheet styling on the cell, paragraph and inline text', () => {
    const { view, onChange } = editor('')
    paste(view, {
      'text/html':
        '<table><tr><td style="font-weight:700"><p style="font-style:italic">编号</p></td><td><span style="text-decoration-line:line-through">撤销</span></td></tr></table>',
    })
    const row = view.state.doc.firstChild!.child(0)
    expect(
      row
        .child(0)
        .child(0)
        .child(0)
        .marks.map((m) => m.type.name),
    ).toEqual(['em', 'strong'])
    expect(row.child(1).child(0).child(0).marks[0].type.name).toBe('strike')
    expect(
      readVisualDraft(onChange.mock.lastCall![0]).doc.firstChild?.eq(
        view.state.doc.firstChild!,
      ),
    ).toBe(true)
  })

  it.each(['normal', '400'])(
    'respects explicit %s weight and normal style within a formatted cell',
    (weight) => {
      const { view, onChange } = editor('')
      paste(view, {
        'text/html':
          '<table><tr><td style="font-weight:700;font-style:italic">' +
          '甲<span style="font-weight:' +
          weight +
          ';font-style:normal">乙</span>丙' +
          '</td></tr></table>',
      })
      const paragraph = view.state.doc.firstChild!.child(0).child(0).child(0)
      expect(paragraph.textContent).toBe('甲乙丙')
      expect(
        paragraph.children.map((run) => run.marks.map((m) => m.type.name)),
      ).toEqual([['em', 'strong'], [], ['em', 'strong']])
      expect(
        readVisualDraft(onChange.mock.lastCall![0]).doc.firstChild?.eq(
          view.state.doc.firstChild!,
        ),
      ).toBe(true)
    },
  )

  it('overwrites only the TSV rectangle and retains destination headers and alignment', () => {
    const { view, onChange, onTablePasteError } = editor(sourceTable)
    const original = view.state.doc
    placeCursor(view, 0, 0)
    paste(view, { 'text/plain': '001\t"x|y"\r\n\t"quoted ""text"""\r\n' })
    expect(values(view)).toEqual([
      ['001', 'x|y', 'C'],
      ['', 'quoted "text"', 'c'],
      ['d', 'e', 'f'],
    ])
    const table = view.state.doc.firstChild!
    expect(table.child(0).child(0).type.name).toBe('table_header')
    expect(table.child(1).child(1).attrs.align).toBe('right')
    expect(table.child(1).child(2).attrs.align).toBe('center')
    expect(view.state.selection).toBeInstanceOf(CellSelection)
    expect(
      readVisualDraft(onChange.mock.lastCall![0]).doc.firstChild?.eq(
        view.state.doc.firstChild!,
      ),
    ).toBe(true)
    expect(onTablePasteError).not.toHaveBeenCalled()

    fireEvent.keyDown(view.dom, { key: 'z', ctrlKey: true })
    expect(view.state.doc.eq(original)).toBe(true)
    fireEvent.keyDown(view.dom, { key: 'y', ctrlKey: true })
    expect(values(view)?.[0]).toEqual(['001', 'x|y', 'C'])
  })

  it('fills a matching selected rectangle, but refuses overflow and mismatched ranges', () => {
    const { view, onChange, onTablePasteError } = editor(sourceTable)
    const original = view.state.doc
    placeCursor(view, 1, 2)
    paste(view, { 'text/html': officeTable })
    expect(onTablePasteError).toHaveBeenLastCalledWith('outOfBounds')
    expect(view.state.doc).toBe(original)

    view.dispatch(
      view.state.tr.setSelection(
        CellSelection.create(
          view.state.doc,
          cellPosition(view, 0, 0),
          cellPosition(view, 0, 2),
        ),
      ),
    )
    paste(view, { 'text/html': officeTable })
    expect(onTablePasteError).toHaveBeenCalledTimes(2)
    expect(view.state.doc).toBe(original)
    expect(onChange).not.toHaveBeenCalled()

    view.dispatch(
      view.state.tr.setSelection(
        CellSelection.create(
          view.state.doc,
          cellPosition(view, 1, 1),
          cellPosition(view, 2, 2),
        ),
      ),
    )
    paste(view, { 'text/html': officeTable })
    expect(values(view)).toEqual([
      ['A', 'B', 'C'],
      ['a', '001', 'x|y'],
      ['d', '', 'Wiki'],
    ])
    expect(onTablePasteError).toHaveBeenCalledTimes(2)
  })

  it.each([
    [
      'text/html',
      '<table><tr><td>001</td><td>first<br style="mso-data-placement:same-cell">second</td></tr><tr><td></td><td>x|y</td></tr></table>',
    ],
    ['text/plain', '001\t"first\r\nsecond"\r\n\tx|y\r\n'],
    ['text/tab-separated-values', '001\t"first\nsecond"\n\tx|y\n'],
  ])('retains a multiline %s field as one editable cell', (format, text) => {
    const { view, onChange, onTablePasteError } = editor('')
    paste(view, { [format]: text })
    expect(onTablePasteError).not.toHaveBeenCalled()
    expect(values(view)).toEqual([
      ['001', 'firstsecond'],
      ['', 'x|y'],
    ])
    const markdown = onChange.mock.lastCall?.[0]
    expect(markdown).toContain('first<br>second')
    expect(markdown).toContain('x\\|y')
    expect(
      readVisualDraft(markdown!).doc.firstChild?.eq(view.state.doc.firstChild!),
    ).toBe(true)
  })

  it('keeps formatted text on either side of a break', () => {
    const { view, onChange, onTablePasteError } = editor('')
    paste(view, {
      'text/html': '<table><tr><td><b>first<br>second</b></td></tr></table>',
    })
    expect(onTablePasteError).not.toHaveBeenCalled()
    const markdown = onChange.mock.lastCall?.[0]
    expect(markdown).toContain('**first**<br>**second**')
    expect(
      readVisualDraft(markdown!).doc.firstChild?.eq(view.state.doc.firstChild!),
    ).toBe(true)
  })

  it('keeps blank lines, literal markup, quotes and a leading or trailing break inside TSV fields', () => {
    const { view, onChange, onTablePasteError } = editor('')
    paste(view, {
      'text/tab-separated-values': '"\nfirst\n\nsecond\n"\t"a ""quote""\n<b>"',
    })
    expect(onTablePasteError).not.toHaveBeenCalled()
    const markdown = onChange.mock.lastCall?.[0]
    expect(markdown).toContain('<br>first<br><br>second<br>')
    expect(markdown).toContain('a "quote"<br>\\<b>')
    expect(
      readVisualDraft(markdown!).doc.firstChild?.eq(view.state.doc.firstChild!),
    ).toBe(true)
  })

  it.each([
    {
      name: 'merged cells',
      formats: {
        'text/html':
          '<table><tr><td rowspan="2">merged</td><td>001</td></tr><tr><td>x|y</td></tr></table>',
      },
      error: 'mergedCells',
      expected: [
        ['merged', '001'],
        ['', 'x|y'],
      ],
    },
    {
      name: 'HTML block elements',
      formats: {
        'text/html':
          '<table><tr><td>001</td><td><p>first</p><p>second</p></td></tr><tr><td></td><td>x|y</td></tr></table>',
      },
      error: 'multilineCell',
      expected: [
        ['001', 'first second'],
        ['', 'x|y'],
      ],
    },
    {
      name: 'TSV fields containing literal tabs',
      formats: { 'text/plain': '001\t"first\tsecond"\r\n\tx|y\r\n' },
      error: 'multilineCell',
      expected: [
        ['001', 'first second'],
        ['', 'x|y'],
      ],
    },
  ])(
    'offers value-only conversion for $name',
    ({ formats, error, expected }) => {
      const { view, onChange, onTablePasteError } = editor('')
      paste(view, formats)
      expect(onChange).not.toHaveBeenCalled()
      expect(onTablePasteError).toHaveBeenCalledWith(
        error,
        expect.any(Function),
      )
      onTablePasteError.mock.lastCall?.[1]?.()
      expect(values(view)).toEqual(expected)
      expect(
        readVisualDraft(onChange.mock.lastCall![0]).doc.firstChild?.eq(
          view.state.doc.firstChild!,
        ),
      ).toBe(true)
    },
  )

  it('invalidates a conversion after the destination changes and omits overflow conversions', () => {
    const { view, onChange, onTablePasteError } = editor(sourceTable)
    const formats = {
      'text/html': '<table><tr><td colspan="2">merged</td></tr></table>',
    }
    placeCursor(view, 1, 0)
    paste(view, formats)
    const pasteValues = onTablePasteError.mock.lastCall?.[1]
    expect(pasteValues).toBeTypeOf('function')

    placeCursor(view, 1, 2)
    pasteValues?.()
    expect(onChange).not.toHaveBeenCalled()

    paste(view, formats)
    expect(onTablePasteError).toHaveBeenLastCalledWith('mergedCells', undefined)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('keeps unsafe clipboard links out of the document and provides no conversion', () => {
    const { view, onChange, onTablePasteError } = editor('')
    paste(view, {
      'text/html':
        '<table><tr><td><a href="javascript:bad">unsafe</a></td></tr></table>',
      'text/plain': 'unsafe',
    })
    expect(onChange).not.toHaveBeenCalled()
    expect(onTablePasteError).toHaveBeenLastCalledWith(
      'unsupportedContent',
      undefined,
    )
  })

  it('copies a whole table as quoted TSV for plain-text round trips', () => {
    const { view } = editor(
      '| ID | 内容 |\n| --- | --- |\n| 001 | **甲**<br>乙 |\n| | 交接"单" |',
    )
    view.dispatch(
      view.state.tr.setSelection(
        CellSelection.create(
          view.state.doc,
          cellPosition(view, 0, 0),
          cellPosition(view, 2, 1),
        ),
      ),
    )
    const formats = copy(view)
    const text = 'ID\t内容\n001\t"甲\n乙"\n\t"交接""单"""'
    expect(formats['text/plain']).toBe(text)
    expect(formats['text/tab-separated-values']).toBe(text)
    const target = editor('')
    paste(target.view, { 'text/plain': formats['text/plain'] })
    expect(values(target.view)).toEqual([
      ['ID', '内容'],
      ['001', '甲乙'],
      ['', '交接"单"'],
    ])
    expect(target.onChange.mock.lastCall?.[0]).toContain('甲<br>乙')
  })

  it('copies a partial Wiki rectangle with its cell markup and links', () => {
    const source = editor(
      '| Heading | Other |\n| :--- | ---: |\n| =r=Red== | [Attachment](/assets/p1/file.docx) |\n| | **Bold** |',
    )
    source.view.dispatch(
      source.view.state.tr.setSelection(
        CellSelection.create(
          source.view.state.doc,
          cellPosition(source.view, 1, 0),
          cellPosition(source.view, 2, 1),
        ),
      ),
    )
    const formats = copy(source.view)
    expect(formats['text/plain']).toBe('Red\tAttachment\n\tBold')
    expect(formats['application/x-leafwiki-markdown']).toContain('=r=Red==')
    const target = editor(sourceTable)
    placeCursor(target.view, 0, 0)
    paste(target.view, formats)
    expect(target.onChange.mock.lastCall?.[0]).toContain('=r=Red==')
    expect(target.onChange.mock.lastCall?.[0]).toContain(
      '[Attachment](/assets/p1/file.docx)',
    )
    expect(values(target.view)).toEqual([
      ['Red', 'Attachment', 'C'],
      ['', 'Bold', 'c'],
      ['d', 'e', 'f'],
    ])
  })

  it('pastes a single plain value into a selected header cell and keeps its alignment', () => {
    const { view, onTablePasteError } = editor(sourceTable)
    view.dispatch(
      view.state.tr.setSelection(
        CellSelection.create(view.state.doc, cellPosition(view, 0, 1)),
      ),
    )
    paste(view, { 'text/plain': '001' })
    const cell = view.state.doc.nodeAt(cellPosition(view, 0, 1))!
    expect(cell.textContent).toBe('001')
    expect(cell.type.name).toBe('table_header')
    expect(cell.attrs.align).toBe('right')
    expect(onTablePasteError).not.toHaveBeenCalled()
  })

  it('retains an explicitly blank row in a one-column table after save and reload', () => {
    const { view, onChange, onTablePasteError } = editor('')
    paste(view, {
      'text/html':
        '<table><tr><td>001</td></tr><tr><td></td></tr><tr><td>x|y</td></tr></table>',
    })
    expect(values(view)).toEqual([['001'], [''], ['x|y']])
    expect(
      readVisualDraft(onChange.mock.lastCall![0]).doc.firstChild?.eq(
        view.state.doc.firstChild!,
      ),
    ).toBe(true)
    expect(onTablePasteError).not.toHaveBeenCalled()
  })

  it.each(['key\tvalue', '\t- item one\n\t- item two'])(
    'does not mistake ordinary tabbed text for a spreadsheet (%j)',
    (text) => {
      const { view, onTablePasteError } = editor('')
      paste(view, { 'text/plain': text })
      expect(view.state.doc.firstChild?.type.name).toBe('paragraph')
      expect(onTablePasteError).not.toHaveBeenCalled()
    },
  )

  it('keeps the existing following text when pasting a new table', () => {
    const { view, onChange } = editor('Below')
    paste(view, { 'text/html': officeTable })
    expect(view.state.doc.childCount).toBe(2)
    expect(view.state.doc.firstChild?.type.name).toBe('table')
    expect(view.state.doc.lastChild?.textContent).toBe('Below')
    expect(
      readVisualDraft(onChange.mock.lastCall![0]).doc.eq(view.state.doc),
    ).toBe(true)
  })
})
