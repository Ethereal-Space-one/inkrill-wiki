import { Slice, type Fragment, type Node } from 'prosemirror-model'
import { htmlToMarkdown } from '../htmlToMarkdown'
import { readVisualDraft, visualSchema } from './model'
import {
  maximumCells,
  maximumClipboardLength,
  readHTMLTableClipboard,
  type VisualTablePasteError,
} from './visualTablePaste'

type MixedPaste =
  { error: 'mergedCells'; mixed: Slice } | { error: VisualTablePasteError }

// The generic HTML converter counts physical cells, so a merged heading can
// truncate every row below it. Expand the grid before converting its siblings.
export function mixedTablePaste(
  source: string,
  safeUrl: (value: string, protocols: string[]) => boolean,
): MixedPaste | null {
  if (!/\b(?:rowspan|colspan)\s*=/i.test(source)) return null
  if (source.length > maximumClipboardLength)
    return { error: 'unsupportedSize' }
  const template = document.createElement('template')
  // eslint-disable-next-line no-restricted-syntax -- Use an inert clipboard template only.
  template.innerHTML = source
  const spans = template.content.querySelectorAll<HTMLTableCellElement>(
    'td[rowspan],td[colspan],th[rowspan],th[colspan]',
  )
  if (
    !Array.from(spans).some((cell) => cell.rowSpan !== 1 || cell.colSpan !== 1)
  )
    return null
  const tables = Array.from(template.content.querySelectorAll('table'))
  const expanded = new Map<number, Fragment[][]>()
  let remaining = maximumCells
  const invalid = { error: 'unsupportedContent' } as const
  try {
    for (const [index, table] of tables.entries()) {
      const parsed = readHTMLTableClipboard(table.outerHTML, safeUrl)
      if (!parsed) return invalid
      if ('error' in parsed && parsed.error !== 'mergedCells')
        return { error: parsed.error }
      const grid = 'table' in parsed ? parsed.table : parsed.values
      if (!grid) return invalid
      remaining -= grid.rows.length * grid.rows[0].length
      if (remaining < 0) return { error: 'unsupportedSize' }
      if ('table' in parsed) continue
      expanded.set(index, grid.rows)
      table.replaceChildren()
      const body = table.createTBody()
      for (const values of grid.rows) {
        const row = body.insertRow()
        for (const value of values) {
          const cell = row.insertCell()
          value.forEach((node) => {
            cell.append(node.text ?? cell.ownerDocument.createElement('br'))
          })
        }
      }
    }
    if (!expanded.size) return invalid

    const { doc } = readVisualDraft(htmlToMarkdown(template.innerHTML))
    const converted: Node[] = []
    doc.descendants((node) => {
      if (node.type === visualSchema.nodes.table) converted.push(node)
    })
    if (converted.length !== tables.length) return invalid
    // Never accept a partial table or let Markdown reinterpret a literal value.
    for (const [index, rows] of expanded) {
      const table = converted[index]
      if (table.childCount !== rows.length) return invalid
      for (const [i, row] of rows.entries()) {
        const cells = table.child(i)
        if (
          cells.childCount !== row.length ||
          row.some((value, j) => !value.eq(cells.child(j).child(0).content))
        )
          return invalid
      }
    }
    return { error: 'mergedCells', mixed: new Slice(doc.content, 0, 0) }
  } catch {
    return invalid
  }
}
