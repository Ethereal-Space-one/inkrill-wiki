import { getMarkdownTableWidths } from '@/lib/markdownTableWidths'
import { fromMarkdown } from 'mdast-util-from-markdown'
import { gfmFromMarkdown } from 'mdast-util-gfm'
import { gfm } from 'micromark-extension-gfm'
import type { Node } from 'prosemirror-model'
import { resizeTableSource, visualSchema } from '../editor/visual/model'
import { writeMarkdownBlock } from '../editor/visual/model/writeMarkdown'
import { readLiveDraft } from './protectedMarkdown'

type Cell = {
  row: number
  column: number
  from: number
  to: number
  value: string
}

// A GFM cell can contain escaped pipes and inline code. Only the parser
// knows its real boundaries. Preserve padding, alignment and width metadata.
export function tableGrid(text: string, includeHeader = false) {
  const root = fromMarkdown(text, {
    extensions: [gfm()],
    mdastExtensions: [gfmFromMarkdown()],
  })
  const table = root.children[0]
  if (table?.type !== 'table' || (!includeHeader && table.children.length < 2))
    return null
  const columns = table.children[0].children.length
  const cells: Cell[] = []
  for (const [row, r] of table.children.entries()) {
    if (r.children.length !== columns) return null
    if (row === 0 && !includeHeader) continue
    for (const [column, c] of r.children.entries()) {
      let from = c.children[0]?.position?.start.offset
      let to = c.children.at(-1)?.position?.end.offset
      if (!c.children.length) {
        // The cell range includes its leading pipe and, for the last
        // column, possibly the closing one. Keep all original padding.
        const start = c.position?.start.offset
        const end = c.position?.end.offset
        if (start === undefined || end === undefined) return null
        const left = start + Number(text[start] === '|')
        const right = end - Number(end > left && text[end - 1] === '|')
        if (!/^[ \t]*$/.test(text.slice(left, right))) return null
        from = to = Math.floor((left + right) / 2)
      }
      if (from === undefined || to === undefined) return null
      cells.push({
        from,
        to,
        value: text.slice(from, to),
        row: row + 1,
        column: column + 1,
      })
    }
  }
  function fill(values: string[]) {
    let result = ''
    let end = 0
    cells.forEach(({ from, to }, i) => {
      result += text.slice(end, from) + values[i]
      end = to
    })
    return result + text.slice(end)
  }
  // Widths are independent of cell content only for a recognized marker
  // immediately following this table. Keep every other byte in the grid.
  const widths = getMarkdownTableWidths(table, root.children[1])
    ? text.slice(table.position!.end.offset)
    : ''
  const grid = fill(cells.map(() => '\0'))
  const structure = widths ? grid.slice(0, -widths.length) : grid
  return { cells, fill, structure, widths, columns }
}

// Inserting a table at the end of a document leaves an editable blank
// paragraph after it. These temporary paragraphs have no source range.
function persistedBlocks(doc: Node) {
  return doc.children.filter(
    (node) => node.type !== visualSchema.nodes.paragraph || node.content.size,
  )
}

// Keep the original grid for cell edits. Only structural edits need the
// serializer's new grid, and even then keep retained cells' Markdown intact.
// The new source has to parse back to the exact requested document.
export function editedTable(markdown: string, before: Node, after: Node) {
  if (before.childCount !== after.childCount) return
  const index = before.children.findIndex(
    (child, i) => child !== after.child(i),
  )
  if (
    index < 0 ||
    before.child(index).type !== visualSchema.nodes.table ||
    after.child(index).type !== visualSchema.nodes.table
  )
    return
  const a = before.child(index),
    b = after.child(index)
  const draft = readLiveDraft(markdown, before)
  const block = draft.blocks[persistedBlocks(before).indexOf(a)]
  if (!block?.node.eq(a)) throw new Error('Missing table source')
  const source = markdown.slice(block.from, block.to)
  const original = tableGrid(source, true)
  const newline = source.match(/\r\n|\n|\r/)?.[0] ?? '\n'
  const written = tableGrid(writeMarkdownBlock(b, newline, false), true)
  if (!original || !written) throw new Error('Unsupported table structure')
  const sameGrid =
    original.columns === written.columns &&
    original.cells.length === written.cells.length &&
    a.firstChild!.children.every((cell, i) =>
      cell.sameMarkup(b.firstChild!.child(i)),
    )
  const retained = new Map(
    original.cells.map(({ row, column, value }) => [
      a.child(row - 1).child(column - 1).content,
      value,
    ]),
  )
  const values = written.cells.map(({ row, column, value }, i) => {
    const cell = b.child(row - 1).child(column - 1)
    if (sameGrid && cell.eq(a.child(row - 1).child(column - 1)))
      return original.cells[i].value
    return retained.get(cell.content) ?? value
  })
  const table = sameGrid
    ? original.fill(values)
    : (resizeTableSource(markdown, block, b, newline) ?? written.fill(values))
  const result =
    markdown.slice(0, block.from) + table + markdown.slice(block.to)
  const updated = readLiveDraft(result, after)
  if (!updated.doc.eq(after.type.create(after.attrs, persistedBlocks(after))))
    throw new Error('Table did not round-trip')
  return updated
}
