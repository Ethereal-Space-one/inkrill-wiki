import '@/lib/i18n'
import { fireEvent, render, screen } from '@testing-library/react'
import { undo, redo } from 'prosemirror-history'
import { TextSelection } from 'prosemirror-state'
import { readVisualDraft } from '../editor/visual/model'
import { EquationDialog } from './EquationDialog'
import {
  canInsertEquation,
  equationNode,
  equationPreview,
  inlineContext,
  readEquation,
  type Equation,
} from './EquationSource'
import { openLiveEditor } from './liveEditor'
import { applyEquation } from './StructuredBlockCommands'

const block = (tex: string): Equation => ({
  display: true,
  formulas: [tex],
  text: [],
})
const inline = (tex: string, context = ['', '']): Equation => ({
  display: false,
  formulas: [tex],
  text: context,
})
const parser = (source: string) =>
  readEquation(readVisualDraft(source).doc.firstChild!)

it.each([
  ['$$\nx^2\n$$', block('x^2')],
  ['$$\r\nx +\r\ny\r\n$$', block('x +\ny')],
  [
    '文中 $$x$$ 和 $$y$$。',
    { display: false, formulas: ['x', 'y'], text: ['文中 ', ' 和 ', '。'] },
  ],
  ['**价格** $15 与 $$x$$。', inline('x', ['**价格** $15 与 ', '。'])],
  ['$$x$$', inline('x')],
] as const)(
  'reads and rewrites only supported equation syntax %s',
  (source, value) => {
    const parsed = parser(source)
    expect(parsed).toEqual(value)
    expect(
      equationNode(parsed!, source.includes('\r') ? '\r\n' : '\n')?.attrs
        .source,
    ).toBe(source)
  },
)

it.each([
  '### 标题 $$x$$',
  '正文 $15',
  '示例 \x60$$x$$\x60',
  ':::info\n$$\nx\n$$\n:::',
  '- $$x$$',
  '$$\nunclosed',
  '正文 $$x$$ <del>例</del>',
  '~~~math\nx\n~~~',
  '**$$x$$**',
  '$$ label\nx\n$$',
])(
  'keeps unsupported or enclosing blocks in exact-source editing %s',
  (source) => {
    expect(parser(source)).toBeUndefined()
  },
)

it.each([
  '',
  '   ',
  '\\frac{',
  '\\doesnotexist{2}',
  'x$$\nmore',
  '\\href{https://example.org}{text}',
  '\\includegraphics{https://example.org/picture}',
])('rejects incomplete or unsafe math %s', (tex) => {
  expect(equationPreview(tex, true)).toBeFalsy()
  expect(equationNode(block(tex))).toBeUndefined()
})

it('rejects inserted paragraphs or extra hidden equations', () => {
  expect(equationNode(inline('x', ['a\n\n', 'b']))).toBeUndefined()
  expect(equationNode(inline('x', ['a $$b$$ ', 'b']))).toBeUndefined()
  expect(equationNode(inline('a\nb'))).toBeUndefined()
  expect(equationNode(inline('x', ['a ', '\n\n---']))).toBeUndefined()
})

const editors: ReturnType<typeof openLiveEditor>[] = []
function open(source: string) {
  const host = document.createElement('div')
  document.body.append(host)
  const onChange = vi.fn()
  const onInvalid = vi.fn()
  const editor = openLiveEditor(host, source, {
    inline: true,
    editable: true,
    label: 'edit',
    onChange,
    onSelection: vi.fn(),
    onInvalid,
  })
  editors.push(editor)
  const view = editor.commandView()!
  function caret(at: number) {
    view.dispatch(
      view.state.tr.setSelection(TextSelection.create(view.state.doc, at)),
    )
  }
  const saved = () => onChange.mock.lastCall?.[0] ?? source
  return { view, editor, onChange, onInvalid, caret, saved }
}

beforeEach(() => {
  Object.defineProperties(Range.prototype, {
    getBoundingClientRect: { configurable: true, value: () => new DOMRect() },
    getClientRects: { configurable: true, value: () => [] },
  })
})
afterEach(() => {
  while (editors.length) editors.pop()?.destroy()
  Reflect.deleteProperty(Range.prototype, 'getBoundingClientRect')
  Reflect.deleteProperty(Range.prototype, 'getClientRects')
})

