import { fireEvent, render, waitFor } from '@testing-library/react'
import { redo, undo } from 'prosemirror-history'
import { AllSelection, TextSelection } from 'prosemirror-state'
import { CellSelection } from 'prosemirror-tables'
import type { EditorView } from 'prosemirror-view'
import { MemoryRouter } from 'react-router'
import { focusDocumentBody } from '../editor/visual/bodyCaret'
import { openLiveEditor } from './liveEditor'
import { runInlineCommand } from './inlineCommandActions'
import { visualFormatState } from '../editor/visual/visualFormatState'
import { matches, replaceMatches } from './inlineFindMatches'
import { tableGrid } from './liveTable'
import { readLiveDraft, sameProtectedBlocks } from './protectedMarkdown'

let view: EditorView
let editor: ReturnType<typeof openLiveEditor> | undefined
function captureView(instance: EditorView) {
  view = instance
}

vi.mock('prosemirror-view', async (importOriginal) => {
  const original = await importOriginal<typeof import('prosemirror-view')>()
  return {
    ...original,
    EditorView: class extends original.EditorView {
      constructor(...args: ConstructorParameters<typeof original.EditorView>) {
        super(...args)
        captureView(this)
      }
    },
  }
})

function start(
  content: string,
  editable = true,
  tools?: Pick<
    Parameters<typeof openLiveEditor>[2],
    | 'inline'
    | 'onSelectionTools'
    | 'onTablePaste'
    | 'offerPasteUndo'
    | 'onPlainPasteChange'
  >,
) {
  const options = {
    label: 'Live document',
    editable,
    ...tools,
    onChange: vi.fn(),
    onSelection: vi.fn(),
    onInvalid: vi.fn(),
    onComposition: vi.fn(),
  }
  editor = openLiveEditor(document.body, content, options)
  return { ...options, live: editor }
}

function paste(markdown: string) {
  fireEvent.paste(view.dom, {
    clipboardData: {
      getData: (format: string) =>
        format === 'text/plain' ? markdown : '<b>ignore</b>',
    },
  })
}

function select(from: number, to = from) {
  view.dispatch(
    view.state.tr.setSelection(TextSelection.create(view.state.doc, from, to)),
  )
}

function positionOf(value: string) {
  let result = -1
  view.state.doc.descendants((node, pos) => {
    if (node.isText && node.text === value) result = pos
  })
  expect(result).toBeGreaterThan(0)
  return result
}

beforeEach(() => {
  Object.defineProperties(Range.prototype, {
    getClientRects: { configurable: true, value: () => [] },
    getBoundingClientRect: { configurable: true, value: () => new DOMRect() },
  })
})

afterEach(() => {
  editor?.destroy()
  editor = undefined
  vi.restoreAllMocks()
  Reflect.deleteProperty(Range.prototype, 'getClientRects')
  Reflect.deleteProperty(Range.prototype, 'getBoundingClientRect')
})

