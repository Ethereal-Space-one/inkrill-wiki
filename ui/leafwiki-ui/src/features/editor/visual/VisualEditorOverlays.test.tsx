import '@/lib/i18n'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { EditorState, TextSelection } from 'prosemirror-state'
import { EditorView } from 'prosemirror-view'
import { readVisualDraft } from './model'
import { VisualLineHandle } from './VisualLineHandle'
import { VisualSelectionTools } from './VisualSelectionTools'

let paper: HTMLElement
let view: EditorView

beforeEach(() => {
  paper = document.createElement('div')
  paper.className = 'inline-document'
  document.body.append(paper)
  vi.spyOn(paper, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(20, 90, 280, 400),
  )
  vi.spyOn(document.documentElement, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 320, 530),
  )
  const { doc } = readVisualDraft('正文段落')
  view = new EditorView(paper, {
    state: EditorState.create({
      doc,
      selection: TextSelection.create(doc, 1, 3),
    }),
  })
  vi.spyOn(view, 'coordsAtPos').mockReturnValue(new DOMRect(120, 180, 0, 22))
  view.focus()
})

afterEach(() => {
  view.destroy()
  paper.remove()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('navigates only enabled selection tools and returns to the unchanged selection', async () => {
  const { selection } = view.state
  render(
    <VisualSelectionTools
      session={{
        view,
        handle: { focus: () => view.focus() },
        onSelectionEscape: vi.fn(),
      }}
      selection={selection}
    >
      <button>Bold</button>
      <button disabled>Italic</button>
      <button>Code</button>
    </VisualSelectionTools>,
  )
  const first = screen.getByText('Bold')
  const last = screen.getByText('Code')
  await waitFor(() => expect(first).toBeVisible())
  fireEvent.keyDown(view.dom, { key: 'F10', altKey: true })
  expect(first).toHaveFocus()
  fireEvent.keyDown(first, { key: 'ArrowRight' })
  expect(last).toHaveFocus()
  fireEvent.keyDown(last, { key: 'ArrowRight' })
  expect(first).toHaveFocus()
  fireEvent.keyDown(first, { key: 'End' })
  expect(last).toHaveFocus()
  fireEvent.keyDown(last, { key: 'Escape' })
  expect(first).not.toBeVisible()
  expect(view.dom).toHaveFocus()
  expect(view.state.selection).toBe(selection)
})

it('anchors the keyboard menu at the caret with a hidden gutter and respects outside focus', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  render(
    <>
      <VisualLineHandle
        view={view}
        composing={false}
        canApply={() => true}
        apply={vi.fn()}
      />
      <input aria-label="Search" />
    </>,
  )
  fireEvent.keyDown(view.dom, { key: 'F10', shiftKey: true, isComposing: true })
  expect(screen.queryByTestId('visual-line-menu')).toBeNull()
  fireEvent.keyDown(view.dom, { key: 'F10', shiftKey: true })
  expect(screen.getByTestId('visual-line-handle')).toHaveStyle({
    visibility: 'hidden',
    display: 'grid',
    left: '100px',
    top: '90px',
  })
  const menu = screen.getByTestId('visual-line-menu')
  await waitFor(() => expect(menu.contains(document.activeElement)).toBe(true))
  expect(screen.getAllByRole('menuitem')).toHaveLength(17)
  expect(screen.getByTestId('visual-line-format-paragraph')).toHaveAttribute(
    'aria-current',
    'true',
  )
  expect(
    screen.getByTestId('visual-line-format-heading2'),
  ).toHaveAccessibleName()
  const search = screen.getByLabelText('Search')
  act(() => search.focus())
  await waitFor(() => expect(menu).not.toBeInTheDocument())
  expect(search).toHaveFocus()
})

it('restores keyboard focus when the line menu is dismissed with Escape', async () => {
  const apply = vi.fn()
  render(
    <VisualLineHandle
      view={view}
      composing={false}
      canApply={() => true}
      apply={apply}
    />,
  )
  fireEvent.keyDown(view.dom, { key: 'ContextMenu' })
  const menu = screen.getByTestId('visual-line-menu')
  await waitFor(() => expect(menu.contains(document.activeElement)).toBe(true))
  fireEvent.keyDown(menu, { key: 'Escape' })
  await waitFor(() => expect(view.dom).toHaveFocus())
  expect(menu).not.toBeInTheDocument()
  expect(apply).not.toHaveBeenCalled()
})
