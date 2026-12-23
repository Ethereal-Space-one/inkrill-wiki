import {
  DOMParser as ProseMirrorDOMParser,
  Fragment,
  type Node,
  type Slice,
} from 'prosemirror-model'
import type { EditorState } from 'prosemirror-state'
import {
  CellSelection,
  cellAround,
  isInTable,
  selectedRect,
} from 'prosemirror-tables'
import { normalizeClipboardTextColor } from '../htmlToMarkdown'
import { visualSchema } from './model'
import { clipboardHighlightCode } from './model/highlightMarkers'

export type VisualTablePasteError =
  | 'mergedCells'
  | 'multilineCell'
  | 'unsupportedContent'
  | 'unsupportedSize'
  | 'outOfBounds'

type Alignment = 'left' | 'center' | 'right' | null
type ClipboardTable = {
  rows: Fragment[][]
  align?: Alignment[]
  widths?: number[]
}

export type VisualTableClipboard =
  | { table: ClipboardTable }
  | { error: VisualTablePasteError; values?: ClipboardTable }

const { nodes } = visualSchema
export const maximumCells = 10_000
export const maximumClipboardLength = 2_000_000
const cellBlocks = 'p,div,br'
const allowedCellElements =
  'a,b,bdi,bdo,br,code,del,div,em,font,i,img,mark,nobr,p,s,span,strike,strong,u,wbr'
const cellParser = new ProseMirrorDOMParser(visualSchema, [
  {
    tag: 'img[src]',
    node: 'image',
    getAttrs: (image) => ({
      src: image.getAttribute('src'),
      alt: image.getAttribute('alt') ?? '',
      title: image.getAttribute('title'),
    }),
  },
  { tag: 'strike', mark: 'strike' },
  {
    tag: 'mark',
    mark: 'highlight',
    getAttrs: (element) => ({
      code: clipboardHighlightCode(element.classList),
    }),
  },
  {
    style: 'font-weight',
    mark: 'strong',
    getAttrs: (value) => /^(?:bold(?:er)?|[6-9]00)$/i.test(value) && null,
  },
  {
    style: 'font-weight',
    clearMark: (mark) => mark.type === visualSchema.marks.strong,
    getAttrs: (value) => /^(?:normal|[1-5]00)$/i.test(value) && null,
  },
  { style: 'font-style=italic', mark: 'em' },
  {
    style: 'font-style=normal',
    clearMark: (mark) => mark.type === visualSchema.marks.em,
  },
  { style: 'text-decoration-line=line-through', mark: 'strike' },
  {
    style: 'text-decoration',
    mark: 'strike',
    getAttrs: (value) => /\bline-through\b/.test(value) && null,
  },
  {
    style: 'color',
    mark: 'text_color',
    getAttrs: (value) => {
      const color = normalizeClipboardTextColor(value)
      return color ? { color } : false
    },
  },
  ...ProseMirrorDOMParser.fromSchema(visualSchema).rules,
])

function literalCell(value: string): Fragment {
  if (!value) return Fragment.empty
  if (!value.includes('\n')) return Fragment.from(visualSchema.text(value))
  // Excel quotes a newline that belongs to a single field. A Markdown row
  // must stay on one source line, so use the same node as Shift+Enter.
  const content: Node[] = []
  for (const [i, line] of value.split('\n').entries()) {
    if (i) content.push(nodes.hard_break.create())
    if (line) content.push(visualSchema.text(line))
  }
  return Fragment.fromArray(content)
}

function valuesTable(rows: string[][]): ClipboardTable {
  return { rows: rows.map((row) => row.map(literalCell)) }
}

function alignment(cell: HTMLTableCellElement): Alignment {
  const value = (
    cell.getAttribute('align') || cell.style.textAlign
  ).toLowerCase()
  return value === 'left' || value === 'center' || value === 'right'
    ? value
    : null
}

function canParseCell(
  cell: HTMLTableCellElement,
  safeUrl: (value: string, protocols: string[]) => boolean,
) {
  return Array.from(cell.querySelectorAll('*')).every((element) => {
    if (!element.matches(allowedCellElements)) return false
    const href = element.getAttribute('href')
    if (element.localName === 'a' && href !== null)
      return safeUrl(href, ['http:', 'https:', 'mailto:'])
    if (element.localName === 'img')
      return safeUrl(element.getAttribute('src') ?? '', ['http:', 'https:'])
    return true
  })
}

function contentRoot(cell: HTMLTableCellElement): HTMLElement {
  let root: HTMLElement = cell
  for (;;) {
    const child = root.firstElementChild
    if (
      root.childElementCount !== 1 ||
      !(child instanceof HTMLElement) ||
      !child.matches('p,div') ||
      Array.from(root.childNodes).some(
        (node) =>
          node.nodeType === globalThis.Node.TEXT_NODE &&
          node.textContent?.trim(),
      )
    )
      return root
    root = child
  }
}

