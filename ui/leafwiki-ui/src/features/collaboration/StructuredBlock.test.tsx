import '@/lib/i18n'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { redo, undo } from 'prosemirror-history'
import { TextSelection } from 'prosemirror-state'
import { useRef, useEffect, useState } from 'react'
import { MemoryRouter } from 'react-router'
import {
  readVisualDraft,
  visualSchema,
  writeVisualDraft,
} from '../editor/visual/model'
import { activeEditorUser } from '../editor/editorSession'
import { BlockDialog, type BlockTarget } from './BlockDialog'
import { InlineBlocks } from './InlineBlocks'
import { useInlineBlocks } from './InlineBlocksViews'
import { openLiveEditor } from './liveEditor'
import { StructuredBlockDialog } from './StructuredBlock'
import {
  applyStructured,
  canInsertStructured,
  insertDividerBelow,
} from './StructuredBlockCommands'
import {
  readStructured,
  structuredNode,
  type StructuredValue,
} from './StructuredBlockSource'

const callout: StructuredValue = {
  kind: 'callout',
  title: '重要',
  body: '开会',
  tone: 'info',
  expanded: false,
}
const toggle: StructuredValue = { ...callout, kind: 'toggle', body: '**清单**' }

function open(initial: string, editable = true) {
  let live!: ReturnType<typeof openLiveEditor>
  const onChange = vi.fn()
  const onInvalid = vi.fn()
  function Harness() {
    const [target, setTarget] = useState<BlockTarget>()
    const host = useRef<HTMLDivElement>(null)
    const { blocks, onBlock } = useInlineBlocks()
    useEffect(() => {
      live = openLiveEditor(host.current!, initial, {
        label: 'editor',
        inline: true,
        editable,
        onChange,
        onInvalid,
        onSelection: vi.fn(),
        onBlock,
      })
      return () => live.destroy()
    }, [onBlock])
    return (
      <>
        <div ref={host} />
        {target && (
          <BlockDialog
            target={target}
            pageId="article"
            userId={activeEditorUser()}
            session={{ current: live }}
            onClose={() => setTarget(undefined)}
          />
        )}
        <InlineBlocks
          onBlock={setTarget}
          blocks={blocks}
          path="article"
          openSource={vi.fn()}
        />
      </>
    )
  }
  render(
    <MemoryRouter>
      <Harness />
    </MemoryRouter>,
  )
  const view = live.commandView()!
  const apply = (value: StructuredValue | null, index?: number) =>
    act(() => {
      expect(
        applyStructured(
          view,
          view.state,
          value,
          index == null ? undefined : view.state.doc.child(index),
        ),
      ).toBe(true)
    })
  const body = () => onChange.mock.lastCall?.[0] ?? initial
  const back = () =>
    act(() => {
      expect(undo(view.state, view.dispatch)).toBe(true)
    })
  const forward = () =>
    act(() => {
      expect(redo(view.state, view.dispatch)).toBe(true)
    })
  return { view, live, onChange, onInvalid, body, apply, back, forward }
}

beforeEach(() => {
  Object.defineProperties(Range.prototype, {
    getClientRects: { configurable: true, value: () => [] },
    getBoundingClientRect: { configurable: true, value: () => new DOMRect() },
  })
})
afterEach(() => {
  Reflect.deleteProperty(Range.prototype, 'getClientRects')
  Reflect.deleteProperty(Range.prototype, 'getBoundingClientRect')
})

it.each(['开场\n\n末尾', '开场', ''])(
  'inserts one divider with one undo and a typing target into %s',
  (initial) => {
    const { view, body, back, forward } = open(initial)
    act(() => {
      expect(insertDividerBelow(view)).toBe(true)
    })
    expect(body()).toMatch(/^((开场\n\n)?([-*]{3})(\n\n末尾)?)$/)
    expect(view.state.selection.$from.parent.type).toBe(
      visualSchema.nodes.paragraph,
    )
    const stored = body()
    back()
    expect(body()).toBe(initial)
    forward()
    expect(body()).toBe(stored)
  },
)

it.each(['- [x] 已完成', '> 引用', '|项|\n|---|\n|内容|', '~~~\nfoo\n~~~'])(
  'never splits protected structures in %s',
  (initial) => {
    const { view, body } = open(initial)
    expect(canInsertStructured(view.state)).toBe(false)
    expect(insertDividerBelow(view)).toBe(false)
    expect(applyStructured(view, view.state, callout)).toBe(false)
    expect(body()).toBe(initial)
  },
)

