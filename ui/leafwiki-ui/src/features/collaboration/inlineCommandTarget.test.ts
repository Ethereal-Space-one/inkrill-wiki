import { fireEvent, renderHook, waitFor } from '@testing-library/react'
import { undo } from 'prosemirror-history'
import { TextSelection } from 'prosemirror-state'
import { CellSelection } from 'prosemirror-tables'
import { useDialogsStore } from '@/stores/dialogs'
import type { AssetManagerDialogProps } from '../assets/AssetManagerDialog'
import { openLiveEditor } from './liveEditor'
import {
  canClearInlineStyles,
  clearInlineStyles,
  commandTarget,
  runInlineCommand,
} from './inlineCommandActions'
import {
  inlineTargetStatus,
  revealInlineTarget,
  subscribeInlineTarget,
} from './inlineCommandTarget'
import { useInlineAssets } from './useInlineAssets'

const scroller = document.createElement('div')
scroller.id = 'scroll-container'
let live: ReturnType<typeof openLiveEditor> | undefined

function start(content = '今日复核') {
  const onChange = vi.fn()
  const host = document.createElement('div')
  scroller.appendChild(host)
  live = openLiveEditor(host, content, {
    inline: true,
    editable: true,
    label: '正文',
    onChange,
    onSelection: vi.fn(),
    onInvalid: vi.fn(),
  })
  const view = live.commandView()!
  const coords = vi
    .spyOn(view, 'coordsAtPos')
    .mockImplementation(() => new DOMRect(40, 150 - scroller.scrollTop, 0, 20))
  const select = (anchor: number, head = anchor) =>
    view.dispatch(
      view.state.tr.setSelection(
        TextSelection.create(view.state.doc, anchor, head),
      ),
    )
  return { host, session: live, view, coords, select, onChange }
}

beforeEach(() => {
  document.body.appendChild(scroller)
  vi.spyOn(window, 'scrollBy').mockImplementation(() => {})
  scroller.scrollTop = 0
  vi.spyOn(scroller, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 60, 320, 200),
  )
})

