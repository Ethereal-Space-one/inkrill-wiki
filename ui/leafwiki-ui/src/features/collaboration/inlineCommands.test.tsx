import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router'
import { TextSelection } from 'prosemirror-state'
import { columnResizingPluginKey, selectedRect } from 'prosemirror-tables'
import { useTreeStore } from '@/stores/tree'
import type { PageNode } from '@/lib/api/pages'
import { useDialogsStore } from '@/stores/dialogs'
import { visualLink } from '../editor/visual/visualLink'
import { insertVisualTable } from '../editor/visual/visualTableCommands'
import { InlineCommands } from './InlineCommands'
import {
  commandTarget,
  dispatchInline,
  runInlineCommand,
} from './inlineCommandActions'
import { openLiveEditor } from './liveEditor'
import { inlineDestination } from './inlineMedia'
import { readLiveDraft } from './protectedMarkdown'

let live: ReturnType<typeof openLiveEditor>

beforeEach(() => {
  vi.spyOn(document.documentElement, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 640, 480),
  )
  Object.defineProperties(Range.prototype, {
    getClientRects: { configurable: true, value: () => [] },
    getBoundingClientRect: { configurable: true, value: () => new DOMRect() },
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  live?.destroy()
  useDialogsStore.getState().closeDialog()
  Reflect.deleteProperty(Range.prototype, 'getClientRects')
  Reflect.deleteProperty(Range.prototype, 'getBoundingClientRect')
})

function start(content: string, onSelectionTools?: (tools: ReactNode) => void) {
  const onInvalid = vi.fn()
  const onChange = vi.fn()
  live = openLiveEditor(document.body, content, {
    label: '正文',
    inline: true,
    onSelectionTools,
    editable: true,
    onInvalid,
    onChange,
    onSelection: vi.fn(),
  })
  const view = live.commandView()!
  const table = view.dom.querySelector('.tableWrapper')
  if (table)
    vi.spyOn(table, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 0, 480, 260),
    )
  vi.spyOn(window, 'scrollBy').mockImplementation(() => {})
  vi.spyOn(view, 'coordsAtPos').mockReturnValue(new DOMRect(80, 120, 0, 20))
  const select = (from: number, to = from) =>
    view.dispatch(
      view.state.tr.setSelection(
        TextSelection.create(view.state.doc, from, to),
      ),
    )
  const markdown = (): string => onChange.mock.calls.at(-1)?.[0] ?? content
  return { view, select, markdown, onInvalid, onChange }
}

function toolbar() {
  render(<InlineCommands session={{ current: live }} />)
}

function beginResize(view: ReturnType<typeof start>['view']) {
  const headers = view.dom.querySelectorAll('th')
  headers.forEach((cell, index) =>
    Object.defineProperty(cell, 'offsetWidth', {
      configurable: true,
      value: 160 + index * 20,
    }),
  )
  view.dispatch(
    view.state.tr.setMeta(columnResizingPluginKey, { setHandle: 2 }),
  )
  fireEvent.mouseDown(headers[0], { clientX: 160, button: 0 })
  expect(columnResizingPluginKey.getState(view.state)?.dragging).toBeTruthy()
}