// ProseMirror parses the children of the supplied root. Spreadsheet cells
// and their paragraph wrappers may carry the inline styles themselves.
function inlineCellRoot(cell: HTMLTableCellElement, root: HTMLElement) {
  let span: HTMLSpanElement | undefined
  for (
    let block: HTMLElement | null = root;
    block;
    block = block.parentElement
  ) {
    for (const key of [
      'font-weight',
      'font-style',
      'text-decoration',
      'text-decoration-line',
      'color',
    ]) {
      const value = block.style.getPropertyValue(key)
      if (!value) continue
      span ??= cell.ownerDocument.createElement('span')
      if (!span.style.getPropertyValue(key)) span.style.setProperty(key, value)
    }
    if (block === cell) break
  }
  if (span) {
    while (root.firstChild) span.append(root.firstChild)
    root.append(span)
  }
  return root
}

function cellValue(cell: HTMLTableCellElement) {
  const clone = cell.cloneNode(true) as HTMLElement
  for (const block of clone.querySelectorAll(cellBlocks)) block.after(' ')
  for (const image of clone.querySelectorAll('img'))
    image.replaceWith(image.getAttribute('alt') ?? '')
  return clone.textContent?.replace(/[\t\r\n ]+/g, ' ').trim() ?? ''
}

function mergedValue(cell: HTMLTableCellElement) {
  // Let the same parser as ordinary cells distinguish <br> and paragraph
  // boundaries from indentation in the HTML. Keep only text and line breaks.
  const doc = cellParser.parse(cell, {
    preserveWhitespace: /^(pre|break-spaces)/.test(cell.style.whiteSpace)
      ? 'full'
      : false,
  })
  const value = doc.textBetween(0, doc.content.size, '\n', (node) =>
    node.type === nodes.hard_break ? '\n' : (node.attrs.alt ?? ''),
  )
  return literalCell(
    value
      .split('\n')
      .map((line) => line.trim())
      .join('\n'),
  )
}

function validSpan(cell: HTMLTableCellElement, name: 'rowSpan' | 'colSpan') {
  // The browser normalizes invalid numbers and clamps oversized spans. Using
  // those values could shift the pasted cells into neighbouring columns.
  const source = cell.getAttribute(name)?.trim()
  return (
    source === undefined ||
    (/^\d+$/.test(source) && Number(source) === cell[name] && cell[name] > 0)
  )
}

function mergedValues(rows: HTMLTableRowElement[]): VisualTableClipboard {
  const matrix: Fragment[][] = rows.map(() => [])
  for (const [rowIndex, row] of rows.entries()) {
    let col = 0
    for (const cell of row.cells) {
      while (matrix[rowIndex][col] !== undefined) col++
      const { rowSpan, colSpan } = cell
      // Spans may not cross the boundary between row groups.
      if (rows[rowIndex + rowSpan - 1]?.parentElement !== row.parentElement)
        return { error: 'unsupportedContent' }
      if ((col + colSpan) * rows.length > maximumCells)
        return { error: 'unsupportedSize' }
      for (let r = rowIndex; r < rowIndex + rowSpan; r++) {
        for (let c = col; c < col + colSpan; c++) {
          if (matrix[r][c] !== undefined) return { error: 'unsupportedContent' }
          matrix[r][c] =
            r === rowIndex && c === col ? mergedValue(cell) : Fragment.empty
        }
      }
      col += colSpan
    }
    // A cell covered by a merge is explicitly empty. A missing cell is
    // ambiguous and must not erase part of an existing selection.
    const expanded = matrix[rowIndex]
    if (expanded.length !== matrix[0].length)
      return { error: 'unsupportedContent' }
    for (const value of expanded)
      if (!value) return { error: 'unsupportedContent' }
  }
  return { error: 'mergedCells', values: { rows: matrix } }
}

// Spreadsheet applications can include a preview image and a flattened
// text rendition. Route the HTML through the grid reader before either.
export function hasTableSpans(html: string) {
  return /<table\b/i.test(html) && /\b(?:row|col)span\s*=/i.test(html)
}

