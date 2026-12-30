import '@/lib/i18n'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { EditorState, TextSelection } from 'prosemirror-state'
import { EditorView } from 'prosemirror-view'
import { MemoryRouter } from 'react-router'
import { readVisualDraft } from '../editor/visual/model'
import { createSelectionTools } from './selectionTools'

let view: EditorView
let tools: ReturnType<typeof createSelectionTools>
const href = 'https://example.org'

beforeEach(() => {
  const { doc } = readVisualDraft('[复核](https://example.org) review 文件')
  view = new EditorView(document.body, {
    state: EditorState.create({ doc, selection: TextSelection.create(doc, 2) }),
  })
  vi.spyOn(document.documentElement, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 320, 640),
  )
  vi.spyOn(view, 'coordsAtPos').mockReturnValue(new DOMRect(40, 119, 0, 20))
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  vi.spyOn(window, 'scrollBy').mockImplementation(() => {})
  const rendered = render(null, { wrapper: MemoryRouter })
  tools = createSelectionTools(view, rendered.rerender, () => view)
  view.focus()
})

afterEach(() => {
  tools.destroy()
  view.destroy()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function showLink() {
  tools.showLink(
    href,
    view.dom.querySelector<HTMLElement>('[data-visual-link]')!,
  )
  const panel = screen.getByTestId('live-link-tools')
  await waitFor(() => expect(panel).toBeVisible())
  return panel
}

it('keeps Alt+F10, arrow navigation and Escape on an open link preview', async () => {
  const original = view.state.selection
  const panel = await showLink()
  expect(panel).toHaveAttribute('role', 'group')
  fireEvent.keyDown(view.dom, { key: 'F10', altKey: true })
  expect(screen.getByRole('link')).toHaveFocus()
  fireEvent.keyDown(screen.getByRole('link'), { key: 'ArrowRight' })
  const close = screen.getByTestId('live-link-close')
  expect(close).toHaveFocus()
  fireEvent.keyDown(close, { key: 'Escape' })
  expect(panel).not.toBeVisible()
  expect(view.dom).toHaveFocus()
  expect(view.state.selection).toBe(original)
})

it('closes the preview on a drag or backward selection without opening a duplicate toolbar', async () => {
  const panel = await showLink()
  fireEvent.pointerDown(view.dom, { pointerType: 'touch' })
  expect(panel).not.toBeInTheDocument()
  view.dispatch(
    view.state.tr.setSelection(TextSelection.create(view.state.doc, 3, 1)),
  )
  tools.update()
  expect(screen.queryByTestId('live-selection-tools')).not.toBeInTheDocument()
  expect(screen.queryByTestId('live-link-tools')).not.toBeInTheDocument()
  expect(view.state.selection).toMatchObject({ anchor: 3, head: 1 })
})

it('keeps the link preview within the visible viewport and closes it without editing', async () => {
  const viewport = Object.assign(new EventTarget(), {
    offsetLeft: 12,
    offsetTop: 80,
    width: 288,
    height: 225,
  })
  vi.stubGlobal('visualViewport', viewport)
  const original = view.state
  const panel = await showLink()
  vi.spyOn(panel, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 240, 54),
  )
  viewport.dispatchEvent(new Event('resize'))
  await waitFor(() =>
    expect(panel).toHaveStyle({
      top: '159px',
      left: '18px',
      maxWidth: '276px',
    }),
  )
  viewport.offsetTop = 150
  viewport.dispatchEvent(new Event('scroll'))
  await waitFor(() => expect(panel).not.toBeVisible())
  viewport.offsetTop = 0
  viewport.dispatchEvent(new Event('scroll'))
  await waitFor(() => expect(panel).toBeVisible())
  fireEvent.click(screen.getByTestId('live-link-close'))
  expect(panel).not.toBeInTheDocument()
  expect(view.state).toBe(original)
  expect(view.hasFocus()).toBe(true)
})