describe('inline document commands', () => {
  const table = '|名称 |  数量  |\r\n|:---|---:|\r\n| __茶__ | 48 |'

  it('updates destination decorations on tree changes without dirtying the draft', () => {
    const page = { id: 'home', title: 'Home', path: 'home' } as PageNode
    const dest = { id: 'guide', title: '流程', path: 'guide' } as PageNode
    const initial = useTreeStore.getState()
    try {
      useTreeStore.setState({ byPath: { home: page }, byId: { home: page } })
      const source =
        '[link](/guide#title) [[流程|说明]] [asset](/assets/p/a.txt) [site](https://example.org) [section](#title) ' +
        String.fromCharCode(96) +
        '[code](/bad)' +
        String.fromCharCode(96)
      const { view, onChange } = start(source)
      const broken = () =>
        Array.from(view.dom.querySelectorAll('[data-broken-link]'), (el) =>
          el.getAttribute('data-broken-link'),
        )
      expect(broken()).toEqual(['/guide', 'wikilink:流程'])
      const before = view.state
      useTreeStore.setState({
        byPath: { home: page, guide: dest },
        byId: { home: page, guide: dest },
      })
      expect(broken()).toEqual([])
      useTreeStore.setState({ byPath: { home: page }, byId: { home: page } })
      expect(broken()).toEqual(['/guide', 'wikilink:流程'])
      expect(view.state).toBe(before)
      expect(onChange).not.toHaveBeenCalled()
    } finally {
      useTreeStore.setState(initial)
    }
  })

  it('persists only the width marker on a drag and isolates undo and reset', () => {
    const source = table + '\r\n\r\n尾注'
    const { view, select, markdown, onInvalid } = start(source)
    beginResize(view)
    fireEvent.mouseUp(window, { clientX: 260 })
    const resized =
      table + '\r\n<!-- leafwiki:table-widths=260,180 -->\r\n\r\n尾注'
    expect(markdown()).toBe(resized)
    runInlineCommand(view, 'undo')
    expect(markdown()).toBe(source)
    runInlineCommand(view, 'redo')
    expect(markdown()).toBe(resized)
    select(4)
    runInlineCommand(view, 'resetTableWidths')
    expect(markdown()).toBe(source)
    expect(onInvalid).not.toHaveBeenCalled()
  })

  it('cancels a pending drag when a peer edits or replaces the table', () => {
    const { view, onChange, onInvalid } = start(table)
    beginResize(view)
    const remote =
      table.replace('48', '24') + '\r\n<!-- leafwiki:table-widths=200,120 -->'
    expect(live.applyRemote(remote)).toBe(true)
    fireEvent.mouseUp(window, { clientX: 200 })
    expect(view.state.doc.eq(readLiveDraft(remote).doc)).toBe(true)
    expect(view.dom.querySelector('col')?.style.width).toBe('200px')
    beginResize(view)
    expect(live.applyRemote('表格已移除')).toBe(true)
    fireEvent.mouseUp(window, { clientX: 210 })
    expect(view.state.doc.textContent).toBe('表格已移除')
    expect(onChange).not.toHaveBeenCalled()
    expect(onInvalid).not.toHaveBeenCalled()
  })

  it('cancels a drag when edit permission is revoked', () => {
    const { view, onChange } = start(table)
    beginResize(view)
    live.setEditable(false)
    fireEvent.mouseUp(window, { clientX: 260 })
    expect(view.dom.querySelector('col')?.style.width).toBe('')
    expect(onChange).not.toHaveBeenCalled()
  })

  it('keeps the tapped link when the touch caret arrives after click', () => {
    const panel = vi.fn()
    const { view, select } = start('网址 https://example.org/docs', panel)
    const link = view.dom.querySelector('[data-inline-link]')!
    fireEvent.click(link)
    select(13)
    expect(panel.mock.calls.at(-1)?.[0].props.testId).toBe('live-link-tools')
    select(2)
    expect(panel).toHaveBeenLastCalledWith(null)
  })

  it('offers a safe link on click and leaves the document editable', () => {
    let panel: ReactNode
    const { view, onChange } = start('[示例](https://example.org/)', (node) => {
      panel = node
    })
    const target = view.dom.querySelector('[data-inline-link]')!
    fireEvent.click(target)
    render(<MemoryRouter>{panel}</MemoryRouter>)
    const link = screen.getByTestId('live-link-tools').querySelector('a')!
    expect(link.href).toBe('https://example.org/')
    expect(link.rel).toBe('noopener noreferrer')
    expect(link.target).toBe('_blank')
    expect(onChange).not.toHaveBeenCalled()
  })

  it('opens valid bare and Wiki links in a separate tab without activating code or unsafe destinations', () => {
    const { view, onChange } = start(
      'https://example.org/docs. [[Folder/Guide|指南]] `https://other.org` [bad](javascript:void%280%29)',
    )
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    try {
      const links = view.dom.querySelectorAll('[data-inline-link]')
      expect(links).toHaveLength(2)
      fireEvent.click(links[0], { ctrlKey: true })
      fireEvent.click(links[1], { metaKey: true })
      expect(open).toHaveBeenNthCalledWith(
        1,
        'https://example.org/docs',
        '_blank',
        'noopener,noreferrer',
      )
      expect(open).toHaveBeenNthCalledWith(
        2,
        '/Folder/Guide',
        '_blank',
        'noopener,noreferrer',
      )
      for (const bad of [
        'javascript:alert(1)',
        'data:text/html;base64,cw==',
        'file:///etc',
        'ht\ntps://foo',
        '/\\phish.example',
      ])
        expect(inlineDestination(bad)).toBeUndefined()
      expect(inlineDestination('assets/doc.pdf#page=3')?.tab).toBe(
        '/assets/doc.pdf#page=3',
      )
      expect(inlineDestination('../guide?lang=zh#top')?.tab).toBe(
        '/guide?lang=zh#top',
      )
      expect(onChange).not.toHaveBeenCalled()
    } finally {
      open.mockRestore()
    }
  })

  it('uses versioned image URLs, previews the safe image and offers PDF links', () => {
    const { view, onChange } = start(
      '![插图](/assets/a.png){width=61%} ![手册](/assets/doc.pdf) ![坏图](data:image/svg+xml,abc)',
    )
    const image = view.dom.querySelector<HTMLImageElement>('img[src]')!
    expect(view.dom.querySelectorAll('img[src]')).toHaveLength(1)
    expect(image).toHaveAttribute('alt', '插图')
    expect(image.src).toMatch(/\/assets\/a\.png\?v=\d+$/)
    expect(image.style.width).toBe('61%')
    expect(view.dom.querySelector('[data-inline-link]')).toHaveTextContent(
      '手册',
    )
    fireEvent.click(image)
    expect(useDialogsStore.getState().dialogProps).toMatchObject({
      src: image.src,
      alt: '插图',
    })
    expect(onChange).not.toHaveBeenCalled()
  })

  it('formats a selection from the contextual toolbar and restores the editor focus', async () => {
    const { view, select, markdown } = start('今日计划')
    view.focus()
    select(3, 5)
    toolbar()
    fireEvent.click(await screen.findByTestId('live-command-bold'))
    await waitFor(() => expect(view.hasFocus()).toBe(true))
    expect(markdown()).toBe('今日**计划**')
    const panel = screen.getByTestId('live-selection-toolbar')
    await waitFor(() => expect(panel).toBeVisible())
    fireEvent.keyDown(view.dom, { key: 'Escape', keyCode: 27 })
    expect(panel).not.toBeVisible()
    expect(view.state.selection).toMatchObject({ from: 3, to: 5 })
    runInlineCommand(view, 'undo')
    expect(markdown()).toBe('今日计划')
    runInlineCommand(view, 'redo')
    expect(markdown()).toBe('今日**计划**')
  })

  it('never applies a pending menu operation to a replaced selection or a read-only editor', () => {
    const { view, select, onChange } = start('原文')
    const state = view.state
    expect(commandTarget(live, state)).toBe(view)
    select(1, 3)
    expect(commandTarget(live, state)).toBeUndefined()
    const selected = view.state
    live.setEditable(false)
    expect(commandTarget(live, selected)).toBeUndefined()
    live.setEditable(true)
    expect(live.applyRemote('其他人已修改')).toBe(true)
    expect(commandTarget(live, selected)).toBeUndefined()
    expect(onChange).not.toHaveBeenCalled()
  })

  it('leaves the new content alone when the link dialog outlives its target', async () => {
    const { select, onChange } = start('旧标题')
    select(1, 4)
    toolbar()
    fireEvent.click(await screen.findByTestId('live-command-link'))
    const dialog = useDialogsStore.getState().dialogProps!
    expect(dialog.selectedText).toBe('旧标题')
    live.applyRemote('新标题')
    const apply = dialog.onInsertLink as (text: string, href: string) => void
    apply('旧标题', '/wiki')
    expect(onChange).not.toHaveBeenCalled()
  })

  it('preserves mixed marks when adding a link and rejects unsafe URLs', () => {
    const { view, select, markdown } = start('**今日**计划')
    select(1, 5)
    expect(visualLink(view.state, '今日计划', 'javascript:void(0)')).toBeNull()
    dispatchInline(view, visualLink(view.state, '今日计划', '/wiki')!)
    expect(markdown()).toBe('[**今日**计划](/wiki)')
  })

  it('checks and undoes a task without letting a revoked editor toggle it', () => {
    const { view, markdown, onInvalid } = start('检查记录')
    runInlineCommand(view, 'taskList')
    const box = () => view.dom.querySelector<HTMLInputElement>('li input')!
    fireEvent.click(box())
    expect(markdown()).toBe('- [x] 检查记录')
    runInlineCommand(view, 'undo')
    expect(box()).not.toBeChecked()
    live.setEditable(false)
    fireEvent.click(box())
    expect(box()).not.toBeChecked()
    expect(markdown()).toBe('- [ ] 检查记录')
    expect(onInvalid).not.toHaveBeenCalled()
  })

  it('supports code block Tab and Shift-Tab and returns to a paragraph', () => {
    const { view, select, markdown } = start('const foo')
    select(3)
    runInlineCommand(view, 'codeBlock')
    fireEvent.keyDown(view.dom, { key: 'Tab' })
    expect(markdown()).toContain('\tconst foo')
    fireEvent.keyDown(view.dom, { key: 'Tab', shiftKey: true })
    expect(markdown()).not.toContain('\t')
    runInlineCommand(view, 'paragraph')
    expect(markdown()).toBe('const foo')
  })

  it.each([1, 2])(
    'edits a new %i-row table at the end and continues typing below it',
    (rows) => {
      const { view, markdown, onInvalid } = start('')
      runInlineCommand(view, 'table', insertVisualTable(rows, 2))
      expect(view.dom.querySelectorAll('th')).toHaveLength(2)
      view.dispatch(view.state.tr.insertText('茶'))
      fireEvent.keyDown(view.dom, { key: 'Tab' })
      view.dispatch(view.state.tr.insertText('数量'))
      runInlineCommand(view, 'addColumn')
      expect(selectedRect(view.state).left).toBe(2)
      view.dispatch(view.state.tr.insertText('备注'))
      runInlineCommand(view, 'addRow')
      expect(selectedRect(view.state).top).toBe(1)
      view.dispatch(view.state.tr.insertText('库存'))
      const table = view.state.doc.firstChild!
      expect(table.childCount).toBe(rows + 1)
      expect(table.child(1).child(2).textContent).toBe('库存')
      expect(readLiveDraft(markdown()).doc.firstChild!.eq(table)).toBe(true)
      view.dispatch(view.state.tr.insertText('下文', table.nodeSize + 1))
      expect(markdown()).toContain('下文')
      expect(onInvalid).not.toHaveBeenCalled()
    },
  )

  it('keeps cell source, CRLF, width metadata and untouched protected blocks through table commands', () => {
    const original =
      '|名称|备注|\r\n|---|:---:|\r\n|__茶__|a\\|b|\r\n<!-- leafwiki:table-widths=140,0 -->\r\n\r\n$$\r\nx\r\n$$'
    const { view, markdown, onInvalid } = start(original)
    runInlineCommand(view, 'alignColumnRight')
    expect(view.state.doc.firstChild!.firstChild!.firstChild!.attrs.align).toBe(
      'right',
    )
    runInlineCommand(view, 'addColumn')
    expect(markdown()).toContain('leafwiki:table-widths=140,0,0')
    runInlineCommand(view, 'moveColumnRight')
    expect(markdown()).toContain('__茶__')
    expect(markdown()).toContain('a\\|b')
    expect(markdown()).toContain('$$\r\nx\r\n$$')
    expect(markdown().replaceAll('\r\n', '')).not.toContain('\n')
    runInlineCommand(view, 'resetTableWidths')
    expect(markdown()).not.toContain('leafwiki:table-widths')
    runInlineCommand(view, 'deleteColumn')
    expect(view.dom.querySelectorAll('th')).toHaveLength(2)
    expect(onInvalid).not.toHaveBeenCalled()
  })

  it('restores the exact Markdown of a saved table across undo, redo and unrelated peer edits', () => {
    const table = [
      '| 负责人 | 进度 | 交付日期 |',
      '| --- | --- | --- |',
      '| 小夏 | 复核 | 三月十日 |',
      '| 小林 | 确认 | 三月三日 |',
    ].join('\n')
    const original = ['上文', table, '下文'].join('\n\n')
    const { view, select, markdown, onInvalid } = start(original)
    select(view.state.doc.child(0).nodeSize + 4)
    runInlineCommand(view, 'addColumn')
    const expanded = markdown()
    expect(view.dom.querySelectorAll('th')).toHaveLength(4)
    expect(live.applyRemote(expanded.replace('上文', '其他人新增的上文'))).toBe(
      true,
    )
    runInlineCommand(view, 'undo')
    expect(markdown()).toBe(original.replace('上文', '其他人新增的上文'))
    runInlineCommand(view, 'redo')
    expect(markdown()).toBe(expanded.replace('上文', '其他人新增的上文'))
    runInlineCommand(view, 'undo')
    expect(markdown()).toBe(original.replace('上文', '其他人新增的上文'))
    expect(onInvalid).not.toHaveBeenCalled()
  })

  it('keeps independent source grids for equivalent tables and multiple structural edits', () => {
    const first =
      '|名称|备注|\r\n|---|:---:|\r\n|__茶__|a\\|b|\r\n<!-- leafwiki:table-widths=140,0 -->'
    const second = first.replace('|---|:---:|', '|------|:----:|')
    const original = [first, second].join('\r\n\r\n')
    const { view, select, markdown, onInvalid } = start(original)
    runInlineCommand(view, 'deleteColumn')
    const deleted = markdown()
    expect(deleted).not.toBe(original)
    select(view.state.doc.firstChild!.nodeSize + 4)
    runInlineCommand(view, 'addColumn')
    const inserted = markdown()
    expect(inserted).not.toBe(deleted)
    runInlineCommand(view, 'undo')
    expect(markdown()).toBe(deleted)
    runInlineCommand(view, 'undo')
    expect(markdown()).toBe(original)
    runInlineCommand(view, 'redo')
    expect(markdown()).toBe(deleted)
    runInlineCommand(view, 'redo')
    expect(markdown()).toBe(inserted)
    expect(onInvalid).not.toHaveBeenCalled()
  })

  it('undoes stacked edits against the grid that existed immediately before each command', () => {
    const original = '|名称|交付日期|\n|---|---|\n|茶|明天|'
    const { view, markdown, onInvalid } = start(original)
    view.dispatch(view.state.tr.insertText('新'))
    const updated = markdown()
    expect(updated).toBe(original.replace('名称', '新名称'))
    runInlineCommand(view, 'addColumn')
    const expanded = markdown()
    runInlineCommand(view, 'addRow')
    const withRow = markdown()
    expect(withRow).not.toBe(expanded)
    runInlineCommand(view, 'undo')
    expect(markdown()).toBe(expanded)
    runInlineCommand(view, 'undo')
    expect(markdown()).toBe(updated)
    runInlineCommand(view, 'redo')
    expect(markdown()).toBe(expanded)
    runInlineCommand(view, 'redo')
    expect(markdown()).toBe(withRow)
    expect(onInvalid).not.toHaveBeenCalled()
  })

  it('does not undo local structure across a source-only peer change to that same table', () => {
    const original = '|名称|备注|\n|---|---|\n|茶|日期|'
    const { view, markdown, onChange, onInvalid } = start(original)
    runInlineCommand(view, 'addColumn')
    const expanded = markdown()
    const peer = expanded.replace(/-{2,}/, '------------')
    expect(peer).not.toBe(expanded)
    expect(readLiveDraft(peer).doc.eq(view.state.doc)).toBe(true)
    expect(live.applyRemote(peer)).toBe(true)
    runInlineCommand(view, 'undo')
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(view.dom.querySelectorAll('th')).toHaveLength(3)
    expect(onInvalid).not.toHaveBeenCalled()
  })

  it('refuses to normalize an ambiguous ragged table during structural editing', () => {
    const { view, onInvalid, onChange } = start('|A|B|C|\n|---|---|---|\n|x|y|')
    runInlineCommand(view, 'addColumn')
    expect(onInvalid).toHaveBeenCalledOnce()
    expect(onChange).not.toHaveBeenCalled()
  })
})

