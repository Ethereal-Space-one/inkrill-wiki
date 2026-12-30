import '@/lib/i18n'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { redo, undo } from 'prosemirror-history'
import { TextSelection } from 'prosemirror-state'
import { MemoryRouter } from 'react-router'
import { MarkdownLink } from '../preview/MarkdownLink'
import { dispatchInline } from './inlineCommandActions'
import {
  prepareInlineToken,
  removeInlineToken,
  tokenTarget,
  type TokenInput,
} from './inlineTokenCommands'
import { parseInlineToken } from './inlineTokenSyntax'
import {
  canInsertToken,
  InlineTokenDialog,
  useInlineTokenClick,
} from './InlineTokens'
import { openLiveEditor } from './liveEditor'

let live: ReturnType<typeof openLiveEditor>

function start(source: string) {
  const onChange = vi.fn()
  const onInvalid = vi.fn()
  live = openLiveEditor(document.body, source, {
    label: '正文',
    inline: true,
    editable: true,
    onSelection: vi.fn(),
    onChange,
    onInvalid,
  })
  const view = live.commandView()!
  vi.spyOn(view, 'coordsAtPos').mockReturnValue(new DOMRect(20, 40, 0, 22))
  const select = (from: number, to = from) =>
    view.dispatch(
      view.state.tr.setSelection(
        TextSelection.create(view.state.doc, from, to),
      ),
    )
  const insert = (input: TokenInput) => {
    const tr = prepareInlineToken(view.state, input)
    expect(tr).toBeDefined()
    expect(dispatchInline(view, tr!)).toBe(true)
    expect(onInvalid).not.toHaveBeenCalled()
  }
  const chips = () => view.dom.querySelectorAll('[data-inkrill-token]')
  const read = (): string => onChange.mock.calls.at(-1)?.[0] ?? source
  return { view, select, insert, read, chips, onChange }
}

beforeEach(() => {
  Object.defineProperties(Range.prototype, {
    getClientRects: { configurable: true, value: () => [] },
    getBoundingClientRect: { configurable: true, value: () => new DOMRect() },
  })
})

afterEach(() => {
  live?.destroy()
  vi.restoreAllMocks()
  Reflect.deleteProperty(Range.prototype, 'getBoundingClientRect')
  Reflect.deleteProperty(Range.prototype, 'getClientRects')
})

it.each([
  '#inkrill-status-',
  '#inkrill-status-grey',
  '#inkrill-status-redder',
  '#inkrill-status-green?query',
  '/other#inkrill-date-2028-04-01',
  '#inkrill-date-0000-01-01',
  '#inkrill-date-2026-02-29',
  '#inkrill-date-2026-04-31',
  '#inkrill-date-2026-13-12',
])('preserves ordinary links and rejects malformed tokens %s', (href) => {
  expect(parseInlineToken(href)).toBeUndefined()
  const { view, chips } = start('[保留](' + href + ')')
  expect(chips()).toHaveLength(0)
  expect(view.dom.querySelector('[data-inline-link]')).toHaveTextContent('保留')
})

it('reads badges and leap days without navigating, while regular links remain links', () => {
  render(
    <MemoryRouter>
      <MarkdownLink href="#inkrill-status-green">已完成</MarkdownLink>
      <MarkdownLink href="#inkrill-date-2028-02-29">2028-02-29</MarkdownLink>
      <MarkdownLink href="#inkrill-status-green" title="ordinary">
        标题
      </MarkdownLink>
    </MemoryRouter>,
  )
  expect(screen.getByText('已完成')).toHaveAttribute(
    'data-token-color',
    'green',
  )
  expect(screen.getByText('2028-02-29')).toHaveAttribute(
    'datetime',
    '2028-02-29',
  )
  expect(screen.getByRole('link', { name: '标题' })).toHaveAttribute(
    'href',
    '#inkrill-status-green',
  )
})

it('inserts emoji at the caret with a single undo, then restores the whole grapheme', () => {
  const { view, select, insert, read } = start('前后')
  select(2)
  insert({ kind: 'emoji', text: '❤️' })
  expect(read()).toBe('前❤️后')
  expect(view.state.selection.head).toBe(4)
  expect(undo(view.state, view.dispatch)).toBe(true)
  expect(read()).toBe('前后')
  expect(redo(view.state, view.dispatch)).toBe(true)
  expect(read()).toBe('前❤️后')
})

it('preserves the original checked task when dates are inserted, changed and converted to text', () => {
  const { view, select, insert, read, chips } = start('- [x] 周五')
  select(5)
  insert({ kind: 'date', date: '2028-02-29' })
  expect(read()).toBe('- [x] 周五[2028-02-29](#inkrill-date-2028-02-29)')
  expect(chips()[0]).toHaveAttribute('data-token-date', '2028-02-29')
  select(8)
  insert({ kind: 'date', date: '2028-03-01' })
  expect(read()).toBe('- [x] 周五[2028-03-01](#inkrill-date-2028-03-01)')
  select(5, 15)
  dispatchInline(view, removeInlineToken(view.state, 'date')!)
  expect(read()).toBe('- [x] 周五2028-03-01')
  expect(chips()).toHaveLength(0)
  expect(undo(view.state, view.dispatch)).toBe(true)
  expect(chips()[0]).toHaveAttribute('data-token-date', '2028-03-01')
})