export function readHTMLTableClipboard(
  source: string,
  safeUrl: (value: string, protocols: string[]) => boolean,
): VisualTableClipboard | null {
  if (!/<table(?:\s|>)/i.test(source)) return null
  if (source.length > maximumClipboardLength)
    return { error: 'unsupportedSize' }

  // A detached template keeps clipboard markup inert, including remote images.
  const template = document.createElement('template')
  // eslint-disable-next-line no-restricted-syntax -- Parsed into an inert template; only approved cells are read.
  template.innerHTML = source
  const table = template.content.querySelector('table')
  if (!table) return null
  table.remove()
  for (const metadata of template.content.querySelectorAll(
    'meta,link,style,title',
  ))
    metadata.remove()
  if (
    template.content.textContent?.trim() ||
    template.content.querySelector(
      'table,img,hr,input,iframe,object,video,audio',
    )
  )
    return null

  if (table.caption?.textContent?.trim()) return { error: 'unsupportedContent' }
  if (table.rows.length > maximumCells) return { error: 'unsupportedSize' }
  const sourceRows = Array.from(table.rows)
  const rows = sourceRows.map((row) => Array.from(row.cells))
  const width = rows[0]?.length ?? 0
  if (!width) return { error: 'unsupportedContent' }
  const cells = rows.flat()
  if (cells.length > maximumCells) return { error: 'unsupportedSize' }
  if (
    cells.some(
      (cell) =>
        !validSpan(cell, 'rowSpan') ||
        !validSpan(cell, 'colSpan') ||
        !canParseCell(cell, safeUrl),
    )
  )
    return { error: 'unsupportedContent' }
  if (cells.some((cell) => cell.rowSpan !== 1 || cell.colSpan !== 1))
    return mergedValues(sourceRows)
  if (rows.some((row) => row.length !== width))
    return { error: 'unsupportedContent' }

  const content: Fragment[][] = []
  for (const row of rows) {
    const contentRow: Fragment[] = []
    for (const cell of row) {
      const root = contentRoot(cell)
      if (
        !root.textContent?.trim() &&
        !root.querySelector('img') &&
        root.childElementCount <= 1
      ) {
        contentRow.push(Fragment.empty)
        continue
      }
      if (
        root.querySelector('p,div') ||
        /[\r\n\t]/.test(root.textContent ?? '')
      )
        return {
          error: 'multilineCell',
          values: valuesTable(rows.map((r) => r.map(cellValue))),
        }

      const paragraph = cellParser.parse(inlineCellRoot(cell, root), {
        topNode: nodes.paragraph.create(),
        preserveWhitespace: 'full',
      })
      if (unsupportedBoundaryWhitespace(paragraph))
        return { error: 'unsupportedContent' }
      // Close inline styles at the break and reopen them on the next line.
      // A bare <br> is the only supported HTML break syntax in a GFM cell.
      contentRow.push(
        Fragment.fromArray(
          paragraph.children.map((child) =>
            child.type === nodes.hard_break ? child.mark([]) : child,
          ),
        ),
      )
    }
    content.push(contentRow)
  }
  const align = rows[0].map((_, column) => {
    const values = new Set(rows.map((row) => alignment(row[column])))
    values.delete(null)
    return values.size === 1 ? [...values][0] : null
  })
  return { table: { rows: content, align } }
}

function unsupportedBoundaryWhitespace(paragraph: Node) {
  const { firstChild, lastChild } = paragraph
  return (
    (firstChild?.isText &&
      !firstChild.marks.some((mark) => mark.type === visualSchema.marks.code) &&
      /^[ \t]/.test(firstChild.text!)) ||
    (lastChild?.isText &&
      !lastChild.marks.some((mark) => mark.type === visualSchema.marks.code) &&
      /[ \t]$/.test(lastChild.text!))
  )
}

