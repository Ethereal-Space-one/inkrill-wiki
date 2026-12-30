import '@/lib/i18n'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { EditorState, TextSelection } from 'prosemirror-state'
import { EditorView } from 'prosemirror-view'
import { inlineBlockViews } from '../../collaboration/InlineBlocksViews'
import { readVisualDraft } from './model'
import { VisualLineHandle } from './VisualLineHandle'
import { prepareVisualLineAction } from './visualLineCommands'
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

it('anchors the keyboard menu at the caret on narrow screens and respects outside focus', async () => {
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

it.each([
  ['plain', 'before\n\n```js\ncode\n```'],
  ['quoted', '> ```js\n> code\n> ```'],
  ['multiline', '```js\nfirst\ncode\n```'],
])(
  'uses the same %s code block for keyboard and pointer commands',
  async (_, markdown) => {
    view.destroy()
    const { doc } = readVisualDraft(markdown)
    let offset = -1
    doc.descendants((node, at) => {
      if (node.isText && node.text?.includes('code'))
        offset = at + node.text.indexOf('code') + 2
    })
    const selection = TextSelection.create(doc, offset)
    view = new EditorView(paper, {
      state: EditorState.create({ doc, selection }),
      nodeViews: inlineBlockViews(() => () => {}),
    })
    const pre = view.dom.querySelector<HTMLElement>('.live-code > pre')!
    vi.spyOn(view, 'coordsAtPos').mockReturnValue(new DOMRect(70, 116, 0, 20))
    vi.spyOn(pre, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(60, 110, 220, 85),
    )
    view.focus()
    const onOpen = vi.fn()
    render(
      <VisualLineHandle
        view={view}
        composing={false}
        apply={vi.fn()}
        onOpenChange={onOpen}
        canApply={(line, action) =>
          !!prepareVisualLineAction(view.state, line, action)
        }
      />,
    )
    const states = () =>
      screen
        .getAllByRole('menuitem')
        .map((item) => [
          item.dataset.testid,
          item.hasAttribute('data-disabled'),
          item.hasAttribute('aria-current'),
        ])
    fireEvent.keyDown(view.dom, { key: 'F10', shiftKey: true })
    const menu = screen.getByTestId('visual-line-menu')
    const expected = states()
    expect(screen.getByTestId('visual-line-format-codeBlock')).toHaveAttribute(
      'aria-current',
      'true',
    )
    if (markdown.startsWith('>'))
      expect(screen.getByTestId('visual-line-format-quote')).toHaveAttribute(
        'aria-current',
        'true',
      )
    await waitFor(() =>
      expect(menu.contains(document.activeElement)).toBe(true),
    )
    fireEvent.keyDown(menu, { key: 'Escape' })
    await waitFor(() => expect(view.dom).toHaveFocus())
    expect(view.state.selection.eq(selection)).toBe(true)
    expect(onOpen).toHaveBeenLastCalledWith(false, undefined)
    fireEvent.pointerLeave(paper, { pointerType: 'mouse' })
    expect(screen.queryByTestId('visual-line-handle')).toBeNull()
    fireEvent.pointerMove(pre.querySelector('code')!, {
      pointerType: 'mouse',
      clientX: 65,
      clientY: 120,
    })
    fireEvent.pointerDown(screen.getByTestId('visual-line-handle'), {
      button: 0,
    })
    expect(states()).toEqual(expected)
    expect(onOpen).toHaveBeenCalledTimes(3)
    expect(onOpen.mock.calls[0]).toEqual(onOpen.mock.calls[2])
  },
)

it('only offers the plus at the touched caret and follows keyboard-induced resizes', async () => {
  view.dispatch(
    view.state.tr.setSelection(TextSelection.create(view.state.doc, 2)),
  )
  const paragraph = view.dom.querySelector('p')!
  const bounds = vi.spyOn(paragraph, 'getBoundingClientRect')
  bounds.mockReturnValue(new DOMRect(60, 110, 220, 30))
  const props = { view, composing: false, canApply: () => true, apply: vi.fn() }
  const { rerender } = render(<VisualLineHandle {...props} />)
  expect(screen.queryByTestId('visual-line-handle')).toBeNull()
  fireEvent.pointerUp(paragraph, { pointerType: 'touch' })
  const handle = await screen.findByTestId('visual-line-handle')
  const top = Number.parseFloat(handle.style.top)
  expect(top).toBeGreaterThan(0)
  bounds.mockReturnValue(new DOMRect(60, 145, 220, 30))
  fireEvent.resize(window)
  await waitFor(() =>
    expect(
      Number.parseFloat(screen.getByTestId('visual-line-handle').style.top),
    ).toBeCloseTo(top + 35),
  )
  fireEvent.pointerLeave(paper, { pointerType: 'mouse' })
  expect(screen.getByTestId('visual-line-handle')).toBeVisible()
  fireEvent.pointerDown(screen.getByTestId('visual-line-handle'), {
    button: 0,
    pointerType: 'touch',
  })
  expect(screen.getByTestId('visual-line-menu')).toBeVisible()
  vi.stubGlobal('innerHeight', window.innerHeight + 240)
  fireEvent.resize(window)
  expect(screen.getByTestId('visual-line-menu')).toBeVisible()
  vi.stubGlobal('innerWidth', window.innerWidth + 200)
  fireEvent.resize(window)
  await waitFor(() =>
    expect(screen.queryByTestId('visual-line-menu')).toBeNull(),
  )
  rerender(<VisualLineHandle {...props} suppressed />)
  fireEvent.keyDown(view.dom, { key: 'F10', shiftKey: true })
  expect(screen.queryByTestId('visual-line-menu')).toBeNull()
  expect(screen.queryByTestId('visual-line-handle')).toBeNull()
})

it('tracks the hovered visual line without changing the paragraph target', () => {
  const paragraph = view.dom.querySelector('p')!
  vi.spyOn(paragraph, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(60, 110, 220, 180),
  )
  const onOpen = vi.fn()
  render(
    <VisualLineHandle
      view={view}
      composing={false}
      canApply={() => true}
      apply={vi.fn()}
      onOpenChange={onOpen}
    />,
  )
  const hover = (clientY: number) => {
    fireEvent.pointerMove(paragraph, {
      pointerType: 'mouse',
      clientX: 65,
      clientY,
    })
    return Number.parseFloat(screen.getByTestId('visual-line-handle').style.top)
  }
  const first = hover(120)
  expect(hover(205)).toBeGreaterThan(first + 60)
  fireEvent.pointerDown(screen.getByTestId('visual-line-handle'), { button: 0 })
  expect(onOpen).toHaveBeenLastCalledWith(true, {
    doc: view.state.doc,
    position: 1,
  })
})

it('shows the plus for a focused empty paragraph but removes it during composition', () => {
  view.dispatch(view.state.tr.delete(1, 5))
  const props = { view, canApply: () => true, apply: vi.fn() }
  const { rerender } = render(<VisualLineHandle {...props} composing={false} />)
  expect(screen.getByTestId('visual-line-handle')).toBeVisible()
  rerender(<VisualLineHandle {...props} composing />)
  expect(screen.queryByTestId('visual-line-handle')).toBeNull()
})
