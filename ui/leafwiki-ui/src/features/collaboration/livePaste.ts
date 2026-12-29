import { Fragment, Slice } from 'prosemirror-model'
import type { EditorState } from 'prosemirror-state'
import { CellSelection, isInTable } from 'prosemirror-tables'
import { htmlToMarkdown } from '../editor/htmlToMarkdown'
import { visualSchema } from '../editor/visual/model'
import {
  clipboardFormat,
  convertedTablePaste,
  isPortable,
  markdownSlice,
  readPastedTable,
} from '../editor/visual/visualInput'
import {
  hasTableSpans,
  maximumClipboardLength,
  readTextTableClipboard,
  tableFromClipboardSlice,
  tablePasteTransaction,
} from '../editor/visual/visualTablePaste'
import { isProtected } from './protectedMarkdown'

const { marks, nodes } = visualSchema

// ChatGPT wraps syntax-highlighted code in language labels and copy controls.
// Keep only the actual code in each <pre>. The template is inert and never
// attached to the editor. Only schema nodes from validated Markdown enter it.
export function clipboardTemplate(html: string) {
  const template = document.createElement('template')
  // eslint-disable-next-line no-restricted-syntax -- Parse only into an inert, detached template.
  template.innerHTML = html
  return template
}
function fromHTML(html: string) {
  const template = clipboardTemplate(html)
  const root = template.content
  for (const item of root.querySelectorAll(
    'script,style,iframe,object,embed,button,[role=button],[aria-hidden=true],svg',
  ))
    item.remove()
  for (const pre of root.querySelectorAll('pre')) {
    const pieces = pre.querySelectorAll('code')
    const code =
      pieces.length === 1 ? pieces[0] : document.createElement('code')
    const source = code.parentNode ? code : pre
    for (const br of source.querySelectorAll('br')) br.replaceWith('\n')
    code.textContent = source.textContent
    pre.replaceChildren(code)
  }
  // Preserve task states when copying between live editors.
  for (const item of root.querySelectorAll('li[data-checked]')) {
    if (item.querySelector('input[type=checkbox]')) continue
    const checkbox = document.createElement('input')
    checkbox.type = 'checkbox'
    checkbox.toggleAttribute(
      'checked',
      item.getAttribute('data-checked') === 'true',
    )
    item.prepend(checkbox, ' ')
  }
  return template.innerHTML
}

function hasFormatting(slice: Slice) {
  return slice.content.content.some(
    (node) =>
      (!node.isText && node.type !== nodes.paragraph) ||
      node.attrs.align ||
      node.marks.length ||
      node.children.some((child) => !child.isText || child.marks.length),
  )
}

// The live document cannot acquire a new protected block. Store unsupported
// source as an ordinary editable fence, never as executable HTML or a reference.
function sourceBlock(text: string) {
  return nodes.code_block.create(null, visualSchema.text(text))
}

function literal(state: EditorState, text: string) {
  if (!text) return
  if (state.selection.$from.parent.type.spec.code)
    return state.tr.insertText(text)
  if (
    isInTable(state) &&
    (state.selection instanceof CellSelection || text.includes('\n'))
  ) {
    const inline = Fragment.fromArray(
      text
        .split('\n')
        .flatMap((line, i) => [
          ...(i ? [nodes.hard_break.create()] : []),
          ...(line ? [visualSchema.text(line)] : []),
        ]),
    )
    return insert(state, new Slice(inline, 0, 0))
  }
  if (!text.includes('\n\n')) return state.tr.insertText(text)
  // A blank line ends a Markdown paragraph. Retain that boundary in the
  // model instead of embedding an unrepresentable newline pair in a text node.
  const paragraphs = text
    .split('\n\n')
    .map((line) =>
      nodes.paragraph.create(null, line ? visualSchema.text(line) : null),
    )
  return state.tr.replaceSelection(
    new Slice(Fragment.fromArray(paragraphs), 1, 1),
  )
}

function insert(state: EditorState, slice: Slice) {
  if (!slice.size) return
  const table = tableFromClipboardSlice(slice)
  if (table && 'table' in table)
    return tablePasteTransaction(state, table.table)
  if (isInTable(state) && slice.content.firstChild?.isBlock) return
  if (state.selection instanceof CellSelection)
    return tablePasteTransaction(state, { rows: [[slice.content]] })
  return state.tr.replaceSelection(slice)
}

// CommonMark trims leading and trailing whitespace on a paragraph. When
// pasting within existing text the spaces separate the surrounding words.
function inlineSpacing(slice: Slice, text: string) {
  if (!slice.content.firstChild?.isInline) return slice
  const before = /^[ \t]+/.exec(text)?.[0]
  const after = /[ \t]+$/.exec(text)?.[0]
  if (!before && !after) return slice
  const content = Fragment.fromArray([
    ...(before ? [visualSchema.text(before)] : []),
    ...slice.content.content,
    ...(after ? [visualSchema.text(after)] : []),
  ])
  return new Slice(content, 0, 0)
}

