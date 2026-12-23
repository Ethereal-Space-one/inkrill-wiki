import { mixedTablePaste } from './mixedTablePaste'
import { readVisualDraft, visualSchema, writeVisualDraft } from './model'
import { safeVisualUrl } from './visualInput'

const merged =
  '<table><tr><td colspan="3"><strong>收货</strong></td></tr>' +
  '<tr><td rowspan="2">花</td><td>0042</td><td>0</td></tr>' +
  '<tr><td>一行<br>二行</td><td>核对|完成</td></tr></table>'
const plain =
  '<table><tr><td>编码</td><td>数量</td></tr><tr><td>0002</td><td>7</td></tr></table>'

function convert(html: string) {
  const result = mixedTablePaste(html, safeVisualUrl)
  if (!result || !('mixed' in result)) throw Error('Missing table conversion')
  expect(result.error).toBe('mergedCells')
  const doc = visualSchema.nodes.doc.create(null, result.mixed.content)
  const markdown = writeVisualDraft(readVisualDraft(''), doc)
  expect(readVisualDraft(markdown).doc.eq(doc)).toBe(true)
  return { doc, markdown }
}

it('keeps merged positions and line breaks between a heading and a paragraph', () => {
  const { doc, markdown } = convert(
    '<article><h2>清单</h2>' +
      merged +
      '<p>请<strong>复查</strong></p></article>',
  )
  expect(doc.children.map((node) => node.type.name)).toEqual([
    'heading',
    'table',
    'paragraph',
  ])
  expect(doc.child(0).textContent).toBe('清单')
  expect(doc.child(2).textContent).toBe('请复查')
  expect(doc.child(2).lastChild?.marks[0].type.name).toBe('strong')
  const table = doc.child(1)
  expect(
    table.children.map((row) => row.children.map((cell) => cell.textContent)),
  ).toEqual([
    ['收货', '', ''],
    ['花', '0042', '0'],
    ['', '一行二行', '核对|完成'],
  ])
  expect(markdown).toContain('一行<br>二行')
  expect(markdown).toContain('核对\\|完成')
})

it('preserves table order, ordinary tables and the text between them', () => {
  const { doc } = convert(plain + merged + '<p>间隔</p>' + merged)
  expect(doc.children.map((node) => node.type.name)).toEqual([
    'table',
    'table',
    'paragraph',
    'table',
  ])
  expect(doc.child(0).child(1).child(0).textContent).toBe('0002')
  expect(doc.child(1).eq(doc.child(3))).toBe(true)
  expect(doc.child(2).textContent).toBe('间隔')
})

it('applies the cell limit to the whole expanded clipboard', () => {
  const large =
    '<table><tr><td colspan="1000" rowspan="10">批次</td></tr>' +
    '<tr></tr>'.repeat(9) +
    '</table>'
  expect(mixedTablePaste(merged + large, safeVisualUrl)).toEqual({
    error: 'unsupportedSize',
  })
})

it.each(['<p>plain</p>', plain, plain.replace('<td>', '<td colspan="1">')])(
  'leaves ordinary clipboard HTML alone (%s)',
  (html) => {
    expect(mixedTablePaste('<p>正文</p>' + html, safeVisualUrl)).toBeNull()
  },
)

it.each([
  merged.replace('rowspan="2"', 'rowspan="3"'),
  merged.replace('0042', '<a href="javascript:void(0)">0042</a>'),
  merged.replace('0042', plain),
  merged + plain.replace('<td>7</td>', ''),
])('rejects the entire mixed paste when a cell is invalid (%s)', (html) => {
  expect(mixedTablePaste('<p>正文</p>' + html, safeVisualUrl)).toEqual({
    error: 'unsupportedContent',
  })
})