it.each(['info', 'success', 'warning', 'error'] as const)(
  'inserts a %s callout without touching a formula; undoes, redoes and reopens',
  (tone) => {
    const initial = '引言\n\n$$\nx\n$$\n\n末段'
    const { apply, back, forward, view, body, onInvalid } = open(initial)
    const value = { ...callout, tone }
    apply(value)
    const next = initial.replace(
      '引言',
      '引言\n\n:::' + tone + '\n**重要**\n\n开会\n:::',
    )
    expect(body()).toBe(next)
    expect(document.querySelector('.markdown-shoutout')).toHaveTextContent(
      '重要',
    )
    expect(
      document.querySelector('.markdown-shoutout__title'),
    ).toHaveTextContent(/^重要$/)
    expect(
      document.querySelector('.markdown-shoutout__content'),
    ).toHaveTextContent(/^开会$/)
    expect(readStructured(readVisualDraft(body()).doc.child(1))).toEqual(value)
    back()
    expect(body()).toBe(initial)
    forward()
    expect(body()).toBe(next)
    act(() => view.dispatch(view.state.tr.insertText('继续输入')))
    expect(body()).toBe(next.replace('开会\n:::', '开会\n:::\n\n继续输入'))
    expect(onInvalid).not.toHaveBeenCalled()
  },
)

it('uses the clicked occurrence and preserves CRLF, other blocks, undo and redo', () => {
  const snippet = ':::collapsed 重要\r\n**清单**\r\n:::'
  const initial = ['首段', snippet, '中间', snippet, '$$\r\nx\r\n$$'].join(
    '\r\n\r\n',
  )
  const { body, back, forward, onInvalid } = open(initial)
  const last = screen.getAllByTestId('live-edit-structured')[1]
  fireEvent.click(last)
  fireEvent.change(screen.getByTestId('structured-title'), {
    target: { value: '更改' },
  })
  fireEvent.click(screen.getByTestId('structured-cancel'))
  expect(body()).toBe(initial)
  fireEvent.click(last)
  fireEvent.change(screen.getByTestId('structured-title'), {
    target: { value: '更改' },
  })
  fireEvent.click(screen.getByTestId('structured-expanded'))
  fireEvent.click(screen.getByTestId('structured-apply'))
  const revised = initial.replace(
    '中间\r\n\r\n:::collapsed 重要',
    '中间\r\n\r\n:::collapsible 更改',
  )
  expect(body()).toBe(revised)
  expect(document.querySelectorAll('details[open]')).toHaveLength(1)
  back()
  expect(body()).toBe(initial)
  forward()
  expect(body()).toBe(revised)
  fireEvent.click(screen.getAllByTestId('live-edit-structured')[1])
  fireEvent.click(screen.getByTestId('structured-delete'))
  fireEvent.submit(screen.getByTestId('structured-title').closest('form')!)
  expect(body()).toBe(revised)
  fireEvent.click(screen.getByTestId('structured-confirm-delete'))
  expect(document.querySelectorAll('details')).toHaveLength(1)
  expect(body()).toContain('中间\r\n\r\n$$')
  back()
  expect(body()).toBe(revised)
  expect(onInvalid).not.toHaveBeenCalled()
})

it('does not allow text or generic transactions to replace, remove or duplicate protected content', () => {
  const initial = '上文\n\n:::info\n开会\n:::\n\n$$\nx\n$$'
  const { view, apply, body, onInvalid } = open(initial)
  expect(applyStructured(view, view.state, null, view.state.doc.child(0))).toBe(
    false,
  )
  apply(callout, 1)
  const stored = body()
  const start = view.state.doc.child(0).nodeSize
  act(() => view.dispatch(view.state.tr.delete(start, start + 1)))
  act(() =>
    view.dispatch(
      view.state.tr.replaceWith(start + 1, start + 2, structuredNode(toggle)!),
    ),
  )
  act(() => view.dispatch(view.state.tr.insert(start, structuredNode(toggle)!)))
  expect(body()).toBe(stored)
  expect(onInvalid).toHaveBeenCalledTimes(3)
  const draft = readVisualDraft(stored)
  expect(() =>
    writeVisualDraft(draft, readVisualDraft('没有原文').doc),
  ).toThrow()
})

it('rejects malformed bodies, multiple blocks and unsafe title markup', () => {
  for (const body of ['', 'body\n:::\n\nmore', ':::warning\ninner\n:::']) {
    expect(structuredNode({ ...callout, body })).toBeUndefined()
  }
  expect(structuredNode({ ...toggle, title: '<b>title</b>' })).toBeUndefined()
  expect(structuredNode({ ...toggle, title: '  ' })).toBeUndefined()
  expect(
    readStructured(
      readVisualDraft(':::collapsed old\n:::info\ntext\n:::\n:::').doc
        .firstChild!,
    ),
  ).toBeUndefined()
})