describe('live Markdown editor', () => {
  it('repairs a missed mouse click after refocusing without taking over a drag or touch', () => {
    const { onChange } = start('__Legacy__\n\nFinal review', true, {
      inline: true,
    })
    view.focus()
    const lines = view.dom.querySelectorAll('p')
    const startPos = positionOf('Legacy')
    const end = positionOf('Final review') + 12
    const hit = vi
      .spyOn(view, 'posAtCoords')
      .mockReturnValue({ pos: end, inside: end - 13, affinity: 0 })
    const click = (extra = {}) =>
      fireEvent(
        lines[1],
        new PointerEvent('click', {
          pointerType: 'mouse',
          detail: 1,
          bubbles: true,
          ...extra,
        }),
      )
    select(startPos, startPos + 3)
    click()
    expect(view.state.selection.empty).toBe(false)
    select(startPos)
    click({ pointerType: 'touch' })
    click({ shiftKey: true })
    click({ detail: 2 })
    expect(hit).not.toHaveBeenCalled()
    hit.mockReturnValueOnce({ pos: startPos, inside: 0, affinity: 0 })
    click()
    expect(view.state.selection.from).toBe(startPos)
    click()
    expect(view.state.selection.from).toBe(end)
    expect(lines[1].contains(document.getSelection()?.anchorNode ?? null)).toBe(
      true,
    )
    expect(onChange).not.toHaveBeenCalled()
    expect(undo(view.state)).toBe(false)
  })
  it('reserves assigned suffixes across nested and top-level headings after remote changes', () => {
    const source = '## 部署\n\n> #### 部署\n\n部署-1\n---\n\n## 部署'
    const { live, onChange } = start(source, true, { inline: true })
    const ids = () =>
      Array.from(view.dom.querySelectorAll('h2,h4'), (n) => n.id)
    expect(ids()).toEqual(['部署', '部署-1', '部署-1-1', '部署-2'])
    expect(live.applyRemote('## 部署\n\n## 部署-1\n\n## 部署')).toBe(true)
    expect(ids()).toEqual(['部署', '部署-1', '部署-2'])
    expect(onChange).not.toHaveBeenCalled()
  })

  it('keeps heading anchors through presence, peer updates and local typing only on inline pages', () => {
    const source = '## **通告**\n\n#### 通告\n\n通告\n===\n\nCafé\n---'
    const { live, onChange } = start(source, true, { inline: true })
    const ids = () =>
      Array.from(
        view.dom.querySelectorAll('[data-leafwiki-generated-id]'),
        (n) => n.id,
      )
    expect(ids()).toEqual(['通告', '通告-1', '通告-2', 'cafe'])
    live.setPeers([
      {
        clientId: 'abc',
        username: 'Lin',
        color: '#123456',
        anchor: 1,
        head: 2,
      },
    ])
    expect(ids()).toEqual(['通告', '通告-1', '通告-2', 'cafe'])
    expect(live.applyRemote(source.replace('**通告**', '计划'))).toBe(true)
    expect(ids()).toEqual(['计划', '通告', '通告-1', 'cafe'])
    expect(onChange).not.toHaveBeenCalled()
    view.dispatch(view.state.tr.insertText('新', 1))
    expect(ids()[0]).toBe('新计划')
    expect(onChange).toHaveBeenCalledExactlyOnceWith(
      source.replace('**通告**', '新计划'),
    )
    live.destroy()
    start(source)
    expect(ids()).toHaveLength(0)
  })

  it('gives the preview exclusive ownership of anchors until switching back', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    host.hidden = true
    const onChange = vi.fn()
    editor = openLiveEditor(host, '## 标题', {
      inline: true,
      editable: true,
      label: 'Body',
      onChange,
      onSelection: vi.fn(),
      onInvalid: vi.fn(),
    })
    const heading = () => host.querySelector('h2')
    try {
      expect(heading()).not.toHaveAttribute('id')
      host.hidden = false
      await waitFor(() => expect(heading()).toHaveAttribute('id', '标题'))
      host.hidden = true
      await waitFor(() => expect(heading()).not.toHaveAttribute('id'))
      expect(editor.applyRemote('## 新标题')).toBe(true)
      expect(heading()).not.toHaveAttribute('id')
      host.hidden = false
      await waitFor(() => expect(heading()).toHaveAttribute('id', '新标题'))
      expect(onChange).not.toHaveBeenCalled()
    } finally {
      host.remove()
    }
  })

  it('reports the current caret only when an editor is focused and outside composition', () => {
    const { live, onSelection } = start('正文', true, { inline: true })
    expect(live.focusedSelection()).toBeUndefined()
    view.focus()
    expect(onSelection).toHaveBeenLastCalledWith(1, 1)
    select(1, 3)
    expect(live.focusedSelection()).toEqual({ anchor: 1, head: 3 })
    fireEvent.compositionStart(view.dom)
    expect(live.focusedSelection()).toBeUndefined()
    fireEvent.compositionEnd(view.dom, { data: '' })
    live.setEditable(false)
    expect(live.focusedSelection()).toBeUndefined()
    live.destroy()
    editor = undefined
    expect(live.focusedSelection()).toBeUndefined()
  })

  it('distinguishes peers sharing the same caret and removes labels with their widgets', () => {
    const { live, onChange } = start('一行正文', true, { inline: true })
    const base = { head: 2, anchor: 2, color: '#1d4ed8' }
    live.setPeers([
      { ...base, clientId: 'a', username: '阿明' },
      { ...base, clientId: 'b', username: '小林' },
    ])
    const [alice, bob] =
      view.dom.querySelectorAll<HTMLElement>('.live-peer-caret')
    alice.scrollIntoView = vi.fn()
    bob.scrollIntoView = vi.fn()
    expect(live.locate(2, 'absent')).toBe(false)
    expect(live.locate(2, 'a')).toBe(true)
    expect(alice).toHaveAttribute('data-located')
    expect(live.locate(2, 'b')).toBe(true)
    expect(alice).not.toHaveAttribute('data-located')
    expect(bob).toHaveAttribute('data-located')
    expect(alice.scrollIntoView).toHaveBeenCalledTimes(1)
    expect(bob.scrollIntoView).toHaveBeenCalledTimes(1)
    expect(view.dom.querySelector('.live-peer-label')).toBeNull()
    expect(document.querySelectorAll('.live-peer-label')).toHaveLength(2)
    expect(view.dom.textContent).toBe('一行正文')
    expect(onChange).not.toHaveBeenCalled()
    live.setPeers([])
    expect(document.querySelector('.live-peer-label')).toBeNull()
    expect(document.body).not.toHaveClass('live-peer-host')
  })

  it.each([true, false])(
    'keeps a pending keyboard selection when a peer moves before selectionchange (inline %s)',
    (inline) => {
      const { live, onChange } = start('Stock 48\n\nFinal review', true, {
        inline,
      })
      view.focus()
      select(9, 8)
      // Chrome has painted the second Shift+Left, but the editor still sees
      // just the last digit until the queued selectionchange is delivered.
      const text = view.dom.querySelector('p')!.firstChild!
      const selection = document.getSelection()!
      selection.setBaseAndExtent(text, 8, text, 6)
      expect(selection.toString()).toBe('48')
      expect(view.state.selection.head).toBe(8)
      live.setPeers([
        {
          clientId: 'a',
          username: 'Lin',
          anchor: 14,
          head: 14,
          color: '#123456',
        },
      ])
      expect(selection.toString()).toBe('48')
      expect(view.state.selection.anchor).toBe(9)
      expect(view.state.selection.head).toBe(7)
      expect(onChange).not.toHaveBeenCalled()
      view.dispatch(view.state.tr.insertText('36'))
      expect(onChange).toHaveBeenCalledExactlyOnceWith(
        'Stock 36\n\nFinal review',
      )
    },
  )

  it('maps the latest native selection through a remote edit without publishing it', () => {
    const { live, onChange } = start('Note\n\nStock 48')
    view.focus()
    const text = view.dom.querySelectorAll('p')[1].firstChild!
    const selection = document.getSelection()!
    selection.setBaseAndExtent(text, 6, text, 8)
    expect(live.applyRemote('New note\n\nStock 48')).toBe(true)
    expect(selection.toString()).toBe('48')
    expect(onChange).not.toHaveBeenCalled()
    view.dispatch(view.state.tr.insertText('24'))
    expect(onChange).toHaveBeenCalledExactlyOnceWith('New note\n\nStock 24')
  })

  it('keeps a collapsed browser caret instead of replacing the previous selection', () => {
    const { live, onChange } = start('Stock 48')
    view.focus()
    select(7, 9)
    document
      .getSelection()!
      .collapse(view.dom.querySelector('p')!.firstChild!, 8)
    live.setPeers([
      { clientId: 'b', username: 'Lin', anchor: 3, head: 4, color: '#123456' },
    ])
    view.dispatch(view.state.tr.insertText(' units'))
    expect(onChange).toHaveBeenCalledExactlyOnceWith('Stock 48 units')
  })

  it('locates a displayed peer without replacing the local selection or focus', () => {
    const { live, onChange, onSelection } = start('第一段\n\n第二段', true, {
      inline: true,
    })
    select(1, 3)
    const focused = document.activeElement
    const selection = view.state.selection
    const peer = {
      clientId: 'abc',
      username: 'Lin',
      color: '#123456',
      anchor: 7,
      head: 9,
    }
    live.setPeers([peer])
    const caret = view.dom.querySelector<HTMLElement>('.live-peer-caret')!
    expect(caret).not.toHaveAttribute('contenteditable', 'false')
    expect(caret).toBeEmptyDOMElement()
    caret.scrollIntoView = vi.fn()
    expect(live.locate(9.5)).toBe(false)
    expect(live.locate(7)).toBe(false)
    expect(live.locate(9)).toBe(true)
    expect(caret.scrollIntoView).toHaveBeenCalledExactlyOnceWith({
      block: 'center',
      inline: 'nearest',
    })
    live.setPeers([])
    expect(live.locate(9)).toBe(false)
    expect(view.state.selection.eq(selection)).toBe(true)
    expect(document.activeElement).toBe(focused)
    expect(onSelection).toHaveBeenCalledTimes(1)
    expect(onChange).not.toHaveBeenCalled()
  })

  it.each([
    ['bold', '**正文**'],
    ['italic', '*正文*'],
    ['strikethrough', '~~正文~~'],
    ['inlineCode', '`正文`'],
  ] as const)(
    'applies %s in place without a second toolbar or collapsing a backward selection',
    (format, expected) => {
      const onSelectionTools = vi.fn()
      const { onChange, onInvalid } = start('正文', true, {
        inline: true,
        onSelectionTools,
      })
      view.focus()
      select(3, 1)
      expect(visualFormatState(view.state).pressed[format]).toBe(false)
      runInlineCommand(view, format)
      expect(view.state.selection.anchor).toBe(3)
      expect(view.state.selection.head).toBe(1)
      expect(onChange).toHaveBeenCalledExactlyOnceWith(expected)
      expect(visualFormatState(view.state).pressed[format]).toBe(true)
      expect(undo(view.state, view.dispatch)).toBe(true)
      expect(onChange).toHaveBeenLastCalledWith('正文')
      expect(onInvalid).not.toHaveBeenCalled()
      expect(onSelectionTools).not.toHaveBeenCalled()
    },
  )

  it('reveals a tapped bare link even while the touch browser still reports :active', async () => {
    const onSelectionTools = vi.fn()
    const { onChange } = start('网址 https://example.org/docs', true, {
      inline: true,
      onSelectionTools,
    })
    vi.spyOn(document.documentElement, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 0, 390, 844),
    )
    vi.spyOn(view, 'coordsAtPos').mockReturnValue({
      left: 140,
      right: 140,
      top: 188,
      bottom: 212,
    })
    const matches = view.dom.matches.bind(view.dom)
    vi.spyOn(view.dom, 'matches').mockImplementation(
      (selector) => selector === ':active' || matches(selector),
    )
    const target = view.dom.querySelector('[data-inline-link]')!
    fireEvent.pointerUp(target, { pointerType: 'touch' })
    fireEvent.click(target)
    select(13)
    const tools = render(onSelectionTools.mock.lastCall?.[0], {
      wrapper: MemoryRouter,
    })
    await waitFor(() => expect(tools.getByRole('link')).toBeVisible())
    expect(tools.getByRole('link')).toHaveAttribute(
      'href',
      'https://example.org/docs',
    )
    expect(onChange).not.toHaveBeenCalled()
  })

  it.each(['composition', 'permissions', 'selection', 'destroy'])(
    'dismisses the link preview on %s without exposing any formatting panel',
    (reason) => {
      const onSelectionTools = vi.fn()
      const { live, onChange } = start('https://example.org', true, {
        inline: true,
        onSelectionTools,
      })
      fireEvent.click(view.dom.querySelector('[data-inline-link]')!)
      expect(onSelectionTools.mock.lastCall?.[0].props.testId).toBe(
        'live-link-tools',
      )
      if (reason === 'composition') fireEvent.compositionStart(view.dom)
      if (reason === 'permissions') live.setEditable(false)
      if (reason === 'selection') select(1, 3)
      if (reason === 'destroy') {
        live.destroy()
        editor = undefined
      }
      expect(onSelectionTools).toHaveBeenLastCalledWith(null)
      expect(onChange).not.toHaveBeenCalled()
    },
  )

  it('does not offer tools to a reader, in the dialog, or inside a fenced code block', () => {
    const onSelectionTools = vi.fn()
    start('正文', false, { inline: true, onSelectionTools })
    select(1, 3)
    editor?.destroy()
    start('正文', true, { onSelectionTools })
    select(1, 3)
    editor?.destroy()
    start('~~~\n正文\n~~~', true, { inline: true, onSelectionTools })
    select(1, 3)
    expect(onSelectionTools).not.toHaveBeenCalled()
  })

  it('maps the caret through a remote edit, preserving remote bytes and undoing only the local change', () => {
    const { live, onChange, onSelection } = start('__old__\r\n\r\nbody\r\n')
    expect(view.dom).toHaveAttribute('aria-label', 'Live document')
    select(9)
    view.dispatch(view.state.tr.insertText('!'))
    expect(onChange).toHaveBeenCalledExactlyOnceWith('__old__\r\n\r\nbod!y\r\n')
    onSelection.mockClear()
    expect(live.applyRemote('__changed__\r\n\r\nbod!y\r\n')).toBe(true)
    expect(view.state.selection.from).toBe(14)
    expect(onSelection).not.toHaveBeenCalled()
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(undo(view.state, view.dispatch)).toBe(true)
    expect(onChange).toHaveBeenLastCalledWith('__changed__\r\n\r\nbody\r\n')
    expect(undo(view.state, view.dispatch)).toBe(false)
  })

  it('retains the local caret and undo history when a remote edit changes paragraphs on both sides', () => {
    const { live, onChange } = start('one\n\ntwo\n\nthree')
    select(9)
    view.dispatch(view.state.tr.insertText('!'))
    expect(live.applyRemote('A\n\ntwo!\n\nC')).toBe(true)
    expect(view.state.selection.from).toBe(8)
    expect(undo(view.state, view.dispatch)).toBe(true)
    expect(onChange).toHaveBeenLastCalledWith('A\n\ntwo\n\nC')
  })

  it('maps the selection through both ends of one paragraph without replaying remote text as input', () => {
    const { live, onChange } = start('甲区库存待核')
    select(3, 5)
    expect(
      live.applyRemote('初盘：甲区库存待核完成', ['初盘：甲区库存待核']),
    ).toBe(true)
    const { from, to } = view.state.selection
    expect(view.state.doc.textBetween(from, to)).toBe('库存')
    expect(onChange).not.toHaveBeenCalled()
  })

  it.each(['24', '14', '124', 'new\n\n12'])(
    'prevents a local undo from replacing a later remote value of %s',
    (remote) => {
      const { live, onChange } = start('48')
      select(1, 3)
      view.dispatch(view.state.tr.insertText('12'))
      expect(live.applyRemote(remote)).toBe(true)
      expect(undo(view.state, view.dispatch)).toBe(false)
      const nativeUndo = new InputEvent('beforeinput', {
        inputType: 'historyUndo',
        cancelable: true,
      })
      view.dom.dispatchEvent(nativeUndo)
      expect(nativeUndo.defaultPrevented).toBe(true)
      expect(onChange).toHaveBeenCalledExactlyOnceWith('12')
    },
  )

  it('always adopts the new Markdown spelling even when only markup or line endings change', () => {
    const { live, onChange } = start('**title**\n\nbody')
    expect(live.applyRemote('__title__\r\n\r\nbody\r\n')).toBe(true)
    expect(onChange).not.toHaveBeenCalled()
    view.dispatch(view.state.tr.insertText('2', 12))
    expect(onChange).toHaveBeenCalledExactlyOnceWith(
      '__title__\r\n\r\nbody2\r\n',
    )
  })

  it('handles empty documents, repeated text, emoji and structural changes without echoing them', () => {
    const { live, onChange } = start('')
    for (const content of [
      'aaaa',
      'aaaaa',
      'aa',
      '🌱',
      '🌴',
      '# Heading\n\n- Item',
      'Paragraph',
      '',
    ]) {
      expect(live.applyRemote(content)).toBe(true)
    }
    expect(onChange).not.toHaveBeenCalled()
    expect(undo(view.state, view.dispatch)).toBe(false)
  })

  it('shows text-only cursors and selections, ignores stale positions and never writes them to Markdown', () => {
    const { live, onChange, onSelection } = start('before')
    const peer = {
      username: '<img src=x>',
      clientId: 'test',
      anchor: 4,
      head: 1,
      color: '#00abcd',
    }
    live.setPeers([peer, { ...peer, head: 500 }, { ...peer, head: 1.5 }])
    expect(view.dom.querySelectorAll('.live-peer-caret')).toHaveLength(1)
    expect(view.dom.querySelector('.live-peer-caret')).toHaveAttribute(
      'data-username',
      peer.username,
    )
    expect(view.dom.textContent).toBe('before')
    expect(view.dom.querySelector('img')).toBeNull()
    expect(view.dom.querySelector('.live-peer-selection')).toHaveTextContent(
      'bef',
    )
    expect(onChange).not.toHaveBeenCalled()
    live.setPeers([])
    expect(view.dom.querySelector('.live-peer-caret')).toBeNull()
    select(3, 5)
    expect(onSelection).toHaveBeenLastCalledWith(3, 5)
    view.dispatch(view.state.tr.insertText('XX'))
    expect(onChange).toHaveBeenCalledExactlyOnceWith('beXXre')
  })

  it('applies Markdown paste as a single undoable change', () => {
    const { onChange, onInvalid } = start('')
    paste('# 标题\n\n**正文**\n\n- [x] 完成\n- [ ] 待办')
    expect(onInvalid).not.toHaveBeenCalled()
    expect(view.dom.querySelector('h1')).toHaveTextContent('标题')
    expect(view.dom.querySelector('strong')).toHaveTextContent('正文')
    expect(view.dom.querySelector('li[data-checked=true]')).toHaveTextContent(
      '完成',
    )
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(undo(view.state, view.dispatch)).toBe(true)
    expect(onChange).toHaveBeenLastCalledWith('')
  })

  it('keeps inline spaces and code literal during paste', () => {
    const { live, onChange } = start('ab')
    select(2)
    paste(' spaced ')
    expect(onChange).toHaveBeenLastCalledWith('a spaced b')
    expect(live.applyRemote('~~~md\none\n~~~')).toBe(true)
    select(1)
    paste('**text**\n# title\n')
    expect(view.dom.querySelector('strong, h1')).toBeNull()
    expect(view.state.doc.textContent).toBe('**text**\n# title\none')
  })

  it('refuses new protected clipboard blocks without losing the current draft', () => {
    const source = '~~~mermaid\ngraph TD\n~~~'
    const { onChange, onInvalid } = start('preserved')
    select(1, 10)
    paste('<script>bad()</script>')
    paste(source)
    expect(onInvalid).toHaveBeenCalledTimes(2)
    expect(onChange).not.toHaveBeenCalled()
    expect(view.state.doc.textContent).toBe('preserved')
  })

  it.each([
    ['mermaid', '  ~~~mermaid\r\nflowchart LR\r\nA --> B\r\n~~~'],
    ['math', '$$\nE = mc^2\n$$'],
    ['math', 'A $$x$$ followed by text.'],
    [
      'html',
      '<section><img src="/assets/x.png"><script>bad()</script></section>',
    ],
    ['reference', '[Guide]:  </assets/1/旧 手册.pdf> "下载"'],
    ['reference', '[^note]:  原始说明'],
    ['special', ':::future-block Title\n\n# Heading inside\n\nBody\n\n:::'],
    ['special', '> [!NOTE]\n> Body'],
  ])(
    'keeps %s as inert source during nearby local and remote edits',
    (kind, source) => {
      const original = '上文\n\n' + source + '\n\n下文\n'
      const { live, onChange, onInvalid } = start(original)
      const atom = view.dom.querySelector('[data-protected-kind]')
      expect(atom).toHaveAttribute('contenteditable', 'false')
      expect(atom).toHaveAttribute('data-protected-kind', kind)
      expect(atom?.textContent).toBe(source)
      expect(atom?.childElementCount).toBe(0)
      expect(view.dom.querySelector('script, img')).toBeNull()
      select(positionOf('下文') + 2)
      view.dispatch(view.state.tr.insertText('甲'))
      const local = original.replace('下文', '下文甲')
      expect(onChange).toHaveBeenCalledExactlyOnceWith(local)
      const remote = local.replace('上文', '上文乙')
      expect(live.applyRemote(remote)).toBe(true)
      expect(view.dom.querySelector('[data-protected-kind]')).toBe(atom)
      expect(view.state.selection.head).toBe(positionOf('下文甲') + 3)
      expect(undo(view.state, view.dispatch)).toBe(true)
      expect(onChange).toHaveBeenLastCalledWith(
        remote.replace('下文甲', '下文'),
      )
      expect(onInvalid).not.toHaveBeenCalled()
    },
  )

  it('rejects deletion, drag moves, source edits, duplication and cross-block paste without discarding valid edits', () => {
    const { onChange, onInvalid } = start('left\n\n$$x$$\n\nright')
    view.dispatch(view.state.tr.insertText('A', 1))
    const doc = view.state.doc
    const pos = doc.child(0).nodeSize
    const atom = doc.child(1)
    view.dispatch(view.state.tr.delete(pos, pos + 1))
    view.dispatch(view.state.tr.delete(pos, pos + 1).insert(0, atom))
    view.dispatch(view.state.tr.setNodeAttribute(pos, 'source', '$$y$$'))
    view.dispatch(view.state.tr.insert(0, atom))
    select(2, positionOf('right') + 1)
    paste('replacement')
    expect(onInvalid).toHaveBeenCalledTimes(5)
    expect(view.state.doc).toBe(doc)
    expect(onChange).toHaveBeenCalledExactlyOnceWith('Aleft\n\n$$x$$\n\nright')
    select(positionOf('right') + 5)
    paste('B')
    expect(onChange).toHaveBeenLastCalledWith('Aleft\n\n$$x$$\n\nrightB')
  })

  it('binds a restored reference definition to the new document, retaining later edits and peer positions', () => {
    const previous = 'top\n\n[附件][Doc]\n\n[Doc]: /assets/p/old.pdf\n\nbottom'
    const { live, onChange } = start(previous)
    const restored = previous.replace('old.pdf', 'new.pdf')
    expect(live.applyRemote(restored)).toBe(true)
    expect(onChange).not.toHaveBeenCalled()
    const pos = positionOf('附件')
    expect(view.state.doc.nodeAt(pos)?.marks[0].attrs.href).toBe(
      '/assets/p/new.pdf',
    )
    const head = positionOf('bottom')
    live.setPeers([
      { username: 'Sam', clientId: 's', color: '#2563eb', anchor: pos, head },
    ])
    expect(view.dom.querySelector('.live-peer-caret')).toHaveAttribute(
      'data-username',
      'Sam',
    )
    expect(view.dom.textContent).not.toContain('Sam')
    expect(view.dom.querySelector('[data-protected-kind]')?.textContent).toBe(
      '[Doc]: /assets/p/new.pdf',
    )
    view.dispatch(view.state.tr.insertText('Z', head))
    expect(onChange).toHaveBeenCalledExactlyOnceWith(
      restored.replace('bottom', 'Zbottom'),
    )
  })

  it('preserves duplicate blocks by occurrence through an inserted paragraph and an edit', () => {
    const repeated = '$$x$$\n\nmiddle\n\n$$x$$\n\nend'
    const { live, onChange } = start(repeated)
    const before = view.state.doc
    const next = 'added\n\n' + repeated
    expect(live.applyRemote(next)).toBe(true)
    expect(view.state.doc.child(1)).toBe(before.child(0))
    expect(view.state.doc.child(3)).toBe(before.child(2))
    view.dispatch(view.state.tr.insertText('X', positionOf('middle')))
    expect(onChange).toHaveBeenCalledExactlyOnceWith(
      next.replace('middle', 'Xmiddle'),
    )
  })

  it.each([
    ['\n', ''],
    ['\n', '\n'],
    ['\r\n', ''],
    ['\r\n', '\r\n'],
  ])(
    'preserves mixed legacy source with %j separators and %j tail',
    (eol, tail) => {
      const original =
        [
          '\uFEFF  # 标题 ##',
          '',
          '上文',
          '',
          '7) 检查',
          '  + [X] 已核对',
          '  + [ ] 待核对',
          '',
          '| 栏目 | 比例 |',
          '| :--- | ---: |',
          '| 数值 | 35% |',
          '<!-- leafwiki:table-widths=160,0 -->',
          '',
          '~~~js title="例子"',
          '  if (a < b) return true',
          '~~~',
          '',
          '下载 [**新版**](</assets/p/手册%20甲.pdf#审批> "初稿") 和 [旧版][ Guide ]',
          '',
          '![细节](</assets/p/花 %23.png> "图注"){width=62.50%}',
          '',
          "[GUIDE]:  </assets/p/旧手册%23.pdf> '留档'",
          '',
          '  ~~~mermaid',
          'flowchart LR',
          'A --> B',
          '~~~',
          '',
          '下文',
        ].join(eol) + tail
      const { live, onChange, onInvalid } = start(original)
      expect(view.dom.querySelector('table')).not.toBeNull()
      expect(view.dom.querySelector('pre code')).toHaveTextContent(
        'if (a < b) return true',
      )
      expect(view.dom.querySelector('img[alt="细节"]')).toHaveAttribute(
        'src',
        expect.stringContaining('花 %23.png'),
      )
      view.dispatch(view.state.tr.insertText('前', positionOf('上文')))
      const local = original.replace('上文', '前上文')
      expect(onChange).toHaveBeenCalledExactlyOnceWith(local)
      const next = local.replace('下文', '后下文')
      expect(live.applyRemote(next)).toBe(true)
      view.dispatch(view.state.tr.insertText('A', positionOf('前上文')))
      expect(onChange).toHaveBeenLastCalledWith(
        next.replace('前上文', 'A前上文'),
      )
      expect(onInvalid).not.toHaveBeenCalled()
    },
  )

  it.each(['editor', 'native DOM'])(
    'replaces the selected stock value via %s without changing any other table bytes',
    async (input) => {
      const original =
        '| Item | Stock | Date |\n| --- | --- | --- |\n| Tea | 48 | 12/16 |\n| Coffee | 80 | 12/17 |'
      const { onChange, onInvalid } = start(original)
      const pos = positionOf('48')
      view.focus()
      select(pos + 2, pos)
      if (input === 'editor') view.dispatch(view.state.tr.insertText('24'))
      else {
        const selection = window.getSelection()!
        expect(selection.toString()).toBe('48')
        const text = selection.anchorNode as Text
        text.replaceData(0, 2, '24')
        selection.collapse(text, 2)
        await waitFor(() => expect(onChange).toHaveBeenCalled())
      }
      expect(onInvalid).not.toHaveBeenCalled()
      expect(onChange).toHaveBeenCalledExactlyOnceWith(
        original.replace('48', '24'),
      )
    },
  )

  it.each(['', '开头蓝色。', '蓝色'])(
    'replaces prose and multiple grids in one reversible change (prefix "%s")',
    (prefix) => {
      const source = [
        ...(prefix ? [prefix, ''] : []),
        '| 标记|分类  |',
        '|:--- |---:|',
        '| 蓝色|  __原样__  |',
        '<!-- leafwiki:table-widths=160,0 -->',
        '',
        '正文 **蓝色**。',
        '',
        '$$',
        'x^2',
        '$$',
        '',
        '|蓝色 | 说明 |',
        '|---:| :----: |',
        '| 蓝色   | `a\\|b` |',
      ].join('\r\n')
      const { onChange, onInvalid } = start(source, true, { inline: true })
      const { doc } = view.state
      const hits = matches(doc, '蓝色', false)
      view.dispatch(replaceMatches(view.state, doc, hits, '浅橘色')!)
      const expected = source.replaceAll('蓝色', '浅橘色')
      expect(onInvalid).not.toHaveBeenCalled()
      expect(onChange).toHaveBeenCalledExactlyOnceWith(expected)
      expect(undo(view.state, view.dispatch)).toBe(true)
      expect(onChange).toHaveBeenLastCalledWith(source)
      expect(redo(view.state, view.dispatch)).toBe(true)
      expect(onChange).toHaveBeenLastCalledWith(expected)
      expect(onChange).toHaveBeenCalledTimes(3)
    },
  )

  it('rejects a whole multi-block replacement if the last grid is ambiguous', () => {
    const source =
      '上文蓝色\n\n|A|B|\n|---|---|\n| 蓝色 |1|\n\n|A|B|C|\n|---|---|---|\n|蓝色| 12 |'
    const { onChange, onInvalid } = start(source, true, { inline: true })
    const { doc } = view.state
    view.dispatch(
      replaceMatches(view.state, doc, matches(doc, '蓝色', false), '橙色')!,
    )
    expect(onInvalid).toHaveBeenCalledTimes(1)
    expect(onChange).not.toHaveBeenCalled()
    expect(view.state.doc).toBe(doc)
    view.dispatch(view.state.tr.insertText('新', 1))
    expect(onChange).toHaveBeenCalledExactlyOnceWith('新' + source)
  })

  it('writes only the edited cell, preserving escaped pipes, empty cells, widths, and remote changes', () => {
    const source = [
      '上文',
      '',
      '| 项目| 原值 |目标| 备注 |',
      '|:---| ---: |---:|:---:|',
      '| A| 48 |20| __重点__ |',
      '| B| 21 || `a\\|b` |',
      '<!-- leafwiki:table-widths=160,0,0,230 -->',
      '',
      '$$\r\nx\r\n$$',
      '',
      '下文',
    ].join('\r\n')
    const { live, onChange, onInvalid } = start(source)
    const pos = positionOf('48')
    view.dispatch(view.state.tr.insertText('12345', pos, pos + 2))
    const first = source.replace('48', '12345')
    expect(onChange).toHaveBeenCalledExactlyOnceWith(first)
    const next = first.replace('|20|', '|40|')
    expect(live.applyRemote(next)).toBe(true)
    const at = positionOf('21')
    view.dispatch(view.state.tr.insertText('a|b', at, at + 2))
    const changed = next.replace('21', 'a\\|b')
    expect(onChange).toHaveBeenLastCalledWith(changed)
    view.dispatch(view.state.tr.insertText('前', positionOf('上文')))
    expect(onChange).toHaveBeenLastCalledWith(changed.replace('上文', '前上文'))
    expect(onInvalid).not.toHaveBeenCalled()
  })

  it.each([true, false])(
    'receives a multi-row change without echoing or overwriting it (editable=%s)',
    (editable) => {
      const source = [
        '## 资料清点',
        '',
        '| 资料 | 篇数 | 审核日期 |',
        '| --- | --- | --- |',
        '| 使用说明 | 12 | 12/16 |',
        '| 常见问题 | 20 | 12/17 |',
        '',
        '备注：按归档时间统计。',
      ].join('\n')
      const { live, onChange } = start(source, editable)
      select(positionOf('12/16') + 2)
      const next = source.replace('12 |', '24 |').replace('20 |', '25 |')
      expect(live.applyRemote(next)).toBe(true)
      expect(view.state.doc.eq(readLiveDraft(next).doc)).toBe(true)
      expect(view.state.selection.head).toBe(positionOf('12/16') + 2)
      expect(onChange).not.toHaveBeenCalled()
      if (!editable) return
      view.dispatch(view.state.tr.insertText('前', positionOf('常见问题')))
      expect(onChange).toHaveBeenCalledExactlyOnceWith(
        next.replace('常见问题', '前常见问题'),
      )
      expect(undo(view.state, view.dispatch)).toBe(true)
      expect(onChange).toHaveBeenLastCalledWith(next)
    },
  )

  it('receives a changed table together with a newly appended paragraph', () => {
    const source = '|A|B|\n|---|---|\n|x|1|\n|y|2|'
    const { live, onChange } = start(source)
    const next = source.replace('|1|', '|3|') + '\n\nNew note'
    expect(live.applyRemote(next)).toBe(true)
    expect(view.state.doc.eq(readLiveDraft(next).doc)).toBe(true)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('fills an empty cell and undoes it without changing surrounding spaces', () => {
    const source = '|A|B|C|\n|---|---|---|\n|x|    ||'
    const { onChange } = start(source)
    let pos = -1
    view.state.doc.descendants((node, start) => {
      if (pos < 0 && node.isTextblock && !node.content.size) pos = start + 1
    })
    expect(pos).toBeGreaterThan(0)
    view.dispatch(view.state.tr.insertText('12', pos))
    const result = source.replace('    ', '  12  ')
    expect(onChange).toHaveBeenCalledExactlyOnceWith(result)
    expect(tableGrid(result)?.structure).toBe(tableGrid(source)?.structure)
    expect(undo(view.state, view.dispatch)).toBe(true)
    expect(onChange).toHaveBeenLastCalledWith(source)
  })

  it('refuses ambiguous table rewrites and leaves tables containing formulas as inert source', () => {
    const table = '|A|B|C|\n|---|---|---|\n|x| 12 |'
    const formula = '|A|B|\n|---|---|\n|y| $$x^2$$ |'
    const source = [table, formula, '下文'].join('\n\n')
    const { onChange, onInvalid } = start(source)
    const pos = positionOf('12')
    view.dispatch(view.state.tr.insertText('3', pos))
    expect(onInvalid).toHaveBeenCalledTimes(1)
    expect(onChange).not.toHaveBeenCalled()
    expect(
      view.dom.querySelector('[data-protected-kind="math"]')?.textContent,
    ).toBe(formula)
    view.dispatch(view.state.tr.insertText('后', positionOf('下文')))
    expect(onChange).toHaveBeenCalledExactlyOnceWith(
      source.replace('下文', '后下文'),
    )
  })

  it('checks exact protected order, multiplicity and CRLF in a candidate merge', () => {
    const a = '$$\r\nx\r\n$$'
    const b = '[Doc]: /assets/p/file.pdf'
    const body = [a, b, a].join('\n\n')
    expect(sameProtectedBlocks(body, '前\n\n' + body, body + '\n\n后')).toBe(
      true,
    )
    expect(sameProtectedBlocks(body, [b, a, a].join('\n\n'))).toBe(false)
    expect(sameProtectedBlocks(body, [a, b].join('\n\n'))).toBe(false)
    expect(sameProtectedBlocks(body, body.replace(/\r\n/g, '\n'))).toBe(false)
    expect(sameProtectedBlocks(body, body.replace('file', 'other'))).toBe(false)
    expect(readLiveDraft(body).doc.childCount).toBe(3)
  })

  it('does not replace selected text with the file name of an unsupported attachment', () => {
    const { onChange, onInvalid } = start('keep')
    select(1, 5)
    fireEvent.paste(view.dom, {
      clipboardData: {
        files: [new File([], 'note.txt')],
        getData: () => 'note.txt',
      },
    })
    expect(onInvalid).toHaveBeenCalledTimes(1)
    expect(onChange).not.toHaveBeenCalled()
    expect(view.state.doc.textContent).toBe('keep')
    paste('valid')
    expect(onChange).toHaveBeenCalledExactlyOnceWith('valid')
  })

  it('continues receiving remote updates as a viewer and blocks edits after downgrade', () => {
    const { live, onChange } = start('X', false)
    expect(view.dom).toHaveAttribute('aria-readonly', 'true')
    view.dispatch(view.state.tr.insertText('not allowed'))
    expect(view.state.doc.textContent).toBe('X')
    expect(live.applyRemote('Y')).toBe(true)
    live.setEditable(true)
    expect(view.dom).toHaveAttribute('contenteditable', 'true')
    view.dispatch(view.state.tr.insertText('!'))
    expect(onChange).toHaveBeenCalledTimes(1)
    live.setEditable(false)
    expect(view.dom).toHaveAttribute('contenteditable', 'false')
    paste('not allowed')
    view.dispatch(view.state.tr.insertText('not allowed'))
    expect(view.state.doc.textContent).not.toContain('not allowed')
    expect(onChange).toHaveBeenCalledTimes(1)
  })

  it('defers changes during composition, then sends a single completed value', async () => {
    const { live, onChange, onComposition } = start('')
    fireEvent.compositionStart(view.dom)
    expect(onComposition).toHaveBeenCalledWith(true)
    view.dispatch(view.state.tr.insertText('mo'))
    expect(live.applyRemote('stale')).toBe(false)
    view.dispatch(view.state.tr.insertText('墨溪', 1, 3))
    expect(onChange).not.toHaveBeenCalled()
    fireEvent.compositionEnd(view.dom, { data: '墨溪' })
    await waitFor(() => expect(onComposition).toHaveBeenLastCalledWith(false))
    expect(onChange).toHaveBeenCalledExactlyOnceWith('墨溪')
  })

  it('restores the selected text when cancelling a composition', async () => {
    const { onChange, onComposition } = start('保留')
    select(1, 3)
    fireEvent.compositionStart(view.dom)
    view.dispatch(view.state.tr.deleteSelection())
    fireEvent.compositionEnd(view.dom, { data: '' })
    await waitFor(() => expect(onComposition).toHaveBeenLastCalledWith(false))
    expect(view.state.doc.textContent).toBe('保留')
    expect(onChange).not.toHaveBeenCalled()
  })

  it.each([
    ['[春季说明](/guide "春")', 1, 3, '说明'],
    ['==春季说明==', 2, 4, '春明'],
    ['[春季](/a)[说明](/b)', 2, 4, '春x明'],
  ] as const)(
    'discards native cancellation artifacts in %s',
    async (source, from, to, native) => {
      const { onChange, onComposition, live } = start(source, true, {
        inline: true,
      })
      select(from, to)
      const original = view.state
      fireEvent.compositionStart(view.dom)
      view.dispatch(view.state.tr.insertText('xia'))
      expect(live.applyRemote('远端更新')).toBe(false)
      fireEvent.compositionEnd(view.dom, { data: '' })
      // The final native mutation may strip the remaining marks or leave a key.
      view.dispatch(
        view.state.tr.insertText(native, 1, view.state.doc.content.size - 1),
      )
      await waitFor(() => expect(onComposition).toHaveBeenLastCalledWith(false))
      expect(view.state.doc.eq(original.doc)).toBe(true)
      expect(view.state.selection.eq(original.selection)).toBe(true)
      expect(undo(view.state, view.dispatch)).toBe(false)
      expect(onChange).not.toHaveBeenCalled()
      expect(live.applyRemote('远端更新')).toBe(true)
      expect(view.state.doc.textContent).toBe('远端更新')
    },
  )

  it('keeps a late selection even when the IME collapses it before editing', async () => {
    const { onChange, onComposition } = start('[春季说明](/guide)')
    fireEvent.compositionStart(view.dom)
    select(1, 3)
    select(1)
    view.dispatch(view.state.tr.delete(1, 3))
    fireEvent.compositionEnd(view.dom, { data: '' })
    await waitFor(() => expect(onComposition).toHaveBeenLastCalledWith(false))
    expect(view.state.doc.textContent).toBe('春季说明')
    expect(view.state.selection).toMatchObject({ from: 1, to: 3 })
    expect(onChange).not.toHaveBeenCalled()
  })

  it.each(['keydown', 'beforeinput'])(
    'keeps ordinary %s just after cancellation',
    async (event) => {
      const { onChange, onComposition } = start('春季说明')
      select(1, 3)
      fireEvent.compositionStart(view.dom)
      view.dispatch(view.state.tr.deleteSelection())
      fireEvent.compositionEnd(view.dom, { data: '' })
      if (event === 'keydown') fireEvent.keyDown(view.dom, { key: 'a' })
      else
        fireEvent(
          view.dom,
          new InputEvent('beforeinput', {
            bubbles: true,
            inputType: 'insertText',
            data: 'a',
          }),
        )
      view.dispatch(view.state.tr.insertText('a'))
      await waitFor(() => expect(onComposition).toHaveBeenLastCalledWith(false))
      expect(onChange).toHaveBeenCalledExactlyOnceWith('a说明')
      expect(view.state.doc.textContent).toBe('a说明')
    },
  )

  it('keeps a confirmed replacement when the next composition is cancelled before the timer fires', async () => {
    const { onChange, onComposition } = start('春季说明')
    select(1, 3)
    fireEvent.compositionStart(view.dom)
    view.dispatch(view.state.tr.insertText('夏季'))
    fireEvent.compositionEnd(view.dom, { data: '夏季' })
    select(3, 5)
    fireEvent.compositionStart(view.dom)
    view.dispatch(view.state.tr.deleteSelection())
    fireEvent.compositionEnd(view.dom, { data: '' })
    await waitFor(() => expect(onComposition).toHaveBeenLastCalledWith(false))
    expect(onChange).toHaveBeenCalledExactlyOnceWith('夏季说明')
    expect(view.state.doc.textContent).toBe('夏季说明')
    view.dispatch(view.state.tr.deleteSelection())
    expect(onChange).toHaveBeenLastCalledWith('夏季')
  })
})

