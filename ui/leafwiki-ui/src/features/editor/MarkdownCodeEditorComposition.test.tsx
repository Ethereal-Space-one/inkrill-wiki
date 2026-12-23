import '@/lib/i18n'
import { undo } from '@codemirror/commands'
import type { EditorView } from '@codemirror/view'
import { act, fireEvent, render } from '@testing-library/react'
import { createRef } from 'react'
import { describe, expect, it, vi } from 'vitest'
import MarkdownCodeEditor from './MarkdownCodeEditor'

function setup() {
  const onChange = vi.fn()
  const editorViewRef = createRef<EditorView>()
  const component = (id: string) => (
    <MarkdownCodeEditor
      initialValue="甲乙"
      resetKey={id}
      onChange={onChange}
      editorViewRef={editorViewRef}
    />
  )
  const { rerender } = render(component('first'))
  const view = editorViewRef.current!
  const replace = (text: string) =>
    act(() => {
      view.dispatch({
        changes: { from: 1, to: view.state.doc.length - 1, insert: text },
        userEvent: 'input.type.compose',
      })
    })
  return {
    view,
    onChange,
    replace,
    changePage: () => rerender(component('second')),
  }
}

const flushComposition = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })

describe('Markdown source input composition', () => {
  it('only publishes the committed candidate, including when compositionend has no new transaction', async () => {
    const { view, onChange, replace } = setup()
    fireEvent.compositionStart(view.contentDOM)
    replace('g')
    replace('gai')
    expect(view.state.doc.toString()).toBe('甲gai乙')
    expect(onChange).not.toHaveBeenCalled()

    replace('改')
    fireEvent.compositionEnd(view.contentDOM, { data: '改' })
    await flushComposition()
    expect(onChange.mock.calls).toEqual([['甲改乙']])
    replace('改稿')
    expect(onChange).toHaveBeenLastCalledWith('甲改稿乙')
  })

  it('keeps the last committed edit when cancellation is applied after compositionend', async () => {
    const { view, onChange, replace } = setup()
    replace('先')
    fireEvent.compositionStart(view.contentDOM)
    replace('先gai')
    fireEvent.compositionEnd(view.contentDOM)
    replace('先')
    await flushComposition()
    expect(onChange.mock.calls).toEqual([['甲先乙']])
  })

  it('restores only a cancelled deletion and keeps earlier history available', async () => {
    const { view, onChange, replace } = setup()
    replace('原文')
    onChange.mockClear()
    act(() => view.dispatch({ selection: { anchor: 3, head: 1 } }))
    const before = view.state
    fireEvent.compositionStart(view.contentDOM)
    replace('yuan')
    fireEvent.compositionEnd(view.contentDOM, { data: '' })
    replace('')
    await flushComposition()
    expect(view.state.doc.toString()).toBe('甲原文乙')
    expect(view.state.selection.eq(before.selection)).toBe(true)
    expect(onChange).not.toHaveBeenCalled()
    act(() => {
      expect(undo(view)).toBe(true)
    })
    expect(view.state.doc.toString()).toBe('甲乙')
  })

  it('keeps a change outside the original selection on an empty composition end', async () => {
    const { view, onChange } = setup()
    act(() => view.dispatch({ selection: { anchor: 0, head: 1 } }))
    fireEvent.compositionStart(view.contentDOM)
    act(() => view.dispatch({ changes: { from: 0, to: 2, insert: '丙' } }))
    fireEvent.compositionEnd(view.contentDOM, { data: '' })
    await flushComposition()
    expect(onChange.mock.calls).toEqual([['丙']])
  })

  it('does not send a pending commit to a replacement document', async () => {
    const { view, onChange, replace, changePage } = setup()
    fireEvent.compositionStart(view.contentDOM)
    replace('gai')
    fireEvent.compositionEnd(view.contentDOM)
    changePage()
    await flushComposition()
    expect(onChange).not.toHaveBeenCalled()
  })
})