it('preserves formatting on both sides and edits only the requested expression', () => {
  const { view, caret, saved, onInvalid } = open('**重点** 内联文字\n\n下一段')
  caret(6)
  const context = inlineContext(view.state)
  expect(context).toEqual(['**重点** 内联', '文字'])
  expect(applyEquation(view, view.state, inline('x', context))).toBe(true)
  const once = '**重点** 内联$$x$$文字\n\n下一段'
  expect(saved()).toEqual(once)
  const one = view.state.doc.firstChild!
  const two = {
    display: false,
    formulas: ['x', 'y'],
    text: ['**重点** 内联', ' 加 ', '文字'],
  }
  expect(applyEquation(view, view.state, two, one)).toBe(true)
  expect(saved()).toBe('**重点** 内联$$x$$ 加 $$y$$文字\n\n下一段')
  expect(undo(view.state, view.dispatch)).toBe(true)
  expect(saved()).toBe(once)
  expect(undo(view.state, view.dispatch)).toBe(true)
  expect(saved()).toBe('**重点** 内联文字\n\n下一段')
  expect(redo(view.state, view.dispatch)).toBe(true)
  expect(saved()).toBe(once)
  expect(onInvalid).not.toHaveBeenCalled()
})

it('can restore editable prose after removing the last expression, then undo', () => {
  const source = '前文 $$x$$后文'
  const { view, saved } = open(source)
  expect(
    applyEquation(view, view.state, null, view.state.doc.firstChild!),
  ).toBe(false)
  expect(
    applyEquation(
      view,
      view.state,
      { display: false, formulas: [], text: ['前文 后文'] },
      view.state.doc.firstChild!,
    ),
  ).toBe(true)
  expect(saved()).toBe('前文 后文')
  expect(view.state.doc.firstChild?.type.name).toBe('paragraph')
  expect(undo(view.state, view.dispatch)).toBe(true)
  expect(saved()).toBe(source)
})

it('retains referenced links and images through equation edits, removal, undo and reopen', () => {
  const source =
    '[ref]: /guide "说明"\r\n\r\n前文 [说明][ref] $$x$$![图片][pic] 后文\r\n\r\n[pic]: /assets/doc/image.png'
  const { view, saved, onInvalid } = open(source)
  const original = view.state.doc.child(1)
  const value = readEquation(original)!
  const edited = { ...value, formulas: ['y'] }
  expect(applyEquation(view, view.state, edited, original)).toBe(true)
  const updated = source.replace('$$x$$', () => '$$y$$')
  expect(saved()).toBe(updated)
  const removed = { display: false, formulas: [], text: [value.text.join('')] }
  expect(
    applyEquation(view, view.state, removed, view.state.doc.child(1)),
  ).toBe(true)
  const expected = source.replace('$$x$$', '')
  expect(saved()).toBe(expected)
  expect(undo(view.state, view.dispatch)).toBe(true)
  expect(saved()).toBe(updated)
  expect(redo(view.state, view.dispatch)).toBe(true)
  expect(saved()).toBe(expected)
  expect(onInvalid).not.toHaveBeenCalled()
  const reopened = open(saved())
  const paragraph = reopened.view.state.doc.child(1)
  expect(paragraph.child(1).marks[0]?.attrs).toMatchObject({
    href: '/guide',
    title: '说明',
    reference: { identifier: 'ref' },
  })
  expect(paragraph.child(3).attrs).toMatchObject({
    src: '/assets/doc/image.png',
    reference: { identifier: 'pic' },
  })
})

it('inserts and removes inline math beside a link defined in a quote', () => {
  const source = '前文 [说明][id]\n\n> [id]: /guide'
  const { view, saved, caret } = open(source)
  caret(3)
  const context = inlineContext(view.state)
  expect(context).toEqual(['前文', ' [说明][id]'])
  expect(applyEquation(view, view.state, inline('x', context))).toBe(true)
  expect(saved()).toBe('前文$$x$$ [说明][id]\n\n> [id]: /guide')
  const original = view.state.doc.firstChild!
  const text = readEquation(original)!.text.join('')
  expect(
    applyEquation(
      view,
      view.state,
      { display: false, formulas: [], text: [text] },
      original,
    ),
  ).toBe(true)
  expect(saved()).toBe(source)
})

