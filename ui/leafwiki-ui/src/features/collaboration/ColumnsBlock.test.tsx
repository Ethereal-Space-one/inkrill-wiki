import '@/lib/i18n'
import { render, fireEvent, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { TooltipProvider } from '@/components/ui/tooltip'
import { readVisualDraft, writeVisualDraft } from '../editor/visual/model'
import { ColumnsBlockPreview } from '../preview/ColumnsBlockPreview'
import { extractDocumentOutline } from '../preview/extractTocEntries'
import MarkdownPreview from '../preview/MarkdownPreview'
import { ColumnsBlockDialog } from './ColumnsBlockDialog'
import {
  readColumnsBlock,
  writeColumnsBlock,
  type ColumnsBlockValue,
} from './ColumnsBlockSource'

const initial: ColumnsBlockValue = {
  kind: 'columns',
  columns: 2,
  cards: ['**甲**', '乙'],
}
const raw =
  ':::inkrill-columns 2\n\n**甲**\n\n<!-- inkrill:card -->\n\n乙\n\n:::'

describe('column card Markdown', () => {
  it('keeps headings in separate cards out of the outer outline and ID allocator', () => {
    const repeated = writeColumnsBlock({
      ...initial,
      cards: ['## 计划', '内部\n---'],
    })!
    const markdown = ['## 计划', repeated, '## 计划', repeated, '## 计划'].join(
      '\n\n',
    )
    const { container } = render(
      <MemoryRouter>
        <TooltipProvider>
          <MarkdownPreview content={markdown} />
        </TooltipProvider>
      </MemoryRouter>,
    )
    expect(screen.getAllByTestId('columns-card')).toHaveLength(4)
    const ids = ['计划', '计划-1', '计划-2']
    expect(extractDocumentOutline(markdown).entries.map((e) => e.id)).toEqual(
      ids,
    )
    expect(
      Array.from(container.querySelectorAll('h2[id]'), (node) => node.id),
    ).toEqual(ids)
    expect(container.querySelectorAll('.inkrill-columns h2[id]')).toHaveLength(
      0,
    )
  })
  it('ignores a sample inside a fenced code block when a live block follows it', () => {
    const markdown = ['~~~md', raw, '~~~', '', raw].join('\n')
    render(
      <MemoryRouter>
        <TooltipProvider>
          <MarkdownPreview content={markdown} />
        </TooltipProvider>
      </MemoryRouter>,
    )
    expect(screen.getAllByTestId('columns-preview')).toHaveLength(1)
    expect(screen.getAllByTestId('columns-card')).toHaveLength(2)
  })
  it('preserves all cards, indentation and reading order without hiding content in metadata', () => {
    const value: ColumnsBlockValue = {
      kind: 'columns',
      columns: 3,
      cards: [
        '**书目**\n\n《拾光》',
        '- 一\n  - 二\n- 三',
        '[计划](/plan)',
        '~~~js\n1+1\n~~~',
        '  留白  \n\n第二段\n',
      ],
    }
    const source = writeColumnsBlock(value)!
    expect(source).toContain(':::inkrill-columns 3')
    expect(readColumnsBlock(source)).toEqual(value)
    for (const card of value.cards) expect(source).toContain(card)
    expect(writeColumnsBlock(initial)).toBe(raw)
  })
  it.each(['\n', '\r\n'])(
    'preserves columns as a single protected block with line endings %j',
    (newline) => {
      const md = ('开头\n\n' + raw + '\n\n末尾').replaceAll('\n', newline)
      const draft = readVisualDraft(md)
      expect(draft.doc.childCount).toBe(3)
      expect(draft.doc.child(1).attrs).toMatchObject({
        kind: 'special',
        source: raw.replaceAll('\n', newline),
      })
      expect(writeVisualDraft(draft, draft.doc)).toBe(md)
    },
  )
  it.each([
    '',
    '  ',
    '\n:::',
    ':::inkrill-subpages\n<!-- children -->\n:::',
    ':::info\nA\n:::',
    '<!-- inkrill:card -->',
    'a\n\n<!-- inkrill:card -->\n\nb',
    '$$\nx+1\n$$',
    '~~~mermaid\ngraph LR\nA-->B\n~~~',
    '<iframe src="x"></iframe>',
    '[ref]: /legacy',
    '~~~js\nnot closed',
  ])('refuses unsupported contents %j', (card) => {
    expect(
      writeColumnsBlock({ ...initial, cards: [card, '第二张'] }),
    ).toBeUndefined()
  })
  it.each([
    raw.slice(0, -1),
    raw.replace(' 2', ' 3'),
    raw.replace(' 2', ' 4'),
    raw.replace(' 2', ' 2 Title'),
    raw.replace('乙', () => '$$\n2+1\n$$'),
    raw.replace('乙', '   '),
    raw.replace('inkrill:card', 'old-card'),
    'prefix' + raw,
    raw + '\nextra',
  ])('does not claim malformed or legacy source %j', (source) => {
    expect(readColumnsBlock(source)).toBeUndefined()
  })
  it('renders cards as a single list in authored order, including formatted text', () => {
    render(
      <MemoryRouter>
        <TooltipProvider>
          <ColumnsBlockPreview value={initial} />
        </TooltipProvider>
      </MemoryRouter>,
    )
    const cards = screen.getAllByRole('listitem')
    expect(cards).toHaveLength(2)
    expect(cards[0].querySelector('strong')).toHaveTextContent('甲')
    expect(cards[1]).toHaveTextContent('乙')
  })
})
function dialog(value?: ColumnsBlockValue, accepted = true) {
  const onApply = vi.fn(() => accepted),
    onClose = vi.fn()
  render(
    <ColumnsBlockDialog
      initial={value}
      onApply={onApply}
      onClose={onClose}
      onReturnFocus={vi.fn()}
    />,
  )
  function click(id: string, index = 0) {
    fireEvent.click(screen.getAllByTestId('columns-' + id)[index])
  }
  function fill(index: number, body: string) {
    fireEvent.change(screen.getAllByTestId('columns-body')[index], {
      target: { value: body },
    })
  }
  return { onApply, onClose, click, fill }
}
describe('column cards dialog', () => {
  it('keeps every populated card when decreasing column count and after moving cards', () => {
    const { onApply, click, fill } = dialog()
    expect(screen.getByTestId('columns-apply')).toBeDisabled()
    fill(0, '一')
    fill(1, '二')
    click('layout-3')
    fill(2, '三')
    click('layout-2')
    click('previous', 2)
    click('add')
    fill(3, '四')
    click('next', 0)
    click('apply')
    expect(onApply).toHaveBeenCalledWith({
      ...initial,
      cards: ['三', '一', '二', '四'],
    })
  })
  it('keeps a switch back from three empty slots reversible', () => {
    const { click, onApply } = dialog(initial)
    click('layout-3')
    click('layout-2')
    click('apply')
    expect(onApply).toHaveBeenCalledWith(initial)
  })
  it('requires explicit confirmation for a single card and only commits the change on save', () => {
    const { onApply, click } = dialog({
      ...initial,
      columns: 3,
      cards: ['a', 'b', 'c'],
    })
    click('remove', 1)
    click('cancel')
    expect(screen.getAllByTestId('columns-body')).toHaveLength(3)
    click('remove', 1)
    click('confirm-delete')
    expect(onApply).not.toHaveBeenCalled()
    expect(screen.queryByTestId('columns-remove')).toBeNull()
    click('apply')
    expect(onApply).toHaveBeenCalledWith({ ...initial, cards: ['a', 'c'] })
  })
  it('does not delete the entire block while changing a field', () => {
    const { onApply, click, fill } = dialog(initial)
    click('delete')
    fill(1, '变更')
    expect(screen.queryByTestId('columns-confirm-delete')).toBeNull()
    click('delete')
    expect(onApply).not.toHaveBeenCalled()
    click('confirm-delete')
    expect(onApply).toHaveBeenCalledWith(null)
  })
  it('rejects unsafe content before dispatch and keeps the inputs when the target changes', () => {
    const { onClose, onApply, click, fill } = dialog(initial, false)
    fill(0, ':::info\n危险\n:::')
    click('apply')
    expect(screen.getByRole('alert')).toBeVisible()
    expect(onApply).not.toHaveBeenCalled()
    fill(0, '保留我的文字')
    click('apply')
    expect(onApply).toHaveBeenCalledWith({
      ...initial,
      cards: ['保留我的文字', '乙'],
    })
    expect(screen.getByRole('alert')).toBeVisible()
    expect(screen.getAllByTestId('columns-body')[0]).toHaveValue('保留我的文字')
    expect(onClose).not.toHaveBeenCalled()
    click('cancel')
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})
