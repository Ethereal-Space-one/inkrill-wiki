import { EditorState } from 'prosemirror-state'
import { EditorView } from 'prosemirror-view'
import { readVisualDraft } from '../editor/visual/model'
import { watchInlineViewport } from './inlineViewport'

let view: EditorView
let host: HTMLElement
let scroller: HTMLElement
let dispose: (() => void) | undefined
let viewport: EventTarget & { height: number; offsetTop: number; scale: number }
let rect: DOMRect
let frame: FrameRequestCallback | undefined
function flush() {
  const next = frame
  frame = undefined
  next?.(0)
}
function resize() {
  viewport.dispatchEvent(new Event('resize'))
  flush()
}

beforeEach(() => {
  scroller = document.createElement('div')
  scroller.id = 'scroll-container'
  host = document.createElement('div')
  scroller.append(host)
  document.body.append(scroller)
  view = new EditorView(host, {
    state: EditorState.create({ doc: readVisualDraft('编辑').doc }),
  })
  view.focus()
  viewport = Object.assign(new EventTarget(), {
    height: 310,
    offsetTop: 0,
    scale: 1,
  })
  vi.stubGlobal('visualViewport', viewport)
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    frame = cb
    return 1
  })
  vi.stubGlobal('cancelAnimationFrame', () => {
    frame = undefined
  })
  rect = new DOMRect(20, 600, 0, 20)
  vi.spyOn(scroller, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 100, 320, 540),
  )
  const selection = document.getSelection()!
  vi.spyOn(selection, 'getRangeAt').mockReturnValue(
    Object.assign(document.createRange(), {
      getBoundingClientRect: () => rect,
    }),
  )
  dispose = watchInlineViewport(view, host)
})
afterEach(() => {
  dispose?.()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  view.destroy()
  scroller.remove()
  frame = undefined
})
it('reserves only the part covered by the keyboard, including visual viewport panning', () => {
  viewport.offsetTop = 40
  resize()
  expect(scroller.scrollTop).toBe(294)
  expect(host.style.getPropertyValue('--inline-keyboard-inset')).toBe('290px')
  rect = new DOMRect(20, 190, 0, 20)
  viewport.height = 640
  viewport.offsetTop = 0
  resize()
  expect(scroller.scrollTop).toBe(294)
  expect(host.style.getPropertyValue('--inline-keyboard-inset')).toBe('')
})
it('does not count a resized document column twice and clears pending work on teardown', () => {
  vi.mocked(scroller.getBoundingClientRect).mockReturnValue(
    new DOMRect(0, 100, 320, 210),
  )
  resize()
  expect(host.style.getPropertyValue('--inline-keyboard-inset')).toBe('')
  expect(scroller.scrollTop).toBe(334)
  viewport.dispatchEvent(new Event('resize'))
  dispose?.()
  dispose = undefined
  resize()
  expect(scroller.scrollTop).toBe(334)
})
it('leaves manual scrolling and pinch zoom alone and releases the inset on blur', () => {
  resize()
  scroller.scrollTop = 55
  scroller.dispatchEvent(new Event('scroll'))
  flush()
  expect(scroller.scrollTop).toBe(55)
  viewport.scale = 2
  resize()
  expect(scroller.scrollTop).toBe(55)
  view.dom.blur()
  flush()
  expect(host.style.getPropertyValue('--inline-keyboard-inset')).toBe('')
})
it('uses the editor position for an empty range above the visible area', () => {
  rect = new DOMRect()
  scroller.scrollTop = 250
  viewport.offsetTop = 150
  vi.spyOn(view, 'coordsAtPos').mockReturnValue(new DOMRect(20, 105, 0, 20))
  resize()
  expect(scroller.scrollTop).toBe(181)
})
it('leaves a selection taller than the viewport anchored while a handle is moved', () => {
  rect = new DOMRect(20, 80, 180, 400)
  scroller.scrollTop = 170
  resize()
  expect(scroller.scrollTop).toBe(170)
})

it('reserves room above the keyboard for table tools even with a collapsed caret', () => {
  host.classList.add('inline-document')
  view.updateState(
    EditorState.create({ doc: readVisualDraft('|A|B|\n|---|---|\n|x|y|').doc }),
  )
  view.focus()
  expect(view.state.selection.empty).toBe(true)
  rect = new DOMRect(20, 280, 0, 20)
  resize()
  expect(document.documentElement).toHaveAttribute('data-inline-keyboard')
  expect(scroller.scrollTop).toBe(62)
  expect(host.style.getPropertyValue('--inline-keyboard-inset')).toBe('378px')
})
