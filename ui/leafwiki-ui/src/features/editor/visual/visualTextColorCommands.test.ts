import { fireEvent } from '@testing-library/dom'
import { DOMParser as ProseMirrorDOMParser } from 'prosemirror-model'
import { AllSelection, TextSelection } from 'prosemirror-state'
import { CellSelection, TableMap } from 'prosemirror-tables'
import { readVisualDraft, visualSchema } from './model'
import { openVisualSession } from './visualSession'

const sessions: ReturnType<typeof openVisualSession>[] = []

function editor(markdown: string) {
  const host = document.body.appendChild(document.createElement('div'))
  const onChange = vi.fn<(markdown: string) => void>()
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
  })
  sessions.push(session)
  return { ...session, onChange }
}

function clipboard(formats: Record<string, string> = {}) {
  const items = new Map(Object.entries(formats))
  return {
    clearData: () => items.clear(),
    getData: (type: string) => items.get(type) ?? '',
    setData: (type: string, value: string) => items.set(type, value),
  }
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

describe('visual text color', () => {
  it('replaces mixed colors, preserves links and formatting, and restores the old color in one undo', () => {
    const source =
      '<span style="color: #112233">**Red**</span> and [Guide](/help)'
    const session = editor(source)
    const { view, handle, onChange } = session
    const original = view.state.doc
    view.dispatch(view.state.tr.setSelection(new AllSelection(original)))

    expect(session.canSetTextColor()).toBe(true)
    expect(session.getTextColor()).toBeNull()
    expect(session.setTextColor('#A43')).toBe(true)
    expect(session.getTextColor()).toBe('#aa4433')
    expect(view.dom.querySelector('strong')).toHaveTextContent('Red')
    expect(view.dom.querySelector('a')).toHaveTextContent('Guide')
    expect(onChange.mock.lastCall?.[0]).toContain('](/help)')
    const recolored = view.state.doc
    expect(readVisualDraft(onChange.mock.lastCall![0]).doc.eq(recolored)).toBe(
      true,
    )
    expect(session.setTextColor('AA4433')).toBe(false)
    expect(onChange).toHaveBeenCalledTimes(1)

    expect(handle.moveHistory?.('undo')).toBe(true)
    expect(view.state.doc.eq(original)).toBe(true)
    expect(session.canMoveHistory('undo')).toBe(false)
    expect(handle.moveHistory?.('redo')).toBe(true)
    expect(view.state.doc.eq(recolored)).toBe(true)

    view.dispatch(view.state.tr.setSelection(new AllSelection(view.state.doc)))
    expect(session.setTextColor(null)).toBe(true)
    expect(view.dom.querySelector('[data-visual-text-color]')).toBeNull()
    expect(view.dom.querySelector('strong')).toHaveTextContent('Red')
    expect(onChange.mock.lastCall?.[0]).toBe('**Red** and [Guide](/help)')
    expect(handle.moveHistory?.('undo')).toBe(true)
    expect(view.state.doc.eq(recolored)).toBe(true)
  })

  it('stores color at the caret without writing or adding history until text is typed', () => {
    const { view, handle, onChange, ...session } = editor('A')
    view.dispatch(
      view.state.tr.setSelection(TextSelection.create(view.state.doc, 2)),
    )

    expect(session.setTextColor('#2020d0')).toBe(true)
    expect(session.getTextColor()).toBe('#2020d0')
    expect(onChange).not.toHaveBeenCalled()
    expect(session.canMoveHistory('undo')).toBe(false)

    view.dispatch(view.state.tr.insertText('B'))
    expect(
      view.dom.querySelector('[data-visual-text-color="#2020d0"]'),
    ).toHaveTextContent('B')
    expect(session.setTextColor(null)).toBe(true)
    expect(session.getTextColor()).toBeNull()
    view.dispatch(view.state.tr.insertText('C'))
    expect(
      view.dom.querySelector('[data-visual-text-color="#2020d0"]'),
    ).toHaveTextContent(/^B$/)
    expect(view.state.doc.textContent).toBe('ABC')
    expect(handle.moveHistory?.('undo')).toBe(true)
    expect(view.state.doc.textContent).toBe('AB')
    expect(handle.moveHistory?.('undo')).toBe(true)
    expect(view.state.doc.textContent).toBe('A')
  })

  it('reparses a native edit inside a color span after CSSOM normalizes its style', () => {
    const { view } = editor('<span style="color: #aa4433">**Word**</span>')
    const native = view.dom.cloneNode(true) as HTMLElement
    const span = native.querySelector<HTMLSpanElement>(
      '[data-visual-text-color]',
    )!
    expect(span.style.color).toBe('rgb(170, 68, 51)')
    span.textContent = 'Edited'
    const edited = ProseMirrorDOMParser.fromSchema(visualSchema).parse(native)
    expect(
      edited.eq(
        readVisualDraft('<span style="color: #aa4433">**Edited**</span>').doc,
      ),
    ).toBe(true)
  })

  it('keeps selected table cells, alignment and column widths intact', () => {
    const source = [
      '| Header | Other |',
      '| :--- | ---: |',
      '| Body | Untouched |',
      '<!-- leafwiki:table-widths=180,0 -->',
    ].join('\n')
    const { view, onChange, ...session } = editor(source)
    const doc = view.state.doc
    const table = doc.firstChild!
    const map = TableMap.get(table)
    view.dispatch(
      view.state.tr.setSelection(
        CellSelection.create(
          doc,
          1 + map.positionAt(0, 0, table),
          1 + map.positionAt(1, 0, table),
        ),
      ),
    )
    expect(session.setTextColor('#1d4ed8')).toBe(true)
    expect(view.state.selection).toBeInstanceOf(CellSelection)
    expect(
      view.dom.querySelector('th:first-child [data-visual-text-color]'),
    ).toHaveTextContent('Header')
    expect(
      view.dom.querySelector('td:first-child [data-visual-text-color]'),
    ).toHaveTextContent('Body')
    expect(
      view.dom.querySelector('td:last-child [data-visual-text-color]'),
    ).toBeNull()
    expect(view.dom.querySelector('td:last-child')).toHaveAttribute(
      'data-align',
      'right',
    )
    expect(onChange.mock.lastCall?.[0]).toContain(
      '<!-- leafwiki:table-widths=180,0 -->',
    )
    expect(
      readVisualDraft(onChange.mock.lastCall![0]).doc.eq(view.state.doc),
    ).toBe(true)
  })

  it('applies only to eligible text and leaves code blocks and protected source intact', () => {
    const code = '~~~js\nconst x = 1\n~~~'
    const html = '<div>Raw source</div>'
    const { view, onChange, ...session } = editor(
      `Eligible\n\n${code}\n\n${html}`,
    )
    const { doc } = view.state
    view.dispatch(
      view.state.tr.setSelection(
        TextSelection.create(doc, doc.firstChild!.nodeSize + 1),
      ),
    )
    expect(session.canSetTextColor()).toBe(false)
    expect(session.setTextColor('#cc4422')).toBe(false)

    view.dispatch(view.state.tr.setSelection(new AllSelection(doc)))
    expect(session.setTextColor('#cc4422')).toBe(true)
    expect(
      view.dom.querySelector('[data-visual-text-color]'),
    ).toHaveTextContent('Eligible')
    expect(view.dom.querySelector('pre [data-visual-text-color]')).toBeNull()
    expect(onChange.mock.lastCall?.[0]).toContain(code)
    expect(onChange.mock.lastCall?.[0]).toContain(html)
  })

  it('rejects invalid input and defers color while composition is active', () => {
    const { view, onChange, ...session } = editor('Text')
    expect(session.setTextColor('var(--text-color)')).toBe(false)
    fireEvent.compositionStart(view.dom)
    expect(session.canSetTextColor()).toBe(false)
    expect(session.getTextColor()).toBeNull()
    expect(session.setTextColor('#cc4422')).toBe(false)
    expect(onChange).not.toHaveBeenCalled()
    expect(session.canMoveHistory('undo')).toBe(false)
  })

  it('keeps the color and text formatting across the Wiki clipboard', () => {
    const source = editor(
      '<span style="color: #5200ad">**Violet** [Guide](/help)</span>',
    )
    source.view.dispatch(
      source.view.state.tr.setSelection(
        new AllSelection(source.view.state.doc),
      ),
    )
    const data = clipboard()
    fireEvent.copy(source.view.dom, { clipboardData: data })
    expect(data.getData('application/x-leafwiki-markdown')).toContain(
      '<span style="color: #5200ad">',
    )
    expect(data.getData('text/html')).toContain(
      'data-visual-text-color="#5200ad"',
    )

    const target = editor('')
    fireEvent.paste(target.view.dom, { clipboardData: data })
    expect(target.view.state.doc.eq(source.view.state.doc)).toBe(true)
  })

  it.each([
    '<p><span style="color: rgb(250, 10, 24); font-size: 40px">Warning</span></p>',
    '<table><tr><td><span style="color: #fa0a18; font-size: 40px">Warning</span></td></tr></table>',
  ])(
    'imports the text color from compatible HTML while discarding unrelated CSS',
    (html) => {
      const { view, onChange } = editor('')
      fireEvent.paste(view.dom, {
        clipboardData: clipboard({ 'text/html': html }),
      })
      expect(
        view.dom.querySelector('[data-visual-text-color="#fa0a18"]'),
      ).toHaveTextContent('Warning')
      expect(onChange.mock.lastCall?.[0]).not.toContain('font-size')
      expect(
        readVisualDraft(onChange.mock.lastCall![0]).doc.firstChild?.eq(
          view.state.doc.firstChild!,
        ),
      ).toBe(true)
    },
  )

  it('does not carry unrelated CSS or unsupported color expressions through paste', () => {
    const { view, onChange } = editor('')
    const unsafe =
      '<span style="color: var(--palette); background-image: url(https://example.invalid/x)">Plain</span>'
    fireEvent.paste(view.dom, {
      clipboardData: clipboard({ 'text/html': unsafe }),
    })
    expect(view.state.doc.firstChild?.firstChild?.marks).toEqual([])
    expect(view.dom.querySelector('[data-visual-text-color]')).toBeNull()
    expect(onChange.mock.lastCall?.[0]).toBe('Plain')
  })
})