it.each([
  ['callout', ':::info', '$$\nx\n$$'],
  ['toggle', ':::collapsed 议题', '~~~mermaid\nflowchart LR\nA-->B\n~~~'],
] as const)(
  'keeps %s blocks with protected contents source-only and refuses protected insertions and edits',
  (kind, marker, protectedBody) => {
    const initial = [
      '前文',
      marker + '\n' + protectedBody + '\n:::',
      marker + '\n正文\n:::',
    ].join('\n\n')
    const { view, onChange, body } = open(initial)
    const original = view.state.doc.child(1)
    expect(readStructured(original)).toBeUndefined()
    expect(applyStructured(view, view.state, null, original)).toBe(false)
    const input = { ...callout, kind, body: protectedBody }
    expect(applyStructured(view, view.state, input)).toBe(false)
    expect(screen.getAllByTestId('live-block-source')).toHaveLength(2)
    const button = screen.getByTestId('live-edit-structured')
    fireEvent.click(button)
    fireEvent.change(screen.getByTestId('structured-body'), {
      target: { value: protectedBody },
    })
    fireEvent.click(screen.getByTestId('structured-apply'))
    expect(screen.getByRole('alert')).toHaveTextContent('Mermaid')
    expect(screen.getByTestId('structured-body')).toHaveValue(protectedBody)
    expect(body()).toBe(initial)
    expect(onChange).not.toHaveBeenCalled()
  },
)

it('notifies before treating a fully bold opening paragraph as the callout title', () => {
  const { view, live, body } = open('前文')
  const dialog = render(
    <StructuredBlockDialog
      kind="callout"
      state={view.state}
      view={view}
      session={{ current: live }}
      onClose={vi.fn()}
    />,
  )
  const title = screen.getByTestId('structured-title')
  const text = screen.getByTestId('structured-body')
  fireEvent.change(text, { target: { value: '**重点**\n\n内容' } })
  expect(screen.getByRole('status')).toBeVisible()
  fireEvent.change(title, { target: { value: '单独标题' } })
  expect(screen.queryByRole('status')).toBeNull()
  fireEvent.change(title, { target: { value: '' } })
  fireEvent.click(screen.getByTestId('structured-apply'))
  dialog.unmount()
  expect(body()).toBe('前文\n\n:::info\n**重点**\n\n内容\n:::')
  fireEvent.click(screen.getByTestId('live-edit-structured'))
  expect(screen.getByTestId('structured-title')).toHaveValue('重点')
  expect(screen.getByTestId('structured-body')).toHaveValue('内容')
})

it('does not let a stale dialog write to another position after remote changes or a role switch', async () => {
  const { view, live, onChange } = open('Before')
  const stale = view.state
  render(
    <StructuredBlockDialog
      view={view}
      state={stale}
      kind="callout"
      session={{ current: live }}
      onClose={vi.fn()}
    />,
  )
  fireEvent.change(screen.getByTestId('structured-body'), {
    target: { value: 'draft' },
  })
  act(() => {
    expect(live.applyRemote('After')).toBe(true)
  })
  fireEvent.click(screen.getByTestId('structured-apply'))
  await waitFor(() => expect(screen.getByRole('alert')).toBeVisible())
  expect(onChange).not.toHaveBeenCalled()
  const current = view.state
  act(() => live.setEditable(false))
  expect(applyStructured(view, current, toggle)).toBe(false)
  act(() => live.setEditable(true))
  expect(applyStructured(view, current, toggle)).toBe(false)
  expect(onChange).not.toHaveBeenCalled()
})

it('applies remote structured changes, prevents stale undo, and allows editing after reconnect', () => {
  const { view, live, apply, body, back } = open('Before\n\nAfter')
  apply(toggle)
  const changed = body().replace('清单', '其他人')
  act(() => {
    expect(live.applyRemote(changed)).toBe(true)
  })
  expect(undo(view.state)).toBe(false)
  apply({ ...toggle, title: '下一轮' }, 1)
  expect(body()).toContain(':::collapsed 下一轮')
  back()
  expect(body()).toBe(changed)
})

it('rejects a text selection crossing paragraph boundaries', () => {
  const { view } = open('文字\n\n下一行')
  act(() =>
    view.dispatch(
      view.state.tr.setSelection(TextSelection.create(view.state.doc, 1, 6)),
    ),
  )
  expect(canInsertStructured(view.state)).toBe(false)
})
