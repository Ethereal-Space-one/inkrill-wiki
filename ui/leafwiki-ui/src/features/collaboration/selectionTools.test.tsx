import '@/lib/i18n'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { EditorState, TextSelection } from 'prosemirror-state'
import { EditorView } from 'prosemirror-view'
import { readVisualDraft } from '../editor/visual/model'
import { createSelectionTools } from './selectionTools'

let view: EditorView
let tools: ReturnType<typeof createSelectionTools>
const touch = { pointerType: 'touch', pointerId: 5, button: 0 }
const frame = () => new Promise(requestAnimationFrame)

beforeEach(() => {
  const { doc } = readVisualDraft('复核 review 文件')
  view = new EditorView(document.body, {
    state: EditorState.create({
      doc,
      selection: TextSelection.create(doc, 1, 3),
    }),
  })
  vi.spyOn(document.documentElement, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 320, 640),
  )
  vi.spyOn(view, 'coordsAtPos').mockReturnValue(new DOMRect(40, 119, 0, 20))
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  vi.spyOn(window, 'scrollBy').mockImplementation(() => {})
  const rendered = render(null)
  tools = createSelectionTools(view, rendered.rerender, () => view)
  view.focus()
})

afterEach(() => {
  tools.destroy()
  view.destroy()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('formats the selected word after double tap even if :active persists past pointerup', async () => {
  const matches = view.dom.matches.bind(view.dom)
  vi.spyOn(view.dom, 'matches').mockImplementation(
    (selector) => selector === ':active' || matches(selector),
  )
  for (let tap = 0; tap < 2; tap++) {
    expect(fireEvent.pointerDown(view.dom, touch)).toBe(true)
    fireEvent.pointerUp(view.dom, touch)
  }
  tools.update()
  const bold = screen.getByTestId('live-format-bold')
  await waitFor(() => expect(bold).toBeVisible())
  fireEvent.pointerDown(bold, touch)
  fireEvent.pointerUp(bold, touch)
  fireEvent.click(bold)
  expect(view.hasFocus()).toBe(true)
  expect(view.state.selection).toMatchObject({ from: 1, to: 3 })
  expect(view.state.doc.firstChild?.firstChild?.text).toBe('复核')
  expect(view.state.doc.firstChild?.firstChild?.marks[0].type.name).toBe(
    'strong',
  )
})

it('stays hidden during a drag started before mount and resumes after release or cancellation', async () => {
  const mouse = { pointerType: 'mouse', pointerId: 1, button: 0 }
  fireEvent.pointerDown(view.dom, mouse)
  tools.update()
  const panel = screen.getByTestId('live-selection-tools')
  fireEvent.pointerUp(document.body, touch)
  await frame()
  expect(panel).not.toBeVisible()
  fireEvent.pointerUp(document.body, mouse)
  await waitFor(() => expect(panel).toBeVisible())
  fireEvent.pointerDown(view.dom, mouse)
  fireEvent.pointerMove(view.dom, { ...mouse, buttons: 1 })
  await waitFor(() => expect(panel).not.toBeVisible())
  fireEvent.pointerMove(view.dom, { ...mouse, buttons: 0 })
  await waitFor(() => expect(panel).toBeVisible())
  fireEvent.pointerDown(view.dom, touch)
  await waitFor(() => expect(panel).not.toBeVisible())
  fireEvent.pointerCancel(view.dom, touch)
  await waitFor(() => expect(panel).toBeVisible())
  fireEvent.pointerDown(view.dom, touch)
  await waitFor(() => expect(panel).not.toBeVisible())
  fireEvent(window, new Event('blur'))
  await waitFor(() => expect(panel).toBeVisible())
})

it('moves away from the selection and keeps the buttons inside the visible viewport', async () => {
  const viewport = Object.assign(new EventTarget(), {
    offsetLeft: 12,
    offsetTop: 80,
    width: 288,
    height: 225,
  })
  vi.stubGlobal('visualViewport', viewport)
  tools.update()
  const panel = screen.getByTestId('live-selection-tools')
  vi.spyOn(panel, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 240, 54),
  )
  await waitFor(() =>
    expect(panel).toHaveStyle({
      top: '159px',
      left: '18px',
      maxWidth: '276px',
    }),
  )
  viewport.offsetTop = 0
  viewport.height = 156
  viewport.dispatchEvent(new Event('resize'))
  await waitFor(() => expect(panel).toHaveStyle({ top: '45px' }))
  viewport.offsetTop = 150
  viewport.dispatchEvent(new Event('scroll'))
  await waitFor(() => expect(panel).not.toBeVisible())
})