describe('direct typing on the inline page', () => {
  function type(text: string) {
    const { from, to } = view.state.selection
    const normal = () => view.state.tr.insertText(text, from, to)
    const handled = view.someProp('handleTextInput', (fn) =>
      fn(view, from, to, text, normal),
    )
    if (!handled) view.dispatch(normal())
  }
  const key = (key: string, shiftKey = false) =>
    fireEvent.keyDown(view.dom, { key, shiftKey })
  it.each(['# 评审纪要', '# 评审纪要\r\n', '评审纪要\n======\n'])(
    'starts typing below %j without creating a phantom change or undo step',
    (source) => {
      const { onChange, onInvalid } = start(source, true, { inline: true })
      expect(view.hasFocus()).toBe(false)
      expect(focusDocumentBody(view)).toBe(true)
      expect(view.state.selection.$from.parent.type.name).toBe('paragraph')
      expect(onChange).not.toHaveBeenCalled()
      expect(undo(view.state, view.dispatch)).toBe(false)
      type('正文')
      expect(view.dom.querySelector('h1')).toHaveTextContent('评审纪要')
      expect(view.dom.querySelector('p')).toHaveTextContent('正文')
      expect(onChange).toHaveBeenCalledTimes(1)
      expect(undo(view.state, view.dispatch)).toBe(true)
      expect(view.state.selection.$from.parent.type.name).toBe('paragraph')
      expect(onChange).toHaveBeenLastCalledWith(source)
      expect(undo(view.state, view.dispatch)).toBe(false)
      expect(onInvalid).not.toHaveBeenCalled()
    },
  )

  it('replaces only the generated heading when typing a first H1', () => {
    const { onChange, onInvalid } = start('# 回访记录', true, { inline: true })
    focusDocumentBody(view, true)
    type('#')
    type(' ')
    expect(view.dom.querySelectorAll('h1')).toHaveLength(1)
    type('访谈纪要')
    expect(onChange).toHaveBeenLastCalledWith('# 访谈纪要')
    key('Enter')
    type('#')
    type(' ')
    type('附录')
    expect(view.dom.querySelectorAll('h1')).toHaveLength(2)
    expect(onInvalid).not.toHaveBeenCalled()
  })
  it('replaces the generated title and undoes an entire paste in one step', () => {
    const { onChange } = start('# 回访记录', true, { inline: true })
    focusDocumentBody(view, true)
    paste('# 访谈纪要\n\n正文\n\n# 附录')
    expect(onChange).toHaveBeenLastCalledWith('# 访谈纪要\n\n正文\n\n# 附录')
    expect(undo(view.state, view.dispatch)).toBe(true)
    expect(onChange).toHaveBeenLastCalledWith('# 回访记录')
    expect(undo(view.state, view.dispatch)).toBe(false)
    expect(redo(view.state, view.dispatch)).toBe(true)
    expect(view.dom.querySelectorAll('h1')).toHaveLength(2)
  })
  it.each(['existing', 'remote', 'edited', 'body'])(
    'preserves the original heading after %s content',
    (kind) => {
      const { live } = start('# 回访记录', true, { inline: true })
      focusDocumentBody(view, kind !== 'existing')
      if (kind === 'remote') expect(live.applyRemote('# 对方修改')).toBe(true)
      if (kind === 'edited') {
        select(1)
        type('新')
        focusDocumentBody(view)
      }
      if (kind === 'body') {
        type('正文')
        key('Enter')
      }
      paste('# 访谈纪要')
      expect(view.dom.querySelectorAll('h1')).toHaveLength(2)
    },
  )

  it('keeps the caret in the temporary body across a remote title change and paste undo', () => {
    const { live, onChange } = start('# 原题', true, { inline: true })
    focusDocumentBody(view)
    expect(live.applyRemote('# 新的标题')).toBe(true)
    expect(view.state.selection.$from.parent.type.name).toBe('paragraph')
    expect(onChange).not.toHaveBeenCalled()
    paste('## 议题\n\n**本周**')
    expect(view.dom.querySelector('h1')).toHaveTextContent('新的标题')
    expect(view.dom.querySelector('h2')).toHaveTextContent('议题')
    expect(view.dom.querySelector('strong')).toHaveTextContent('本周')
    expect(undo(view.state, view.dispatch)).toBe(true)
    expect(onChange).toHaveBeenLastCalledWith('# 新的标题')
    expect(view.state.selection.$from.parent.type.name).toBe('paragraph')
  })

  it('distinguishes clicks below the title from intentional heading edits and selections', () => {
    const { onChange } = start('# 标题', true, { inline: true })
    const title = view.dom.querySelector('h1')!
    vi.spyOn(title, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 0, 300, 50),
    )
    select(3)
    fireEvent.click(title, { clientY: 20 })
    fireEvent.click(view.dom, { clientY: 20 })
    expect(view.state.selection.head).toBe(3)
    select(1, 3)
    fireEvent.click(view.dom, { clientY: 130 })
    expect(view.state.selection.empty).toBe(false)
    select(3)
    fireEvent.click(view.dom, { clientY: 130 })
    expect(view.hasFocus()).toBe(true)
    expect(onChange).not.toHaveBeenCalled()
    type('第一行')
    expect(onChange).toHaveBeenLastCalledWith('# 标题\n\n第一行')
    select(3)
    fireEvent.click(title, { clientY: 20 })
    type('二')
    expect(onChange).toHaveBeenLastCalledWith('# 标题二\n\n第一行')
  })

  it('does not focus a hidden or read-only view or interrupt an IME', async () => {
    const { live, onChange, onComposition } = start('# 原文', false, {
      inline: true,
    })
    expect(focusDocumentBody(view)).toBe(false)
    live.setEditable(true)
    view.dom.hidden = true
    expect(focusDocumentBody(view)).toBe(false)
    view.dom.hidden = false
    fireEvent.compositionStart(view.dom)
    expect(focusDocumentBody(view)).toBe(false)
    fireEvent.compositionEnd(view.dom, { data: '' })
    await waitFor(() => expect(onComposition).toHaveBeenLastCalledWith(false))
    expect(onChange).not.toHaveBeenCalled()
  })

  it.each([
    ['# ', 'h1'],
    ['###### ', 'h6'],
    ['> ', 'blockquote'],
    ['- ', 'ul li'],
    ['* ', 'ul li'],
    ['+ ', 'ul li'],
    ['4. ', 'ol[start="4"] li'],
    ['1) ', 'ol li'],
    ['[] ', 'li.visual-editor__task'],
    ['[X] ', 'li.visual-editor__task'],
  ])(
    'starts an editable block with %s and undoes only that conversion',
    (prefix, selector) => {
      const { onChange, onInvalid } = start('', true, { inline: true })
      type(prefix)
      expect(onInvalid).not.toHaveBeenCalled()
      expect(view.dom.querySelector(selector)).not.toBeNull()
      expect(onChange).toHaveBeenCalledTimes(1)
      type('段落')
      expect(view.dom.querySelector(selector)).toHaveTextContent('段落')
      expect(
        readLiveDraft(onChange.mock.lastCall![0]).doc.eq(view.state.doc),
      ).toBe(true)
      expect(undo(view.state, view.dispatch)).toBe(true)
      expect(view.dom.querySelector(selector)).not.toBeNull()
      expect(undo(view.state, view.dispatch)).toBe(true)
      expect(view.state.doc.textContent).toBe(prefix)
      expect(view.dom.querySelector(selector)).toBeNull()
      expect(redo(view.state, view.dispatch)).toBe(true)
      expect(view.dom.querySelector(selector)).not.toBeNull()
    },
  )
  it('recognizes a checked item one keystroke at a time and continues unchecked', () => {
    const { onChange, onInvalid } = start('', true, { inline: true })
    for (const value of '- [x] 完成') type(value)
    expect(view.dom.querySelector('input')).toBeChecked()
    key('Enter')
    type('待办')
    expect(view.dom.querySelectorAll('input')[1]).not.toBeChecked()
    key('Enter')
    key('Enter')
    type('结语')
    expect(onChange.mock.lastCall![0]).toBe('- [x] 完成\n- [ ] 待办\n\n结语')
    expect(onInvalid).not.toHaveBeenCalled()
  })
  it('leaves table input literal and writes Shift+Enter as an editable break', () => {
    const { onChange, onInvalid } = start('|A|B|\n|---|---|\n| |abc|', true, {
      inline: true,
    })
    select(positionOf('abc') + 1)
    key('Enter', true)
    expect(onChange.mock.lastCall![0]).toContain('| |a<br>bc|')
    const text = positionOf('a')
    select(text)
    type('# ')
    expect(view.dom.querySelector('h1')).toBeNull()
    expect(onInvalid).not.toHaveBeenCalled()
  })
  it('keeps typing in a quoted paragraph on Shift+Enter and leaves the quote with two Enters', () => {
    const { onChange, onInvalid } = start('> Quote', true, { inline: true })
    select(positionOf('Quote') + 5)
    key('Enter', true)
    type('仍在引用')
    expect(view.dom.querySelectorAll('blockquote p')).toHaveLength(1)
    expect(view.dom.querySelector('blockquote br')).not.toBeNull()
    key('Enter')
    key('Enter')
    type('正文')
    expect(view.dom.querySelector(':scope > p')).toHaveTextContent('正文')
    expect(
      readLiveDraft(onChange.mock.lastCall![0]).doc.eq(view.state.doc),
    ).toBe(true)
    expect(onInvalid).not.toHaveBeenCalled()
  })
  it('creates a horizontal rule and leaves a text cursor below it on Enter', () => {
    const { onChange, onInvalid } = start('', true, { inline: true })
    type('---')
    key('Enter')
    type('尾注')
    expect(view.dom.querySelector('hr + p')).toHaveTextContent('尾注')
    expect(
      readLiveDraft(onChange.mock.lastCall![0]).doc.eq(view.state.doc),
    ).toBe(true)
    expect(onInvalid).not.toHaveBeenCalled()
  })
  it('creates fenced code preserving its language and literal input', () => {
    const { onChange, onInvalid } = start('', true, { inline: true })
    type('~~~ts')
    key('Enter')
    type('# ')
    type('one')
    key('Enter', true)
    type('two')
    expect(view.dom.querySelector('pre code')?.textContent).toBe('# one\ntwo')
    expect(onChange.mock.lastCall![0]).toContain('ts\n# one\ntwo')
    expect(
      readLiveDraft(onChange.mock.lastCall![0]).doc.eq(view.state.doc),
    ).toBe(true)
    expect(onInvalid).not.toHaveBeenCalled()
  })
  it.each([
    ['---', 'hr'],
    ['~~~go', 'pre'],
  ])(
    'can undo and redo the Enter conversion of %s without losing its marker',
    (marker, selector) => {
      const { onInvalid } = start('', true, { inline: true })
      type(marker)
      key('Enter')
      expect(view.dom.querySelector(selector)).not.toBeNull()
      expect(undo(view.state, view.dispatch)).toBe(true)
      expect(view.state.doc.textContent).toBe(marker)
      expect(redo(view.state, view.dispatch)).toBe(true)
      expect(view.dom.querySelector(selector)).not.toBeNull()
      expect(onInvalid).not.toHaveBeenCalled()
    },
  )
  it('keeps the previous paragraph when undoing typing immediately after Enter', () => {
    start('', true, { inline: true })
    type('before')
    key('Enter')
    type('after')
    expect(undo(view.state, view.dispatch)).toBe(true)
    expect(view.state.doc.childCount).toBe(2)
    expect(view.state.doc.firstChild?.textContent).toBe('before')
    expect(view.state.doc.lastChild?.textContent).toBe('')
    expect(undo(view.state, view.dispatch)).toBe(true)
    expect(view.state.doc.childCount).toBe(1)
    expect(view.state.doc.textContent).toBe('before')
  })
  it('resets a blank heading with Backspace', () => {
    start('', true, { inline: true })
    type('## ')
    key('Backspace')
    type('正文')
    expect(view.dom.querySelector(':scope > p')).toHaveTextContent('正文')
  })
  it('does not treat IME candidates as a shortcut or split the paragraph with Enter', async () => {
    const { onChange } = start('', true, { inline: true })
    fireEvent.compositionStart(view.dom)
    type('# ')
    fireEvent.keyDown(view.dom, {
      key: 'Enter',
      isComposing: true,
      keyCode: 229,
    })
    expect(view.state.doc.childCount).toBe(1)
    expect(view.dom.querySelector('h1')).toBeNull()
    expect(onChange).not.toHaveBeenCalled()
    fireEvent.compositionEnd(view.dom, { data: '# ' })
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1))
    expect(view.state.doc.textContent).toBe('# ')
  })
  it('leaves inline code, imported text and literal paste unchanged', () => {
    const { live, onChange, onInvalid } = start('Intro', true, { inline: true })
    select(positionOf('Intro') + 5)
    type('# ')
    expect(view.dom.querySelector('h1')).toBeNull()
    key('Enter')
    live.pastePlainOnce()
    paste('## ')
    expect(view.dom.querySelector('h2')).toBeNull()
    expect(onInvalid).not.toHaveBeenCalled()
    onChange.mockClear()
    expect(live.applyRemote('\\# &#x20;')).toBe(true)
    expect(view.dom.querySelector('h1')).toBeNull()
    expect(onChange).not.toHaveBeenCalled()
  })
})

