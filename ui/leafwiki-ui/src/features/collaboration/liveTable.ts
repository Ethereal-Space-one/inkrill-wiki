import { getMarkdownTableWidths } from '@/lib/markdownTableWidths'
import { fromMarkdown } from 'mdast-util-from-markdown'
import { gfmFromMarkdown } from 'mdast-util-gfm'
import { gfm } from 'micromark-extension-gfm'
import type { Node } from 'prosemirror-model'
import {
  resizeTableSource,
  visualSchema,
  type VisualDraft,
} from '../editor/visual/model'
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

type Grid = { node: Node; source: string }
type Trail = { source: string; undo: Grid[]; redo: Grid[] }
export type TableHistory = WeakMap<Node, Trail>

// A ProseMirror inverse restores cell values and alignment, but it does not
// know the imported grid's spacing, separator lengths or original markers.
// Remember only structural boundaries, not a table per keystroke. Match a
// live table by identity and bytes, never by its index or displayed text.
function remember(steps: Grid[], entry: Grid) {
  let remaining = 1024 * 1024
  const kept: Grid[] = []
  for (const step of [entry, ...steps]) {
    remaining -= step.source.length
    if (remaining < 0 || kept.length >= 100) break
    kept.push(step)
  }
  return kept
}

// Keep the original grid for cell edits. Only structural edits need the
// serializer's new grid, and even then keep retained cells' Markdown intact.
// The new source has to parse back to the exact requested document.
export function editedTable(
  markdown: string,
  before: Node,
  after: Node,
  write: (doc: Node) => string,
  history: TableHistory,
  direction?: 'undo' | 'redo',
) {
  if (before.childCount !== after.childCount) return
  const tables: number[] = []
  let otherChanges = false
  before.children.forEach((node, i) => {
    const next = after.child(i)
    if (node === next) return
    if (node.type === visualSchema.nodes.table && next.type === node.type)
      tables.push(i)
    else otherChanges = true
  })
  if (!tables.length) return

  // Replace-all and undo may touch several tables and prose at once.
  // Write prose first with the original tables as anchors. Then splice
  // every changed grid from this single snapshot, never publishing a
  // partial transaction or reusing offsets after a replacement.
  if (otherChanges) {
    const staged = [...after.children]
    for (const i of tables) staged[i] = before.child(i)
    markdown = write(after.type.create(after.attrs, staged))
  }
  const draft = readLiveDraft(markdown, before)
  const blocks = persistedBlocks(after)
  let result = ''
  let cursor = 0
  const pending = new Map<Node, Trail>()
  for (const i of tables) {
    const a = before.child(i)
    const b = after.child(i)
    const block = draft.blocks[blocks.indexOf(b)]
    if (!block?.node.eq(a) || block.from < cursor)
      throw new Error('Missing table source')
    const source = markdown.slice(block.from, block.to)
    const current = history.get(a)
    const trail = current?.source === source ? current : undefined
    const sameGrid =
      a.childCount === b.childCount &&
      a.firstChild!.childCount === b.firstChild!.childCount &&
      a.firstChild!.children.every((cell, j) =>
        cell.sameMarkup(b.firstChild!.child(j)),
      )
    const target = !sameGrid && direction ? trail?.[direction][0] : undefined
    const restored = target?.node.eq(b) ? target.source : undefined
    const written = restored ?? writeTable(markdown, block, a, b, sameGrid)
    result += markdown.slice(cursor, block.from) + written
    if (sameGrid) {
      pending.set(b, {
        source: written,
        undo: trail?.undo ?? [],
        redo: direction ? (trail?.redo ?? []) : [],
      })
    } else {
      // Keep the parsed snapshot, not the live key and its prior history.
      const grid = { node: block.node, source }
      const steps = restored || !direction ? trail : undefined
      pending.set(
        b,
        direction === 'undo'
          ? {
              source: written,
              undo: steps?.undo.slice(1) ?? [],
              redo: remember(steps?.redo ?? [], grid),
            }
          : {
              source: written,
              undo: remember(steps?.undo ?? [], grid),
              redo: direction === 'redo' ? (steps?.redo.slice(1) ?? []) : [],
            },
      )
    }
    cursor = block.to
  }
  result += markdown.slice(cursor)
  const updated = readLiveDraft(result, after)
  if (!updated.doc.eq(after.type.create(after.attrs, blocks)))
    throw new Error('Table did not round-trip')
  for (const [table, trail] of pending) history.set(table, trail)
  return updated
}

function writeTable(
  markdown: string,
  block: VisualDraft['blocks'][number],
  a: Node,
  b: Node,
  sameGrid: boolean,
) {
  const source = markdown.slice(block.from, block.to)
  const original = tableGrid(source, true)
  const newline = source.match(/\r\n|\n|\r/)?.[0] ?? '\n'
  const written = tableGrid(writeMarkdownBlock(b, newline, false), true)
  if (!original || !written) throw new Error('Unsupported table structure')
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
  return sameGrid
    ? original.fill(values)
    : (resizeTableSource(markdown, block, b, newline) ?? written.fill(values))
}
