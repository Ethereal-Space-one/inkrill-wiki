import { fromMarkdown } from 'mdast-util-from-markdown'
import { gfmFromMarkdown } from 'mdast-util-gfm'
import { gfm } from 'micromark-extension-gfm'
import type { Node } from 'prosemirror-model'
import { visualSchema } from '../editor/visual/model'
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
  if (table?.type !== 'table' || table.children.length < 2) return null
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
  return { cells, fill, structure: fill(cells.map(() => '\0')), columns }
}

// The standard visual serializer realigns a whole table. For a cell edit,
// take only the changed cell values from that serialization. A full reparse
// must match the editor document before these bytes become a new baseline.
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
  const block = draft.blocks[index]
  if (!block?.node.eq(a)) throw new Error('Missing table source')
  const original = tableGrid(markdown.slice(block.from, block.to), true)
  const written = tableGrid(writeMarkdownBlock(b, '\n', false), true)
  if (
    !original ||
    !written ||
    original.columns !== written.columns ||
    original.cells.length !== written.cells.length
  )
    throw new Error('Unsupported table structure')
  const values = original.cells.map(({ row, column, value }, i) => {
    const cell = a.child(row - 1).child(column - 1)
    return cell.eq(b.child(row - 1).child(column - 1))
      ? value
      : written.cells[i].value
  })
  const result =
    markdown.slice(0, block.from) +
    original.fill(values) +
    markdown.slice(block.to)
  const updated = readLiveDraft(result, after)
  if (!updated.doc.eq(after)) throw new Error('Table did not round-trip')
  return updated
}