describe('smart paste on the inline page', () => {
  function clipboard(text: string, html = '', files: File[] = []) {
    const flavors: Record<string, string> = {
      'text/plain': text,
      'text/html': html,
    }
    fireEvent.paste(view.dom, {
      clipboardData: {
        types: Object.keys(flavors),
        files,
        getData: (type: string) => flavors[type] ?? '',
      },
    })
  }

  it('keeps literal Markdown if the source app only provides the Markdown clipboard flavor', () => {
    const { live, onInvalid } = start('', true, { inline: true })
    live.pastePlainOnce()
    fireEvent.paste(view.dom, {
      clipboardData: {
        types: ['text/markdown'],
        files: [],
        getData: (type: string) =>
          type === 'text/markdown' ? '## Literal **bold**' : '',
      },
    })
    expect(view.state.doc.textContent).toBe('## Literal **bold**')
    expect(view.dom.querySelector('h2,strong')).toBeNull()
    expect(onInvalid).not.toHaveBeenCalled()
  })

  it('turns copied Markdown into editable blocks that round trip as Markdown', () => {
    const { onChange, onInvalid } = start('', true, { inline: true })
    const source = [
      '## 结果',
      '**粗体** 与 *斜体* 和 [链接](https://example.org)，\\*字面星号\\*',
      '> 提示',
      '- [x] 完成\n- [ ] 待办',
      '| 名称 | 价格 |\n| --- | --- |\n| a\\|b | 12 |',
      '```ts\nconst text = "**literal**"\n```',
    ].join('\n\n')
    clipboard(source.replaceAll('\n', '\r\n'), '<pre>unrelated wrapper</pre>')
    expect(onInvalid).not.toHaveBeenCalled()
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(view.state.doc.eq(readLiveDraft(source).doc)).toBe(true)
    expect(
      readLiveDraft(onChange.mock.lastCall![0]).doc.eq(view.state.doc),
    ).toBe(true)
    select(positionOf('完成') + 2)
    view.dispatch(view.state.tr.insertText('了'))
    expect(onChange.mock.lastCall![0]).toContain('完成了')
  })

  it('converts rendered ChatGPT output with code controls and a table in a single undo step', () => {
    const { onChange, onInvalid } = start('', true, { inline: true })
    const html =
      '<article><h2>分析</h2><p><strong>重点</strong> <em>说明</em> <a href="/guide">链接</a></p>' +
      '<ul><li><input type="checkbox" checked disabled> Done</li><li><input type="checkbox"> Next</li></ul>' +
      '<table><tr><th>项目</th><th>值</th></tr><tr><td>进度</td><td>1 | 2</td></tr></table>' +
      '<pre><div>js<button>复制代码</button></div><div><code class="language-js"><span>const</span> a = 2 &lt; 3;\n  x()</code></div></pre></article>'
    clipboard(
      '分析\n重点 说明 链接\nDone\nNext\n项目\t值\n进度\t1 | 2\nconst a = 2 < 3;\n  x()',
      html,
    )
    expect(onInvalid).not.toHaveBeenCalled()
    expect(view.dom.querySelector('h2')).toHaveTextContent('分析')
    expect(view.dom.querySelector('strong')).toHaveTextContent('重点')
    expect(view.dom.querySelector('em')).toHaveTextContent('说明')
    expect(view.dom.querySelector('[data-visual-link]')).toHaveTextContent(
      '链接',
    )
    const tasks = view.dom.querySelectorAll('li.visual-editor__task input')
    expect(tasks[0]).toBeChecked()
    expect(tasks[1]).not.toBeChecked()
    expect(view.dom.querySelectorAll('td')[1]).toHaveTextContent('1 | 2')
    expect(view.dom.querySelector('pre code')?.textContent).toBe(
      'const a = 2 < 3;\n  x()',
    )
    expect(onChange).toHaveBeenCalledTimes(1)
    const markdown = onChange.mock.lastCall![0]
    expect(markdown).toContain('js\nconst')
    expect(markdown).not.toContain('复制代码')
    expect(readLiveDraft(markdown).doc.eq(view.state.doc)).toBe(true)
    expect(undo(view.state, view.dispatch)).toBe(true)
    expect(onChange).toHaveBeenLastCalledWith('')
  })

  it('keeps typing and a paste as three independent undo steps, even without a delay', () => {
    start('', true, { inline: true })
    view.dispatch(view.state.tr.insertText('A'))
    clipboard('**B**')
    view.dispatch(view.state.tr.insertText('C'))
    for (const expected of ['AB', 'A', '']) {
      expect(undo(view.state, view.dispatch)).toBe(true)
      expect(view.state.doc.textContent).toBe(expected)
    }
  })

  it.each([{ ctrlKey: true }, { metaKey: true }])(
    'honors paste without formatting with %j',
    (modifiers) => {
      const { onChange, onInvalid } = start('', true, { inline: true })
      fireEvent.keyDown(view.dom, {
        key: 'V',
        code: 'KeyV',
        shiftKey: true,
        ...modifiers,
      })
      clipboard('# Title\n\n**bold**\n- [ ] item', '<h1>Title</h1>')
      expect(onInvalid).not.toHaveBeenCalled()
      expect(view.dom.querySelector('h1,strong,li')).toBeNull()
      expect(view.state.doc.textContent).toContain('**bold**\n- [ ] item')
      expect(
        readLiveDraft(onChange.mock.lastCall![0]).doc.eq(view.state.doc),
      ).toBe(true)
      clipboard('**rich**')
      expect(view.dom.querySelector('strong')).toHaveTextContent('rich')
    },
  )

  it('reports the one-shot menu state until consumed, cancelled or the editor is replaced', () => {
    const onPlainPasteChange = vi.fn()
    const { live, onChange } = start('原文', true, {
      inline: true,
      onPlainPasteChange,
    })
    select(3)
    live.pastePlainOnce()
    fireEvent.blur(view.dom)
    fireEvent.keyDown(view.dom, { key: 'Escape', isComposing: true })
    expect(onPlainPasteChange.mock.calls).toEqual([[true]])
    live.pastePlainOnce(false)
    expect(view.hasFocus()).toBe(true)
    expect(onChange).not.toHaveBeenCalled()
    expect(onPlainPasteChange.mock.calls).toEqual([[true], [false]])
    onPlainPasteChange.mockClear()
    live.pastePlainOnce()
    clipboard('**重点**')
    clipboard('**重点**')
    expect(onPlainPasteChange.mock.calls).toEqual([[true], [false]])
    expect(view.state.doc.textContent).toBe('原文**重点**重点')
    expect(view.dom.querySelector('strong')).toHaveTextContent('重点')
    onPlainPasteChange.mockClear()
    live.pastePlainOnce()
    live.setEditable(false)
    live.pastePlainOnce()
    expect(onPlainPasteChange.mock.calls).toEqual([[true], [false]])
    live.setEditable(true)
    live.pastePlainOnce()
    live.destroy()
    editor = undefined
    expect(onPlainPasteChange.mock.calls).toEqual([
      [true],
      [false],
      [true],
      [false],
    ])
  })

  it('arms the menu action once, supports Escape and clears it on loss of write permission', () => {
    const { live } = start('', true, { inline: true })
    live.pastePlainOnce()
    expect(view.hasFocus()).toBe(true)
    clipboard('**abc**')
    expect(view.state.doc.textContent).toBe('**abc**')
    clipboard('**def**')
    expect(view.dom.querySelector('strong')).toHaveTextContent('def')
    live.pastePlainOnce()
    fireEvent.keyDown(view.dom, { key: 'Escape' })
    clipboard('*ghi*')
    expect(view.dom.querySelector('em')).toHaveTextContent('ghi')
    live.pastePlainOnce()
    live.setEditable(false)
    expect(live.commandView()).toBeUndefined()
    clipboard('*blocked*')
    live.setEditable(true)
    clipboard('~~jkl~~')
    expect(view.state.doc.textContent).toBe('**abc**defghijkl')
  })

  it.each([
    '  hello  ',
    '3 * 4 = 12, foo_bar_baz',
    '#123 16:00',
    '1.23 + 2.34',
  ])('keeps ordinary text literal (%s)', (text) => {
    const { onInvalid } = start('AB', true, { inline: true })
    select(2)
    clipboard(text)
    expect(onInvalid).not.toHaveBeenCalled()
    expect(view.state.doc.textContent).toBe('A' + text + 'B')
    expect(view.dom.querySelector('em,strong,li,h1')).toBeNull()
  })

  it('unescapes explicit Markdown escapes without formatting their contents', () => {
    const { onInvalid } = start('', true, { inline: true })
    clipboard('\\*hello\\*')
    expect(onInvalid).not.toHaveBeenCalled()
    expect(view.dom.querySelector('em')).toBeNull()
    expect(view.state.doc.textContent).toBe('*hello*')
  })

  it.each(['`ab`', '~~~js\nab\n~~~'])(
    'leaves Markdown literal inside %s',
    (initial) => {
      const { onInvalid } = start(initial, true, { inline: true })
      select(2)
      clipboard('**literal**', '<b>literal</b>')
      expect(onInvalid).not.toHaveBeenCalled()
      expect(view.dom.querySelector('code')?.textContent).toBe('a**literal**b')
    },
  )

  it.each([
    '<script>bad()</script>',
    '~~~mermaid\ngraph TD\n~~~',
    '$$\nx = 1\n$$',
    '[bad](javascript:bad)',
  ])(
    'preserves unsupported clipboard material as inactive editable text (%s)',
    (input) => {
      const previous = 'old\n\n$$\na\n$$'
      const { onChange, onInvalid } = start(previous, true, { inline: true })
      select(1, 4)
      clipboard(input)
      expect(onInvalid).not.toHaveBeenCalled()
      expect(view.state.doc.child(0).textContent).toBe(input)
      const markdown = onChange.mock.lastCall![0]
      expect(sameProtectedBlocks(previous, markdown)).toBe(true)
      expect(
        readLiveDraft(markdown).doc.child(0).eq(view.state.doc.child(0)),
      ).toBe(true)
      expect(view.dom.querySelector('script,[data-visual-link]')).toBeNull()
      expect(undo(view.state, view.dispatch)).toBe(true)
      expect(onChange).toHaveBeenLastCalledWith(previous)
    },
  )

  it('retains rich text in a mixed image clipboard and never runs pasted markup', () => {
    const { onInvalid } = start('', true, { inline: true })
    clipboard('yes', '<b onclick="alert(1)">yes</b><script>bad()</script>', [
      new File([], 'image.png', { type: 'image/png' }),
    ])
    expect(onInvalid).not.toHaveBeenCalled()
    expect(view.dom.querySelector('strong')).toHaveTextContent('yes')
    expect(view.dom.querySelector('script,[onclick]')).toBeNull()
  })

  it('keeps the spaces separating Markdown marks from the surrounding words', () => {
    const { onInvalid } = start('ab', true, { inline: true })
    select(2)
    clipboard('  **marked**  ')
    expect(onInvalid).not.toHaveBeenCalled()
    expect(view.state.doc.textContent).toBe('a  marked  b')
    expect(view.dom.querySelector('strong')).toHaveTextContent('marked')
  })

  it('preserves the structural HTML when plain numbered items look like Markdown', () => {
    const { onInvalid } = start('', true, { inline: true })
    clipboard('标题\n\n1. 任务', '<h2>标题</h2><ol><li><b>任务</b></li></ol>')
    expect(onInvalid).not.toHaveBeenCalled()
    expect(view.dom.querySelector('h2')).toHaveTextContent('标题')
    expect(view.dom.querySelector('ol li strong')).toHaveTextContent('任务')
  })

  it('keeps unsupported blocks editable within a mixed Markdown answer', () => {
    const { onInvalid, onChange } = start('', true, { inline: true })
    const diagram = '~~~mermaid\ngraph TD\n~~~'
    clipboard('# 说明\n\n' + diagram + '\n\n**结论**')
    expect(onInvalid).not.toHaveBeenCalled()
    expect(view.dom.querySelector('[data-protected-kind]')).toBeNull()
    expect(view.dom.querySelector('pre code')?.textContent).toBe(diagram)
    expect(view.dom.querySelector('h1')).toHaveTextContent('说明')
    expect(view.dom.querySelector('strong')).toHaveTextContent('结论')
    expect(
      readLiveDraft(onChange.mock.lastCall![0]).doc.eq(view.state.doc),
    ).toBe(true)
  })

  const merged =
    '<table><tr><td colspan="2">到货</td></tr><tr><td>0042</td><td>一<br>二</td></tr></table>'
  function mergedPaste(markdown: string) {
    const onTablePaste =
      vi.fn<NonNullable<Parameters<typeof openLiveEditor>[2]['onTablePaste']>>()
    const offerPasteUndo = vi.fn<(action: () => void) => () => void>(() =>
      vi.fn(),
    )
    return {
      ...start(markdown, true, { inline: true, onTablePaste, offerPasteUndo }),
      onTablePaste,
      offerPasteUndo,
    }
  }

  it('does not change a selected range until conversion and keeps merged paste in one undo', () => {
    const { onChange, onTablePaste, offerPasteUndo, onInvalid } =
      mergedPaste('旧内容')
    select(1, 4)
    const original = view.state
    clipboard('到货\n0042\t一\n二', merged)
    expect(onChange).not.toHaveBeenCalled()
    const choice = onTablePaste.mock.lastCall![0]!
    expect(choice.plain).toBeDefined()
    choice.values()
    expect(onInvalid).not.toHaveBeenCalled()
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange.mock.lastCall![0]).toContain('一<br>二')
    expect(view.dom.querySelectorAll('th')).toHaveLength(2)
    expect(onTablePaste).toHaveBeenLastCalledWith(null)
    choice.plain!()
    expect(onChange).toHaveBeenCalledTimes(1)
    offerPasteUndo.mock.lastCall![0]()
    expect(view.state.doc.eq(original.doc)).toBe(true)
    expect(view.state.selection.eq(original.selection)).toBe(true)
    expect(redo(view.state, view.dispatch)).toBe(true)
    expect(view.dom.querySelector('td')).toHaveTextContent('0042')
  })

  it.each(['cancel', 'move', 'remote', 'downgrade', 'destroy', 'replace'])(
    'invalidates a pending table choice after %s',
    (reason) => {
      const { live, onTablePaste, onChange } = mergedPaste('原文')
      clipboard('plain', merged)
      const choice = onTablePaste.mock.lastCall![0]!
      if (reason === 'cancel') choice.cancel()
      if (reason === 'move') select(2)
      if (reason === 'remote') expect(live.applyRemote('更新')).toBe(true)
      if (reason === 'downgrade') {
        live.setEditable(false)
        live.setEditable(true)
      }
      if (reason === 'destroy') {
        live.destroy()
        editor = undefined
      }
      if (reason === 'replace') clipboard('other', merged)
      choice.values()
      choice.plain!()
      expect(onChange).not.toHaveBeenCalled()
      if (reason !== 'replace')
        expect(onTablePaste).toHaveBeenLastCalledWith(null)
    },
  )

  it('only replaces a fitting area of an existing table, without an ambiguous multi-cell text fallback', () => {
    const source = '|A|B|C|\n|---|---|---|\n|a|b|c|\n|d|e|f|'
    const { onTablePaste, onChange, onInvalid } = mergedPaste(source)
    select(positionOf('f'))
    clipboard('到货', merged)
    expect(onTablePaste).not.toHaveBeenCalled()
    expect(onInvalid).toHaveBeenCalledWith('outOfBounds')
    expect(onChange).not.toHaveBeenCalled()
    const from = positionOf('a') - 2,
      to = positionOf('e') - 2
    view.dispatch(
      view.state.tr.setSelection(
        CellSelection.create(view.state.doc, from, to),
      ),
    )
    clipboard('到货', merged)
    const choice = onTablePaste.mock.lastCall![0]!
    expect(choice.plain).toBeUndefined()
    choice.values()
    expect(onChange).toHaveBeenCalledExactlyOnceWith(
      '|A|B|C|\n|---|---|---|\n|到货||c|\n|0042|一<br>二|f|',
    )
    expect(undo(view.state, view.dispatch)).toBe(true)
    expect(onChange).toHaveBeenLastCalledWith(source)
  })

  it.each([true, false])(
    'checks merged HTML before a preview file or flattened Markdown (inline: %s)',
    (inline) => {
      const onTablePaste = vi.fn()
      const { onChange, onInvalid } = start('原文', true, {
        inline,
        onTablePaste,
      })
      const formats: Record<string, string> = {
        'text/plain': '到货',
        'text/markdown': '到货\n0042\t一\n二',
        'text/html': merged,
      }
      fireEvent.paste(view.dom, {
        clipboardData: {
          types: Object.keys(formats),
          files: [new File(['preview'], 'sheet.png', { type: 'image/png' })],
          getData: (type: string) => formats[type] ?? '',
        },
      })
      expect(onChange).not.toHaveBeenCalled()
      expect(onInvalid).not.toHaveBeenCalled()
      expect(onTablePaste).toHaveBeenCalledTimes(1)
      onTablePaste.mock.lastCall![0].values()
      expect(view.dom.querySelectorAll('th')).toHaveLength(2)
      expect(onChange.mock.lastCall![0]).toContain('一<br>二')
    },
  )

  it('keeps neighboring blocks around a merged sheet, with one undo', () => {
    const { onChange, onTablePaste } = mergedPaste('')
    clipboard('标题\n到货\n说明', '<h3>标题</h3>' + merged + '<p>说明</p>')
    expect(onChange).not.toHaveBeenCalled()
    onTablePaste.mock.lastCall![0]!.values()
    expect(view.dom.querySelector('h3')).toHaveTextContent('标题')
    expect(view.dom.lastElementChild).toHaveTextContent('说明')
    expect(view.dom.querySelectorAll('th')).toHaveLength(2)
    expect(onChange.mock.lastCall![0]).toContain('一<br>二')
    expect(undo(view.state, view.dispatch)).toBe(true)
    expect(view.state.doc.textContent).toBe('')
  })

  it('preserves a selection on malformed merged content and honors explicit plain text', () => {
    const { live, onChange, onInvalid, onTablePaste } = mergedPaste('原文')
    select(1, 3)
    clipboard('wrong', '<table><tr><td rowspan="3">坏数据</td></tr></table>')
    expect(onTablePaste).not.toHaveBeenCalled()
    expect(onInvalid).toHaveBeenCalledWith('unsupportedContent')
    expect(onChange).not.toHaveBeenCalled()
    live.pastePlainOnce()
    clipboard('**逐字**', merged)
    expect(onTablePaste).not.toHaveBeenCalled()
    expect(view.state.doc.textContent).toBe('**逐字**')
    expect(view.dom.querySelector('strong,table')).toBeNull()
  })

  it('preserves out-of-bounds destination cells and pastes a valid spreadsheet as a single undo', () => {
    const original = '|A|B|\n|---|---|\n|1|2|\n|3|4|'
    const { onInvalid, onChange } = start(original, true, { inline: true })
    select(positionOf('2'))
    clipboard('a\tb\nc\td')
    expect(onInvalid).toHaveBeenCalledTimes(1)
    expect(onChange).not.toHaveBeenCalled()
    select(positionOf('1'))
    clipboard('a\tb\nc\td')
    expect(onChange).toHaveBeenCalledExactlyOnceWith(
      '|A|B|\n|---|---|\n|a|b|\n|c|d|',
    )
    expect(undo(view.state, view.dispatch)).toBe(true)
    expect(onChange).toHaveBeenLastCalledWith(original)
  })

  it('keeps original Markdown visible, then accepts another marked paste after it', () => {
    const { live, onInvalid, onChange } = start('原文', true, { inline: true })
    select(3)
    live.pastePlainOnce()
    clipboard('\n\n## 标题\n\n**原文**')
    clipboard(' *转换*')
    expect(onInvalid).not.toHaveBeenCalled()
    expect(view.dom.querySelector('h2,strong')).toBeNull()
    expect(view.dom.querySelector('em')).toHaveTextContent('转换')
    expect(
      readLiveDraft(onChange.mock.lastCall![0]).doc.eq(view.state.doc),
    ).toBe(true)
  })

  it.each([
    '# Title\n\n- [x] one\n- [ ] two',
    '| Key | Value |\n| --- | --- |\n| a | b |',
    '```js\nconst a = 1\n```',
    '[link](/guide) and **bold**',
    '# Header\n---\n\n> quote',
    '**raw**\n\n1. a\n2. b',
  ])(
    'retains the visible source of entire literal pastes after saving (%s)',
    (text) => {
      const { live, onInvalid, onChange } = start('', true, { inline: true })
      live.pastePlainOnce()
      clipboard(text)
      expect(onInvalid).not.toHaveBeenCalled()
      const restored = readLiveDraft(onChange.mock.lastCall![0]).doc
      expect(restored.textBetween(0, restored.content.size, '\n\n')).toBe(text)
    },
  )

  it('accepts HTML alone but never deletes a selection on an empty or unsafe clipboard', () => {
    const { onChange, onInvalid } = start('existing', true, { inline: true })
    select(1, 9)
    clipboard('', '<script>bad()</script>')
    clipboard('', '<a href="javascript:bad">no</a>')
    expect(onInvalid).toHaveBeenCalledTimes(2)
    expect(onChange).not.toHaveBeenCalled()
    clipboard('', '<h3>new</h3>')
    expect(view.dom.querySelector('h3')).toHaveTextContent('new')
  })
})

