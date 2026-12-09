import { fireEvent } from '@testing-library/dom'
import { AllSelection, TextSelection } from 'prosemirror-state'
import { readVisualDraft } from './model'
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
  return { view: session.view, onChange }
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

describe('visual clipboard', () => {
  it.each(['copy', 'cut'] as const)(
    'preserves links, image width, tasks, list starts and table alignment on %s',
    (operation) => {
      const source = editor(
        [
          '[Wiki](/guide) and [Attachment](/assets/p1/example.docx)',
          '![Example](/assets/p1/example.png){width=62.5%}',
          '- [x] Done\n- [ ] Pending',
          '4. Four\n5. Five',
          '| Left | Right |\n| :--- | ---: |\n| a | b |',
        ].join('\n\n'),
      )
      source.view.dispatch(
        source.view.state.tr.setSelection(
          new AllSelection(source.view.state.doc),
        ),
      )
      expect(source.view.dom.querySelector('a[href]')).toBeNull()
      const original = source.view.state.doc
      const data = clipboard()
      fireEvent[operation](source.view.dom, { clipboardData: data })

      const target = editor('')
      fireEvent.paste(target.view.dom, { clipboardData: data })

      expect(target.view.state.doc.eq(original)).toBe(true)
      expect(source.view.state.doc.textContent).toBe(
        operation === 'cut' ? '' : original.textContent,
      )
      expect(data.getData('text/html')).toContain('href="/guide"')
      expect(data.getData('text/html')).toContain(
        'href="/assets/p1/example.docx"',
      )
    },
  )

  it('keeps a reference link usable when copying its label without the definitions', () => {
    const source = editor('[Reference][id]\n\n[id]: /guide\n')
    source.view.dispatch(
      source.view.state.tr.setSelection(
        TextSelection.create(source.view.state.doc, 1, 10),
      ),
    )
    const data = clipboard()
    fireEvent.copy(source.view.dom, { clipboardData: data })
    expect(data.getData('application/x-leafwiki-markdown')).toBe(
      '[Reference](/guide)',
    )

    const target = editor('')
    fireEvent.paste(target.view.dom, { clipboardData: data })
    expect(target.onChange.mock.lastCall?.[0]).toBe('[Reference](/guide)')
  })

  it.each([
    { text: 'From plain text', expected: 'From plain text' },
    { text: '', expected: 'Existing text' },
  ])(
    'falls back without deleting the selected text when rich HTML is empty ($expected)',
    ({ text, expected }) => {
      const target = editor('Existing text')
      target.view.dispatch(
        target.view.state.tr.setSelection(
          new AllSelection(target.view.state.doc),
        ),
      )
      const data = clipboard({
        'text/html': '<style>p { color: red }</style>',
        'text/plain': text,
      })
      fireEvent.paste(target.view.dom, { clipboardData: data })

      expect(target.view.state.doc.textContent).toBe(expected)
      if (!text) expect(target.onChange).not.toHaveBeenCalled()
    },
  )

  it('uses plain text with the browser paste-without-formatting shortcut', () => {
    const source = editor('**Formatted** [link](/guide)')
    source.view.dispatch(
      source.view.state.tr.setSelection(
        new AllSelection(source.view.state.doc),
      ),
    )
    const data = clipboard()
    fireEvent.copy(source.view.dom, { clipboardData: data })
    const target = editor('')

    fireEvent.keyDown(target.view.dom, {
      key: 'V',
      code: 'KeyV',
      keyCode: 86,
      ctrlKey: true,
      shiftKey: true,
    })
    fireEvent.paste(target.view.dom, { clipboardData: data })

    expect(
      target.view.state.doc.eq(readVisualDraft('Formatted link').doc),
    ).toBe(true)
  })

  it('keeps the selection when paste without formatting has only rich data', () => {
    const target = editor('Existing text')
    target.view.dispatch(
      target.view.state.tr.setSelection(
        new AllSelection(target.view.state.doc),
      ),
    )
    const data = clipboard({
      'application/x-leafwiki-markdown': '![Example](/assets/p1/example.png)',
      'text/html': '<img src="/assets/p1/example.png" alt="Example">',
    })
    fireEvent.keyDown(target.view.dom, {
      key: 'V',
      code: 'KeyV',
      keyCode: 86,
      ctrlKey: true,
      shiftKey: true,
    })
    fireEvent.paste(target.view.dom, { clipboardData: data })

    expect(target.view.state.doc.textContent).toBe('Existing text')
    expect(target.onChange).not.toHaveBeenCalled()
  })

  it.each([
    '[Bad](javascript:bad)',
    '<iframe src="https://example.test"></iframe>',
  ])(
    'rejects unsupported or unsafe input on the custom clipboard format (%s)',
    (untrusted) => {
      const target = editor('')
      const data = clipboard({
        'application/x-leafwiki-markdown': untrusted,
        'text/html': '<p>Safe fallback</p>',
        'text/plain': 'Safe fallback',
      })
      fireEvent.paste(target.view.dom, { clipboardData: data })

      expect(target.onChange.mock.lastCall?.[0]).toBe('Safe fallback')
    },
  )
})
