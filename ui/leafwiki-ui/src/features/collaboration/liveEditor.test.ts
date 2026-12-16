import { fireEvent, waitFor } from '@testing-library/react'
import { undo } from 'prosemirror-history'
import { TextSelection } from 'prosemirror-state'
import type { EditorView } from 'prosemirror-view'
import { openLiveEditor } from './liveEditor'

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

function start(content: string, editable = true) {
  const options = {
    label: 'Live document',
    editable,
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

beforeEach(() => {
  Object.defineProperties(Range.prototype, {
    getClientRects: { configurable: true, value: () => [] },
    getBoundingClientRect: { configurable: true, value: () => new DOMRect() },
  })
})

afterEach(() => {
  editor?.destroy()
  editor = undefined
  Reflect.deleteProperty(Range.prototype, 'getClientRects')
  Reflect.deleteProperty(Range.prototype, 'getBoundingClientRect')
})

describe('live Markdown editor', () => {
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
    expect(view.dom.querySelector('.live-peer-caret')).toHaveTextContent(
      peer.username,
    )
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

  it('refuses protected initial documents, remote content and clipboard input without losing the current draft', () => {
    const source = '~~~mermaid\ngraph TD\n~~~'
    expect(() => start(source)).toThrow()
    expect(document.querySelector('.live-editor')).toBeNull()
    const { live, onChange, onInvalid } = start('preserved')
    expect(live.applyRemote(source)).toBe(false)
    select(1, 10)
    paste('<script>bad()</script>')
    expect(onInvalid).toHaveBeenCalledTimes(1)
    expect(onChange).not.toHaveBeenCalled()
    expect(view.state.doc.textContent).toBe('preserved')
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
})