function pastePlain(state: EditorState, text: string) {
  if (
    !isInTable(state) &&
    markdownSlice(text).content.content.some(isProtected)
  )
    return state.tr.replaceSelectionWith(sourceBlock(text), false)
  return literal(state, text)
}

export function livePaste(
  state: EditorState,
  data: DataTransfer,
  plain: boolean,
  inline: boolean,
) {
  const html = data.getData?.('text/html') ?? ''
  const hasSpan = hasTableSpans(html)
  if (
    data.files?.length &&
    !hasSpan &&
    (!inline || !data.types?.some((type) => type.startsWith('text/')))
  )
    return
  const text = (
    data.getData('text/plain') ||
    (data.types?.includes('text/markdown') && data.getData('text/markdown')) ||
    (data.types?.includes(clipboardFormat) && data.getData(clipboardFormat)) ||
    ''
  ).replace(/\r\n?/g, '\n')
  const { $from } = state.selection
  if (
    $from.parent.type.spec.code ||
    marks.code.isInSet(state.storedMarks ?? $from.marks())
  )
    return literal(state, text)

  if (plain) return pastePlain(state, text)

  // Our own lossless clipboard representation takes precedence. A third-party
  // Markdown flavor, however, may already have lost the merged coordinates.
  if (data.types?.includes(clipboardFormat)) {
    const own = markdownSlice(data.getData(clipboardFormat))
    if (own.size && isPortable(own.content)) return insert(state, own)
  }

  // The plain clipboard flavor cannot distinguish a row break from a line
  // break inside a merged cell. Read the HTML grid before interpreting text.
  let cleaned: string | undefined
  let tableData: ReturnType<typeof readPastedTable> = null
  if (hasSpan || (inline && /<table\b/i.test(html))) {
    if (html.length > maximumClipboardLength)
      return { error: 'unsupportedSize' as const }
    cleaned = fromHTML(html)
    tableData = readPastedTable(cleaned)
    if (tableData && 'error' in tableData) {
      if (tableData.error === 'mergedCells') {
        const values = convertedTablePaste(state, tableData)
        if (!values) return { error: 'outOfBounds' as const }
        return {
          values,
          plain:
            text && !(state.selection instanceof CellSelection)
              ? () => pastePlain(state, text)
              : undefined,
        }
      }
      if (hasSpan || tableData.error === 'unsupportedSize')
        return { error: tableData.error }
    }
  }
  if (data.types?.includes('text/markdown')) {
    const custom = markdownSlice(data.getData('text/markdown'))
    if (custom.size && isPortable(custom.content)) return insert(state, custom)
  }
  if (tableData && inline)
    return 'table' in tableData
      ? tablePasteTransaction(state, tableData.table)
      : literal(state, text)
  const slice = markdownSlice(text)
  const formatted = hasFormatting(slice)
  // Rendered answers can contain numbered lines or indented source that
  // look like Markdown in text/plain. Preserve their actual document tree.
  if (
    inline &&
    html &&
    (!formatted || /<(?:h[1-6]|blockquote|table|[uo]l)\b/i.test(html))
  ) {
    try {
      const rich = markdownSlice(htmlToMarkdown(cleaned ?? fromHTML(html)))
      if (
        rich.size &&
        isPortable(rich.content) &&
        (hasFormatting(rich) || rich.content.firstChild?.isBlock || !text)
      )
        return insert(state, rich)
    } catch {
      // A malformed HTML flavor should not prevent pasting its plain text.
    }
  }
  const tsv = data.types?.includes('text/tab-separated-values')
    ? data.getData('text/tab-separated-values')
    : ''
  const table = readTextTableClipboard(tsv || text, !isInTable(state), !!tsv)
  if (table)
    return 'table' in table
      ? tablePasteTransaction(state, table.table)
      : undefined

  if (formatted && !isPortable(slice.content)) {
    if (!inline) return
    if (isInTable(state)) return literal(state, text)
    const blocks = slice.content.content
    if (
      blocks.some(isProtected) &&
      !blocks.some((node) => node.attrs.kind === 'reference')
    ) {
      const safe = Fragment.fromArray(
        blocks.map((node) =>
          isProtected(node) ? sourceBlock(node.attrs.source) : node,
        ),
      )
      if (isPortable(safe)) return insert(state, new Slice(safe, 0, 0))
    }
    return literal(state, text)
  }
  if (formatted || /\\[*_~#`[>]/.test(text))
    return insert(state, inlineSpacing(slice, text))

  return literal(state, text)
}