describe('live clipboard', () => {
  const format = 'application/x-leafwiki-markdown'
  function clipboard() {
    const items = new Map<string, string>()
    return {
      get types() {
        return Array.from(items.keys())
      },
      getData: (key: string) => items.get(key) ?? '',
      clearData: () => items.clear(),
      setData: (key: string, value: string) => items.set(key, value),
    }
  }

  it('copies rich selection to Markdown and HTML, and pastes it unchanged in another position', () => {
    const { onChange, onInvalid } = start(
      '[Wiki](/guide) **bold**\n\nreplace',
      true,
      { inline: true },
    )
    const data = clipboard()
    select(1, positionOf('bold') + 4)
    fireEvent.copy(view.dom, { clipboardData: data })
    expect(data.getData(format)).toBe('[Wiki](/guide) **bold**')
    expect(data.getData('text/html')).toContain('href="/guide"')
    expect(data.getData('text/plain')).toBe('Wiki bold')
    expect(onChange).not.toHaveBeenCalled()
    select(positionOf('replace'), positionOf('replace') + 7)
    fireEvent.paste(view.dom, { clipboardData: data })
    expect(onInvalid).not.toHaveBeenCalled()
    expect(view.state.doc.child(0).eq(view.state.doc.child(1))).toBe(true)
  })

  it('exports selected cells as TSV and Markdown and allows cut and paste without affecting other cells', () => {
    const source = '|A|B|C|\n|---|---|---|\n|x|**y**|keep|\n|a|b|end|'
    const { onInvalid, onChange } = start(source, true, { inline: true })
    const data = clipboard()
    const { doc } = view.state
    const selection = CellSelection.create(
      doc,
      positionOf('x') - 2,
      positionOf('y') - 2,
    )
    view.dispatch(view.state.tr.setSelection(selection))
    fireEvent.cut(view.dom, { clipboardData: data })
    expect(onInvalid).not.toHaveBeenCalled()
    expect(data.getData('text/plain')).toBe('x\ty')
    expect(data.getData('text/tab-separated-values')).toBe('x\ty')
    expect(data.getData(format)).toContain('**y**')
    expect(view.state.doc.textContent).toBe('ABCkeepabend')
    select(positionOf('a'))
    fireEvent.paste(view.dom, { clipboardData: data })
    expect(onInvalid).not.toHaveBeenCalled()
    expect(view.state.doc.textContent).toBe('ABCkeepxyend')
    expect(view.dom.querySelector('strong')).toHaveTextContent('y')
    expect(onChange.mock.lastCall![0]).toContain('|x|**y**|end|')
  })

  it('cuts a range as one undoable action and refuses to delete without clipboard access', () => {
    const { onChange } = start('left **cut** right', true, { inline: true })
    select(positionOf('cut'), positionOf('cut') + 3)
    fireEvent.cut(view.dom)
    expect(onChange).not.toHaveBeenCalled()
    const data = clipboard()
    fireEvent.cut(view.dom, { clipboardData: data })
    expect(view.state.doc.textContent).toBe('left  right')
    expect(data.getData(format)).toBe('**cut**')
    expect(undo(view.state, view.dispatch)).toBe(true)
    expect(onChange).toHaveBeenLastCalledWith('left **cut** right')
  })

  it('never cuts through a protected source block or after an editor is downgraded', () => {
    const { live, onInvalid, onChange } = start(
      'before\n\n$$\na\n$$\n\nafter',
      true,
      { inline: true },
    )
    const data = clipboard()
    data.setData('text/plain', 'preserve')
    view.dispatch(view.state.tr.setSelection(new AllSelection(view.state.doc)))
    fireEvent.cut(view.dom, { clipboardData: data })
    expect(onInvalid).toHaveBeenCalledTimes(1)
    expect(data.getData('text/plain')).toBe('preserve')
    select(1, 4)
    live.setEditable(false)
    fireEvent.cut(view.dom, { clipboardData: data })
    expect(onChange).not.toHaveBeenCalled()
    expect(data.getData('text/plain')).toBe('preserve')
  })
})