function typeSlash(view: ReturnType<typeof start>['view'], data: string) {
  return fireEvent(
    view.dom,
    new InputEvent('beforeinput', {
      bubbles: true,
      cancelable: true,
      inputType: 'insertText',
      data,
    }),
  )
}

describe('inline format choices', () => {
  it('navigates the format strip, exposes mixed styles and cancels without writing', async () => {
    const { view, select, onChange } = start('**本周**计划')
    view.focus()
    select(1, 5)
    const before = view.state
    toolbar()
    expect(screen.queryByTestId('live-toolbar')).toBeNull()
    const trigger = await screen.findByTestId('live-commands')
    expect(trigger).toHaveAccessibleName(trigger.title)
    const bold = screen.getByTestId('live-command-bold')
    await waitFor(() => expect(bold).toBeVisible())
    fireEvent.keyDown(view.dom, { altKey: true, key: 'F10' })
    await waitFor(() => expect(bold).toHaveAttribute('aria-pressed', 'mixed'))
    expect(bold.title).toMatch(/\((Cmd|Ctrl)\+B\)/)
    await waitFor(() => expect(bold).toHaveFocus())
    fireEvent.keyDown(bold, { key: 'ArrowRight', isComposing: true })
    fireEvent.keyDown(bold, { key: 'ArrowRight', altKey: true })
    expect(bold).toHaveFocus()
    fireEvent.keyDown(bold, { key: 'ArrowRight' })
    const italic = screen.getByTestId('live-command-italic')
    expect(italic).toHaveFocus()
    expect(italic).toHaveAttribute('aria-pressed', 'false')
    fireEvent.keyDown(italic, { key: 'ArrowLeft' })
    expect(bold).toHaveFocus()
    fireEvent.keyDown(bold, { key: 'Escape' })
    await waitFor(() => expect(view.hasFocus()).toBe(true))
    expect(screen.queryByTestId('live-command-menu')).toBeNull()
    expect(view.state).toBe(before)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('shows disabled picker items only in the contextual menu and respects outside focus', async () => {
    const { view, onChange } = start('本周计划')
    toolbar()
    view.focus()
    fireEvent.keyDown(view.dom, { altKey: true, key: 'F10' })
    const menu = await screen.findByTestId('live-command-menu')
    expect(menu).toBeVisible()
    expect(screen.getByTestId('live-command-image')).toHaveAttribute(
      'aria-disabled',
      'true',
    )
    expect(screen.getByTestId('live-command-attachment')).toHaveAttribute(
      'aria-disabled',
      'true',
    )
    expect(screen.getByTestId('live-command-pastePlain')).toBeVisible()
    await waitFor(() =>
      expect(menu.contains(document.activeElement)).toBe(true),
    )
    view.focus()
    await waitFor(() =>
      expect(screen.queryByTestId('live-command-menu')).toBeNull(),
    )
    expect(view.hasFocus()).toBe(true)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('shows table controls only in the active table and keeps the selection intact', async () => {
    const { view, onChange } = start('|A|B|\n|---|---|\n|x|y|')
    const original = view.state
    toolbar()
    view.focus()
    const trigger = await screen.findByTestId('live-command-table')
    await waitFor(() => expect(trigger).toBeVisible())
    expect(trigger).toHaveAttribute('aria-haspopup', 'menu')
    expect(screen.queryByTestId('live-command-bold')).toBeNull()
    expect(screen.queryByTestId('live-command-deleteRow')).toBeNull()
    fireEvent.keyDown(trigger, { key: 'Enter' })
    expect(await screen.findByTestId('live-command-deleteRow')).toBeVisible()
    expect(screen.queryByTestId('live-command-attachment')).toBeNull()
    expect(view.state).toBe(original)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('returns keyboard focus to the original caret when the menu closes', async () => {
    const { view, select } = start('文字')
    toolbar()
    view.focus()
    select(2)
    fireEvent.keyDown(view.dom, { altKey: true, key: 'F10' })
    const format = await screen.findByTestId('live-command-codeBlock')
    fireEvent.keyDown(format, { key: 'Escape' })
    await waitFor(() => expect(view.hasFocus()).toBe(true))
    expect(view.state.selection.from).toBe(2)
    expect(screen.queryByTestId('live-command-menu')).toBeNull()
  })

  it('shows all heading levels together and marks the active block', async () => {
    const { view, markdown } = start('## Overview')
    toolbar()
    view.focus()
    fireEvent.keyDown(view.dom, { altKey: true, key: 'F10' })
    const menu = await screen.findByTestId('live-command-menu')
    expect(menu).toHaveTextContent('Heading 2')
    expect(screen.getByTestId('live-command-heading2')).toHaveAttribute(
      'aria-current',
      'true',
    )
    fireEvent.click(screen.getByTestId('live-command-heading5'))
    await waitFor(() => expect(view.hasFocus()).toBe(true))
    expect(markdown()).toBe('##### Overview')
  })

  it('does not expose any insertion control for an implicit initial caret', () => {
    const { onChange, view } = start('# Title')
    toolbar()
    fireEvent.keyDown(view.dom, { altKey: true, key: 'F10' })
    expect(screen.queryByTestId('live-commands')).toBeNull()
    expect(screen.queryByTestId('live-command-table')).toBeNull()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(view.hasFocus()).toBe(false)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('waits for the end of a drag, keeps a backwards range and hides the strip on collapse', async () => {
    const { view, select, markdown } = start('今日计划')
    view.focus()
    toolbar()
    fireEvent.keyDown(view.dom, { altKey: true, key: 'F10' })
    fireEvent.keyDown(await screen.findByTestId('live-command-codeBlock'), {
      key: 'Escape',
    })
    await waitFor(() => expect(view.hasFocus()).toBe(true))
    fireEvent.pointerDown(view.dom, { button: 0, pointerId: 1 })
    select(5, 3)
    const bar = await screen.findByTestId('live-selection-toolbar')
    expect(bar).not.toBeVisible()
    fireEvent.pointerUp(document, { pointerId: 1 })
    await waitFor(() => expect(bar).toBeVisible())
    fireEvent.click(screen.getByTestId('live-command-bold'))
    expect(markdown()).toBe('今日**计划**')
    expect(view.state.selection).toMatchObject({ anchor: 5, head: 3 })
    select(2)
    await waitFor(() => expect(bar).not.toBeInTheDocument())
  })

  it('does not retarget a pending selection button after another selection', async () => {
    const { view, select, onChange } = start('甲乙丙丁')
    view.focus()
    select(1, 3)
    toolbar()
    const b = await screen.findByTestId('live-command-bold')
    fireEvent.pointerDown(b)
    select(3, 5)
    fireEvent.click(b)
    expect(onChange).not.toHaveBeenCalled()
    expect(view.state.selection).toMatchObject({ from: 3, to: 5 })
  })

  it('keeps a slash query out of drafts and applies only a confirmed command', () => {
    const { view, onChange } = start('')
    render(<InlineCommands session={{ current: live }} />)
    view.focus()
    const before = view.state
    expect(typeSlash(view, '/')).toBe(false)
    const query = screen.getByTestId('live-slash-query')
    expect(query).toHaveFocus()
    fireEvent.change(query, { target: { value: 'h2' } })
    fireEvent.keyDown(query, { key: 'Escape' })
    expect(view.hasFocus()).toBe(true)
    expect(view.state).toBe(before)
    expect(onChange).not.toHaveBeenCalled()
    expect(typeSlash(view, '/h5')).toBe(false)
    fireEvent.keyDown(screen.getByTestId('live-slash-query'), { key: 'Enter' })
    expect(view.state.doc.firstChild?.attrs.level).toBe(5)
    expect(view.state.doc.textContent).toBe('')
    runInlineCommand(view, 'undo')
    expect(view.state.doc.eq(before.doc)).toBe(true)
    expect(onChange.mock.calls.every(([md]) => !md.includes('/'))).toBe(true)
  })

  it('preserves literal text explicitly and resumes ordinary path typing', () => {
    const { view, markdown } = start('')
    render(<InlineCommands session={{ current: live }} />)
    view.focus()
    expect(typeSlash(view, '/h3')).toBe(false)
    fireEvent.click(screen.getByTestId('live-slash-literal'))
    expect(markdown()).toBe('/h3')
    runInlineCommand(view, 'undo')
    expect(typeSlash(view, '/')).toBe(false)
    fireEvent.change(screen.getByTestId('live-slash-query'), {
      target: { value: 'tmp/home' },
    })
    expect(markdown()).toBe('/tmp/home')
    expect(screen.queryByTestId('live-slash-query')).toBeNull()
    expect(typeSlash(view, '/')).toBe(true)
  })

  it('never formats a new draft from a stale slash menu', () => {
    const { view, onChange } = start('')
    render(<InlineCommands session={{ current: live }} />)
    view.focus()
    expect(typeSlash(view, '/h2')).toBe(false)
    expect(live.applyRemote('Remote')).toBe(true)
    fireEvent.keyDown(screen.getByTestId('live-slash-query'), { key: 'Enter' })
    expect(view.state.doc.textContent).toBe('Remote')
    expect(view.dom.querySelector('h2')).toBeNull()
    expect(onChange).not.toHaveBeenCalled()
  })
})