afterEach(() => {
  live?.destroy()
  live = undefined
  scroller.remove()
  scroller.replaceChildren()
  useDialogsStore.getState().closeDialog()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('tracks a deliberate local target, stored marks, selection and peers without adopting the initial title', () => {
  const { view, session, select, onChange } = start('# 标题\n\n正文')
  expect(inlineTargetStatus(view)).toBe('unplaced')
  expect(revealInlineTarget(view)).toBe(false)
  expect(session.applyRemote('# 新标题\n\n正文')).toBe(true)
  expect(inlineTargetStatus(view)).toBe('unplaced')
  const changed = vi.fn()
  const stop = subscribeInlineTarget(view, changed)
  try {
    view.focus()
    expect(inlineTargetStatus(view)).toBe('ready')
    expect(changed).toHaveBeenCalled()
    changed.mockClear()
    select(6)
    expect(changed).toHaveBeenCalled()
    changed.mockClear()
    runInlineCommand(view, 'bold')
    expect(view.state.storedMarks?.[0].type.name).toBe('strong')
    expect(changed).toHaveBeenCalled()
    select(8, 6)
    const origin = view.state
    changed.mockClear()
    expect(session.applyRemote('# 新标题\n\n其他人')).toBe(true)
    expect(inlineTargetStatus(view, origin)).toBe('stale')
    expect(revealInlineTarget(view, origin)).toBe(false)
    expect(changed).toHaveBeenCalled()
    expect(onChange).not.toHaveBeenCalled()
  } finally {
    stop()
  }
  changed.mockClear()
  select(7)
  expect(changed).not.toHaveBeenCalled()
})

it('reveals a backward selection without editing or scrolling it back during ordinary reading', async () => {
  const { view, select, onChange } = start()
  view.focus()
  select(5, 3)
  const before = view.state
  const changed = vi.fn()
  const stop = subscribeInlineTarget(view, changed)
  try {
    scroller.scrollTop = 400
    fireEvent.scroll(scroller)
    await waitFor(() => expect(changed).toHaveBeenCalled())
    expect(inlineTargetStatus(view, before)).toBe('offscreen')
    expect(scroller.scrollTop).toBe(400)
    expect(revealInlineTarget(view, before)).toBe(true)
    expect(inlineTargetStatus(view, before)).toBe('ready')
    expect(view.state).toBe(before)
    expect(view.state.selection).toMatchObject({ anchor: 5, head: 3 })
    expect(undo(view.state)).toBe(false)
    expect(onChange).not.toHaveBeenCalled()
  } finally {
    stop()
  }
})

it('handles the visible keyboard viewport and horizontal clipping in a wide table', () => {
  const { view, coords, select } = start('| A | B |\n|---|---|\n| 1 | 2 |')
  select(4)
  const table = view.dom.querySelector<HTMLElement>('.tableWrapper')!
  vi.spyOn(table, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(20, 100, 140, 160),
  )
  coords.mockImplementation(
    () => new DOMRect(245 - table.scrollLeft, 150, 0, 20),
  )
  expect(inlineTargetStatus(view)).toBe('offscreen')
  expect(revealInlineTarget(view)).toBe(true)
  expect(table.scrollLeft).toBeGreaterThan(0)
  expect(inlineTargetStatus(view)).toBe('ready')
  vi.stubGlobal('visualViewport', { offsetTop: 0, height: 140 })
  expect(inlineTargetStatus(view)).toBe('offscreen')
})

it('restores the target before applying an offscreen keyboard shortcut on a second press', () => {
  const { view, select, onChange } = start()
  view.focus()
  select(5, 3)
  scroller.scrollTop = 500
  const bold = () => fireEvent.keyDown(view.dom, { key: 'b', ctrlKey: true })
  bold()
  expect(inlineTargetStatus(view)).toBe('ready')
  expect(onChange).not.toHaveBeenCalled()
  bold()
  expect(onChange).toHaveBeenCalledExactlyOnceWith('今日**复核**')
})

it('rejects snapshots across composition, hidden documents, permission changes and view teardown', async () => {
  const { host, view, session, select } = start()
  view.focus()
  select(1, 3)
  const saved = view.state
  fireEvent.compositionStart(view.dom)
  expect(inlineTargetStatus(view, saved)).toBe('stale')
  expect(revealInlineTarget(view, saved)).toBe(false)
  fireEvent.compositionEnd(view.dom, { data: '' })
  await waitFor(() => expect(session.commandView()).toBe(view))
  host.hidden = true
  expect(inlineTargetStatus(view)).toBe('stale')
  await Promise.resolve()
  host.hidden = false
  expect(inlineTargetStatus(view)).toBe('unplaced')
  select(3, 1)
  const replacement = view.state
  session.setEditable(false)
  expect(inlineTargetStatus(view)).toBe('stale')
  session.setEditable(true)
  expect(inlineTargetStatus(view)).toBe('unplaced')
  expect(commandTarget(session, replacement)).toBeUndefined()
  session.destroy()
  expect(inlineTargetStatus(view, replacement)).toBe('stale')
  const next = start()
  expect(inlineTargetStatus(next.view, replacement)).toBe('stale')
  expect(inlineTargetStatus(next.view)).toBe('unplaced')
})

it('clears selected styles in a single undoable edit without losing links or headings', () => {
  const { view, select, onChange } = start('## [**正文**](/page)')
  expect(canClearInlineStyles(view.state)).toBe(false)
  select(3, 1)
  expect(canClearInlineStyles(view.state)).toBe(true)
  expect(clearInlineStyles(view)).toBe(true)
  expect(onChange).toHaveBeenCalledExactlyOnceWith('## [正文](/page)')
  expect(canClearInlineStyles(view.state)).toBe(false)
  expect(clearInlineStyles(view)).toBe(false)
  expect(view.state.selection).toMatchObject({ anchor: 3, head: 1 })
  expect(undo(view.state, view.dispatch)).toBe(true)
  expect(onChange).toHaveBeenLastCalledWith('## [**正文**](/page)')
})

it('only clears the cells included in a rectangular selection', () => {
  const { view, onChange } = start(
    '|A|B|\n|---|---|\n|**甲**|**乙**|\n|**丙**|**丁**|',
  )
  const { doc } = view.state
  const cells: number[] = []
  doc.descendants((node, pos) => {
    if (node.isText && ['甲', '丙'].includes(node.text!)) cells.push(pos - 2)
  })
  view.dispatch(
    view.state.tr.setSelection(CellSelection.create(doc, cells[0], cells[1])),
  )
  expect(canClearInlineStyles(view.state)).toBe(true)
  expect(clearInlineStyles(view)).toBe(true)
  expect(
    [...view.dom.querySelectorAll('strong')].map((node) => node.textContent),
  ).toEqual(['乙', '丁'])
  expect(onChange).toHaveBeenCalledTimes(1)
})

it('lets users manage files without choosing an insertion site, including locating a reference', () => {
  const { session, view, onChange } = start('# 标题\n\n[附件](/assets/p/a.txt)')
  const { result } = renderHook(() =>
    useInlineAssets('p', { current: session }),
  )
  const dialog = () =>
    useDialogsStore.getState().dialogProps as AssetManagerDialogProps
  result.current.picker('files')
  expect(dialog().onInsert('[new](/assets/p/b.txt)')).toBe(false)
  dialog().onCloseFocus?.()
  expect(view.hasFocus()).toBe(false)
  expect(inlineTargetStatus(view)).toBe('unplaced')
  result.current.picker('files')
  expect(dialog().references?.apply('/assets/p/a.txt', 0, 'locate')).toBe(true)
  dialog().onCloseFocus?.()
  expect(view.hasFocus()).toBe(true)
  expect(view.state.selection.empty).toBe(false)
  expect(onChange).not.toHaveBeenCalled()
})

it('rechecks insertion after scrolling and does not focus a different document on close', () => {
  const { session, view, select, onChange } = start()
  const pointer = { current: session }
  const { result } = renderHook(() => useInlineAssets('p', pointer))
  view.focus()
  select(3)
  result.current.picker('attachment')
  const dialog = useDialogsStore.getState()
    .dialogProps as AssetManagerDialogProps
  scroller.scrollTop = 900
  expect(dialog.onInsert('[new](/assets/p/b.txt)')).toBe(false)
  expect(onChange).not.toHaveBeenCalled()
  scroller.scrollTop = 0
  expect(dialog.onInsert('[new](/assets/p/b.txt)')).toBe(true)
  expect(onChange).toHaveBeenCalledExactlyOnceWith(
    '今日[new](/assets/p/b.txt)复核',
  )
  session.destroy()
  const next = start()
  pointer.current = next.session
  dialog.onCloseFocus?.()
  expect(next.view.hasFocus()).toBe(false)
  expect(dialog.onInsert('x')).toBe(false)
  expect(next.onChange).not.toHaveBeenCalled()
})

it.each(['image', 'attachment'] as const)(
  'inserts a line %s below existing text only on confirmation and undoes once',
  (mode) => {
    const { session, view, select, onChange } = start('原段落\n\n后一段')
    const { result } = renderHook(() =>
      useInlineAssets('p', { current: session }),
    )
    const dialog = () =>
      useDialogsStore.getState().dialogProps as AssetManagerDialogProps
    view.focus()
    select(2)
    result.current.picker(mode, true)
    dialog().onCloseFocus?.()
    expect(onChange).not.toHaveBeenCalled()
    result.current.picker(mode, true)
    const asset =
      mode === 'image' ? '![a](/assets/p/a.png)' : '[a](/assets/p/a.pdf)'
    expect(dialog().onInsert(asset)).toBe(true)
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenLastCalledWith(
      '原段落\n\n' + asset + '\n\n后一段',
    )
    expect(undo(view.state, view.dispatch)).toBe(true)
    expect(onChange).toHaveBeenLastCalledWith('原段落\n\n后一段')
  },
)

it.each(['image', 'attachment'] as const)(
  'keeps %s inside the checked parent without adding a sibling or moving its child',
  (mode) => {
    const original = '- [x] 读书\n  - [ ] 子项'
    const { session, view, select, onChange } = start(original)
    const { result } = renderHook(() =>
      useInlineAssets('p', { current: session }),
    )
    view.focus()
    select(4)
    result.current.picker(mode, true)
    const dialog = useDialogsStore.getState()
      .dialogProps as AssetManagerDialogProps
    const asset =
      mode === 'image' ? '![a](/assets/p/a.png)' : '[a](/assets/p/a.pdf)'
    expect(dialog.onInsert(asset)).toBe(true)
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(view.dom.querySelectorAll('li')).toHaveLength(2)
    expect(view.dom.querySelector('li li p')).toHaveTextContent('子项')
    expect(view.state.doc.firstChild?.firstChild?.attrs.checked).toBe(true)
    expect(onChange.mock.calls[0][0]).toContain('  ' + asset)
    expect(undo(view.state, view.dispatch)).toBe(true)
    expect(onChange).toHaveBeenLastCalledWith(original)
  },
)