it('rejects removal if the resulting footnote would become literal prose', () => {
  const source = '前文 $$x$$注释[^note]\n\n[^note]: 内容'
  const { view, saved, onChange } = open(source)
  const original = view.state.doc.firstChild!
  const text = readEquation(original)!.text.join('')
  const value = { display: false, formulas: [], text: [text] }
  expect(equationNode(value, '\n', view.state.doc)).toBeUndefined()
  expect(applyEquation(view, view.state, value, original)).toBe(false)
  expect(view.state.doc.firstChild).toBe(original)
  expect(onChange).not.toHaveBeenCalled()
  expect(saved()).toBe(source)
})

it('updates only the second display in a repeated CRLF pair', () => {
  const source = '$$\r\nx\r\n$$\r\n\r\n中间\r\n\r\n$$\r\nx\r\n$$'
  const { view, saved } = open(source)
  expect(
    applyEquation(view, view.state, block('x+y'), view.state.doc.child(2)),
  ).toBe(true)
  expect(saved()).toBe(
    source.replace('中间\r\n\r\n$$\r\nx', () => '中间\r\n\r\n$$\r\nx+y'),
  )
  expect(undo(view.state, view.dispatch)).toBe(true)
  expect(saved()).toBe(source)
})

it('blocks stale, hidden, unrelated, and destroyed targets', () => {
  const { view, caret, onChange, editor } = open('正文\n\n:::info\n示例\n:::')
  const state = view.state
  caret(2)
  expect(applyEquation(view, state, block('x'))).toBe(false)
  expect(
    applyEquation(view, view.state, block('x'), view.state.doc.child(1)),
  ).toBe(false)
  view.dom.hidden = true
  expect(applyEquation(view, view.state, block('x'))).toBe(false)
  view.dom.hidden = false
  editor.destroy()
  editors.pop()
  expect(applyEquation(view, view.state, block('x'))).toBe(false)
  expect(onChange).not.toHaveBeenCalled()
})

it('inserts display math into an empty paragraph, keeps a typing target and undoes in one step', () => {
  const { view, saved } = open('')
  expect(canInsertEquation(view.state)).toBe(true)
  expect(inlineContext(view.state)).toEqual(['', ''])
  expect(applyEquation(view, view.state, block('x'))).toBe(true)
  expect(saved()).toBe('$$\nx\n$$')
  expect(view.state.selection.$from.parent.type.name).toBe('paragraph')
  expect(undo(view.state, view.dispatch)).toBe(true)
  expect(saved()).toBe('')
})

it('shows invalid TeX, allows correction and keeps text after adding a second expression', () => {
  const { view, saved, caret } = open('应用')
  caret(3)
  const onClose = vi.fn()
  render(
    <EquationDialog
      state={view.state}
      view={view}
      onClose={onClose}
      session={{
        current: { commandView: () => view, pastePlainOnce: vi.fn() },
      }}
    />,
  )
  const change = (testId: string, value: string) =>
    fireEvent.change(screen.getByTestId(testId), { target: { value } })
  change('equation-source', '\\frac{')
  expect(screen.getByRole('alert')).toBeVisible()
  expect(screen.getByTestId('equation-apply')).toBeDisabled()
  change('equation-source', '\\frac{1}{2}')
  expect(
    screen.getByTestId('equation-preview').querySelector('.katex'),
  ).toBeTruthy()
  fireEvent.click(screen.getByTestId('equation-add'))
  change('equation-before', ' 和 ')
  change('equation-source', 'x^2')
  change('equation-after', '。')
  fireEvent.click(screen.getByTestId('equation-apply'))
  expect(onClose).toHaveBeenCalledOnce()
  expect(saved()).toBe('应用$$\\frac{1}{2}$$ 和 $$x^2$$。')
})