// A partial CellSelection contains rows directly. A full one includes the table.
// ProseMirror's default plain text joins cells with blank lines and drops <br>.
export function serializeTableTSV(content: Fragment): string {
  const first = content.firstChild
  const rows = first?.type === nodes.table ? first.children : content.content
  return rows
    .map((row) =>
      row.children
        .map((cell) => {
          const value = cell.textBetween(0, cell.content.size, '\n', (child) =>
            child.type === nodes.hard_break ? '\n' : (child.attrs.alt ?? ''),
          )
          if (value === '' && row.childCount === 1) return '""'
          return /["\t\r\n]/.test(value)
            ? '"' + value.replaceAll('"', '""') + '"'
            : value
        })
        .join('\t'),
    )
    .join('\n')
}

function parseTSV(source: string): string[][] | null {
  const lines = source.replace(/\r\n?/g, '\n').replace(/\n$/, '')
  const rows: string[][] = [[]]
  let entry = ''
  let quoted = false
  let closed = false
  for (let i = 0; i < lines.length; i++) {
    const character = lines[i]
    if (quoted) {
      if (character !== '"') entry += character
      else if (lines[i + 1] === '"') {
        entry += '"'
        i++
      } else {
        quoted = false
        closed = true
      }
    } else if (character === '\t' || character === '\n') {
      rows.at(-1)!.push(entry)
      if (character === '\n') rows.push([])
      entry = ''
      closed = false
    } else if (closed) {
      return null
    } else if (character === '"' && !entry.length) {
      quoted = true
    } else {
      entry += character
    }
  }
  if (quoted) return null
  rows.at(-1)!.push(entry)
  return rows
}

export function readTextTableClipboard(
  source: string,
  requireMultipleRows: boolean,
  explicitTSV: boolean,
): VisualTableClipboard | null {
  if (!explicitTSV && !source.includes('\t')) return null
  if (source.length > maximumClipboardLength)
    return { error: 'unsupportedSize' }
  const rows = parseTSV(source)
  const invalid =
    explicitTSV || !requireMultipleRows
      ? { error: 'unsupportedContent' as const }
      : null
  if (!rows) return invalid
  const width = rows[0].length
  if (!explicitTSV) {
    if (width < 2) return null
    // Tab-indented Markdown is ordinary text, even when every line has
    // the same indentation.
    if (
      requireMultipleRows &&
      (rows.length < 2 ||
        !rows.some((row) => row.filter((value) => value.trim()).length > 1))
    )
      return null
  }
  if (rows.length * width > maximumCells) return { error: 'unsupportedSize' }
  if (rows.some((row) => row.length !== width)) return invalid
  const cells = rows.flat()
  if (cells.some((value) => value.includes('\t')))
    return {
      error: 'multilineCell',
      values: valuesTable(
        rows.map((row) =>
          row.map((value) => value.replace(/[\n\t]+/g, ' ').trim()),
        ),
      ),
    }
  if (cells.some((value) => /^ | $/.test(value)))
    return { error: 'unsupportedContent' }
  return { table: valuesTable(rows) }
}

export function tableFromClipboardSlice(
  slice: Slice,
): VisualTableClipboard | null {
  const table = slice.content.firstChild
  if (slice.content.childCount !== 1 || table?.type !== nodes.table) return null
  return {
    table: {
      rows: table.children.map((row) =>
        row.children.map((cell) => cell.child(0).content),
      ),
      align: table.child(0).children.map((cell) => cell.attrs.align),
      widths: table
        .child(0)
        .children.map((cell) => cell.attrs.colwidth?.[0] ?? 0),
    },
  }
}

export function tablePasteTransaction(
  state: EditorState,
  source: ClipboardTable,
) {
  const [firstRow] = source.rows
  const width = firstRow.length
  const height = source.rows.length
  const { selection } = state
  if (
    !(selection instanceof CellSelection) &&
    cellAround(selection.$from)?.pos !== cellAround(selection.$to)?.pos
  )
    return null
  if (!isInTable(state)) {
    const table = nodes.table.create(
      null,
      source.rows.map((row, index) =>
        nodes.table_row.create(
          null,
          row.map((content, column) => {
            const width = source.widths?.[column]
            return (index === 0 ? nodes.table_header : nodes.table_cell).create(
              {
                align: source.align?.[column] ?? null,
                colwidth: width ? [width] : null,
              },
              nodes.paragraph.create(null, content),
            )
          }),
        ),
      ),
    )
    const tr = state.tr.replaceSelectionWith(table, false)
    if (tr.doc.lastChild === table)
      tr.insert(tr.doc.content.size, nodes.paragraph.create())
    return tr
  }

  const { top, left, right, bottom, table, map, tableStart } =
    selectedRect(state)
  const selectedWidth = right - left
  const selectedHeight = bottom - top
  if (
    left + width > map.width ||
    top + height > map.height ||
    ((selectedWidth > 1 || selectedHeight > 1) &&
      (selectedWidth !== width || selectedHeight !== height))
  )
    return null

  const tr = state.tr
  // Replace only each inner paragraph in reverse position order. Header and
  // alignment attributes therefore stay with destination cells.
  for (let row = height - 1; row >= 0; row--) {
    for (let col = width - 1; col >= 0; col--) {
      const at = tableStart + map.positionAt(top + row, left + col, table)
      const cell = state.doc.nodeAt(at)
      if (!cell) return null
      tr.replaceWith(at + 2, at + cell.nodeSize - 2, source.rows[row][col])
    }
  }
  const anchor = tableStart + map.positionAt(top, left, table)
  const head =
    tableStart + map.positionAt(top + height - 1, left + width - 1, table)
  return tr.setSelection(
    new CellSelection(
      tr.doc.resolve(tr.mapping.map(anchor)),
      tr.doc.resolve(tr.mapping.map(head)),
    ),
  )
}