it('styles a selected label and keeps each adjacent status independently editable on reopen', () => {
  const { select, insert, read, chips } = start('准备')
  select(3, 1)
  insert({ kind: 'status', text: '准备', color: 'blue' })
  insert({ kind: 'status', text: '评审', color: 'blue' })
  expect(chips()).toHaveLength(2)
  expect(read()).toBe(
    '[准备](#inkrill-status-blue) [评审](#inkrill-status-blue)',
  )
  live.destroy()
  const reopened = start(read())
  expect(reopened.chips()).toHaveLength(2)
  reopened.select(5)
  reopened.insert({ kind: 'status', text: '批准', color: 'green' })
  expect(reopened.read()).toBe(
    '[准备](#inkrill-status-blue) [批准](#inkrill-status-green)',
  )
})

it('refuses a mixed range, existing links, marked code and invalid inputs', () => {
  const { view, select, onChange } = start(
    '末段\n\n[链接](#notes)\n\n```\n代码\n```',
  )
  select(1, 7)
  for (const kind of ['emoji', 'date', 'status'] as const)
    expect(canInsertToken(view.state, kind)).toBe(false)
  select(6)
  expect(canInsertToken(view.state, 'status')).toBe(false)
  select(10)
  expect(canInsertToken(view.state, 'date')).toBe(false)
  select(1)
  expect(
    prepareInlineToken(view.state, { kind: 'date', date: '2027-02-29' }),
  ).toBeUndefined()
  expect(
    prepareInlineToken(view.state, { kind: 'status', text: ' ', color: 'red' }),
  ).toBeUndefined()
  expect(onChange).not.toHaveBeenCalled()
})

it('click opens exactly the existing badge even when its label is partially bold', () => {
  const { view, chips, read } = start('甲[待**复核**](#inkrill-status-blue)乙')
  const open = vi.fn()
  function Observe() {
    useInlineTokenClick(view, { current: live }, open)
    return null
  }
  render(<Observe />)
  fireEvent.click(chips()[1])
  expect(open).toHaveBeenCalledWith(view, 'status')
  expect(tokenTarget(view.state, 'status')).toMatchObject({
    from: 2,
    to: 5,
    text: '待复核',
  })
  dispatchInline(view, removeInlineToken(view.state, 'status')!)
  expect(read()).toBe('甲待**复核**乙')
})

it.each(['remote', 'permission', 'cancel'] as const)(
  'does not publish a pending status on %s',
  async (reason) => {
    const { view, onChange, select } = start('正文')
    select(3)
    const close = vi.fn()
    render(
      <InlineTokenDialog
        kind="status"
        view={view}
        state={view.state}
        session={{ current: live }}
        onClose={close}
      />,
    )
    fireEvent.click(screen.getByTestId('live-token-preset-doing'))
    const label = screen.getByTestId('live-token-label') as HTMLInputElement
    fireEvent.change(label, { target: { value: '保留文字' } })
    if (reason === 'remote') expect(live.applyRemote('远端')).toBe(true)
    if (reason === 'permission') live.setEditable(false)
    fireEvent.click(
      screen.getByTestId(
        reason === 'cancel' ? 'live-token-cancel' : 'live-token-apply',
      ),
    )
    if (reason !== 'cancel') {
      expect(close).not.toHaveBeenCalled()
      expect(screen.getByRole('alert')).toBeTruthy()
      expect(label.value).toBe('保留文字')
      fireEvent.click(screen.getByTestId('live-token-cancel'))
    }
    await waitFor(() => expect(close).toHaveBeenCalled())
    expect(onChange).not.toHaveBeenCalled()
    expect(view.dom.textContent).toBe(reason === 'remote' ? '远端' : '正文')
  },
)

it('reopens a previously selected badge on click but keeps drag selection under native control', () => {
  const { view, chips, select } = start('[待审](#inkrill-status-blue) 文字')
  const open = vi.fn()
  function Observe() {
    useInlineTokenClick(view, { current: live }, open)
    return null
  }
  render(<Observe />)
  view.focus()
  select(1, 3)
  const chip = chips()[0]
  expect(document.getSelection()?.isCollapsed).toBe(false)
  fireEvent.pointerDown(chip, { clientX: 2, clientY: 4 })
  fireEvent.click(chip, { clientX: 24, clientY: 4 })
  expect(open).not.toHaveBeenCalled()
  fireEvent.pointerDown(chip, { clientX: 2, clientY: 4 })
  fireEvent.click(chip, { clientX: 2, clientY: 4 })
  expect(open).toHaveBeenCalledTimes(1)
})

it('typing after an inserted status is plain and undoable separately', () => {
  const { view, select, insert, read } = start('任务')
  select(3)
  insert({ kind: 'status', text: '进行中', color: 'blue' })
  view.dispatch(view.state.tr.insertText('继续'))
  expect(read()).toBe('任务[进行中](#inkrill-status-blue)继续')
  expect(undo(view.state, view.dispatch)).toBe(true)
  expect(read()).toBe('任务[进行中](#inkrill-status-blue)')
  expect(undo(view.state, view.dispatch)).toBe(true)
  expect(read()).toBe('任务')
})
