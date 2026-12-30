import '@/lib/i18n'
import { TooltipProvider } from '@/components/ui/tooltip'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { extractDocumentOutline } from '../preview/extractTocEntries'
import MarkdownPreview from '../preview/MarkdownPreview'
import { readVisualDraft } from '../editor/visual/model'
import {
  readStructured,
  sameUnmanagedSources,
  structuredNode,
} from './StructuredBlockSource'
import { writeLayoutBlock, type LayoutValue } from './LayoutBlockSource'

const values: LayoutValue[] = [
  { kind: 'columns', columns: 2, cards: ['正文', '**粗体**'] },
  {
    kind: 'carousel',
    images: [
      { label: '图一', src: '/assets/a/one.png' },
      { label: '图二', src: '/assets/a/two.png' },
    ],
  },
  { kind: 'subpages' },
  { kind: 'video', video: { src: '/assets/p/movie.webm', label: '周末' } },
]
const blocks = values.map((value) => writeLayoutBlock(value)!)
const math = '$$\nx + y\n$$'
it.each(values)(
  'preserves $kind on reparse and draft recovery without claiming other protected sources',
  (value) => {
    const block = writeLayoutBlock(value)!
    for (const newline of ['\n', '\r\n']) {
      const node = structuredNode(value, newline)!
      expect(node?.attrs.source).toBe(block.replaceAll('\n', newline))
      expect(readStructured(node)).toEqual(value)
    }
    const doc = readVisualDraft([math, block, block, math].join('\n\n')).doc
    expect(doc.childCount).toBe(4)
    expect(readStructured(doc.child(1))).toEqual(value)
    expect(readStructured(doc.child(2))).toEqual(value)
    expect(sameUnmanagedSources(math, block + '\n\n' + math)).toBe(true)
    expect(sameUnmanagedSources(math, block)).toBe(false)
    expect(
      sameUnmanagedSources(math, block + '\n\n' + math + '\n\n' + math),
    ).toBe(false)
  },
)
it('renders each block at its own position, including duplicates, without interpreting examples', () => {
  const content = [
    '# 示例',
    '~~~md',
    ...blocks,
    '~~~',
    '',
    '> [!INKRILL-BLOCK]\n>\n> 普通引文',
    '',
    ':::info\n提示\n:::',
    '',
    ...blocks.flatMap((block) => [block, '']),
    blocks[0],
    '',
    '尾声',
  ].join('\n')
  const { container } = render(
    <MemoryRouter>
      <TooltipProvider>
        <MarkdownPreview path="demo" content={content} />
      </TooltipProvider>
    </MemoryRouter>,
  )
  expect(
    [...container.querySelectorAll('[data-layout-block]')].map((n) =>
      n.getAttribute('data-layout-block'),
    ),
  ).toEqual(['columns', 'carousel', 'subpages', 'video', 'columns'])
  expect(screen.getAllByTestId('columns-card')).toHaveLength(4)
  expect(screen.getByText('普通引文')).toBeVisible()
  expect(screen.getByText('尾声')).toBeVisible()
  expect(container.querySelector('pre')?.textContent).toContain(
    ':::inkrill-columns',
  )
})
it('keeps a malformed directive and all unsupported body bytes outside the simplified editor', () => {
  for (const block of blocks) {
    const original = block.replace(/\n:::$/, '\n:::warning\n请保留\n:::\n:::')
    const { doc } = readVisualDraft(original)
    expect(readStructured(doc.firstChild!)).toBeUndefined()
    expect(sameUnmanagedSources(original, block)).toBe(false)
  }
})
it('keeps card headings out of page navigation and preserves literal directive examples', () => {
  const card = writeLayoutBlock({
    kind: 'columns',
    columns: 2,
    cards: ['## 出发', '## 说明'],
  })
  const doc = [
    '# 计划',
    '## 出发',
    card,
    '## 出发',
    '~~~md',
    card,
    '~~~',
    '## 说明',
  ].join('\n\n')
  expect(extractDocumentOutline(doc).entries.map((e) => e.id)).toEqual([
    '计划',
    '出发',
    '出发-1',
    '说明',
  ])
})
