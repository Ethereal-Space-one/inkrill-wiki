import {
  DOMSerializer,
  Fragment,
  Slice,
  type DOMOutputSpec,
  type Node,
} from 'prosemirror-model'
import { Plugin, type EditorState, type Transaction } from 'prosemirror-state'
import { cellAround, CellSelection, isInTable } from 'prosemirror-tables'
import type { Mappable } from 'prosemirror-transform'
import { Decoration, DecorationSet, type EditorView } from 'prosemirror-view'
import { getClipboardFiles } from '../documentAssets'
import { htmlToMarkdown } from '../htmlToMarkdown'
import { mixedTablePaste } from './mixedTablePaste'
import { readVisualDraft, visualSchema, writeVisualDraft } from './model'
import {
  hasTableSpans,
  readHTMLTableClipboard,
  readTextTableClipboard,
  serializeTableTSV,
  tableFromClipboardSlice,
  tablePasteTransaction,
  type VisualTableClipboard,
  type VisualTablePasteError,
} from './visualTablePaste'

type VisualInputOptions = {
  upload: (file: File) => Promise<string | undefined>
  finished: (fileName: string, inserted: boolean) => void
  label: () => string
  dispatch: (tr: Transaction) => boolean
  onTablePasteError?: (
    error: VisualTablePasteError,
    pasteValues?: () => void,
    pasteText?: () => void,
  ) => void
}

type UploadPosition = { token: object; at?: number; label?: string }

const { nodes, marks } = visualSchema
export const clipboardFormat = 'application/x-leafwiki-markdown'
const emptyDraft = readVisualDraft('')
const html = DOMSerializer.fromSchema(visualSchema)
export const clipboardSerializer = new DOMSerializer(
  {
    ...html.nodes,
    table_cell: (cell) => tableCell('td', cell),
    table_header: (cell) => tableCell('th', cell),
    list_item(node) {
      return node.attrs.checked === null
        ? ['li', 0]
        : [
            'li',
            [
              'input',
              {
                type: 'checkbox',
                checked: node.attrs.checked ? '' : null,
                disabled: '',
              },
            ],
            ['div', 0],
          ]
    },
  },
  {
    ...html.marks,
    link({ attrs: { href, title } }) {
      return [
        'a',
        {
          href: safeVisualUrl(href, ['http:', 'https:', 'mailto:'])
            ? href
            : null,
          title,
        },
        0,
      ]
    },
  },
)

function uploadPlaceholder({
  token,
  at,
  label,
}: UploadPosition & { at: number }) {
  return Decoration.widget(
    at,
    () => {
      const node = document.createElement('span')
      node.className = 'visual-editor__uploading'
      node.textContent = label ?? ''
      node.setAttribute('role', 'status')
      return node
    },
    { token, label, side: -1 },
  )
}

const uploads: Plugin<DecorationSet> = new Plugin<DecorationSet>({
  state: {
    init: () => DecorationSet.empty,
    apply(tr, previous) {
      let current = previous.map(tr.mapping, tr.doc)
      const update: UploadPosition | DecorationSet | undefined =
        tr.getMeta(uploads)
      if (update instanceof DecorationSet) return update
      if (!update) return current

      current = current.remove(
        current.find(
          undefined,
          undefined,
          (spec) => spec.token === update.token,
        ),
      )
      if (update.at === undefined) return current
      return current.add(tr.doc, [
        uploadPlaceholder({ ...update, at: update.at }),
      ])
    },
  },
  props: { decorations: (state) => uploads.getState(state) },
})

// When accepting a slash format, the history is rebuilt from before the
// query. Upload anchors belong to the live state and must follow the edit.
export function keepVisualUploads(
  live: EditorState,
  mapping: Mappable,
  tr: Transaction,
) {
  const pending = uploads.getState(live)?.find() ?? []
  const mapped = pending.map(({ from, spec }) =>
    uploadPlaceholder({
      token: spec.token,
      label: spec.label,
      at: mapping.map(from, -1),
    }),
  )
  return tr.setMeta(uploads, DecorationSet.create(tr.doc, mapped))
}

export function safeVisualUrl(value: string, protocols: string[]) {
  if (!value.trim() || /\p{Cc}/u.test(value)) return false
  try {
    return protocols.includes(new URL(value, window.location.href).protocol)
  } catch {
    return false
  }
}

export function markdownSlice(markdown: string): Slice {
  if (!markdown.trim()) return Slice.empty
  const { doc } = readVisualDraft(markdown)
  const first = doc.firstChild
  if (
    doc.childCount === 1 &&
    first?.type === visualSchema.nodes.paragraph &&
    !first.attrs.align
  ) {
    return new Slice(first.content, 0, 0)
  }
  return new Slice(doc.content, 0, 0)
}

type TableInput = VisualTableClipboard | { error: 'mergedCells'; mixed: Slice }

export function readPastedTable(source: string): TableInput | null {
  const single = readHTMLTableClipboard(source, safeVisualUrl)
  if (single) return single
  const mixed = mixedTablePaste(source, safeVisualUrl)
  if (mixed && 'mixed' in mixed && !isPortable(mixed.mixed.content))
    return { error: 'unsupportedContent' }
  return mixed
}

export function convertedTablePaste(
  state: EditorState,
  incoming: Exclude<TableInput, { table: unknown }>,
) {
  if ('mixed' in incoming)
    return isInTable(state) || cellAround(state.selection.$to)
      ? null
      : state.tr.replaceSelection(incoming.mixed)
  return incoming.values && tablePasteTransaction(state, incoming.values)
}

export function visualInput(options: VisualInputOptions) {
  let richSlice = Slice.empty
  let richTable: TableInput | null = null
  let clipboard: DataTransfer | null = null
  let preferPlainPaste = false
  let fallingBackToText = false

  function pasteTable(view: EditorView, incoming: TableInput, text = '') {
    const state = view.state
    const dispatchPaste = (tr: Transaction) =>
      options.dispatch(
        tr.scrollIntoView().setMeta('paste', true).setMeta('uiEvent', 'paste'),
      )

    if ('table' in incoming) {
      const tr = tablePasteTransaction(state, incoming.table)
      if (!tr) options.onTablePasteError?.('outOfBounds')
      else if (!dispatchPaste(tr))
        options.onTablePasteError?.('unsupportedContent')
      return true
    }

    const { error } = incoming
    const tr = convertedTablePaste(state, incoming)
    const current = () =>
      !view.isDestroyed &&
      view.editable &&
      !view.composing &&
      view.state.doc === state.doc &&
      view.state.selection.eq(state.selection)
    const pasteValues = tr
      ? () => {
          if (current() && !dispatchPaste(tr))
            options.onTablePasteError?.('unsupportedContent')
        }
      : undefined
    if (error === 'mergedCells' && pasteValues && text && !isInTable(state)) {
      options.onTablePasteError?.(error, pasteValues, () => {
        if (!current()) return
        fallingBackToText = true
        try {
          view.pasteText(text)
        } finally {
          fallingBackToText = false
        }
      })
    } else options.onTablePasteError?.(error, pasteValues)
    return true
  }

  async function uploadFiles(view: EditorView, files: File[], at: number) {
    const token = {}
    const label = options.label()
    view.dispatch(view.state.tr.setMeta(uploads, { token, at, label }))
    try {
      for (const file of files) {
        const markdown = await options.upload(file)
        if (!markdown) continue
        const anchor = view.isDestroyed
          ? undefined
          : uploads
              .getState(view.state)
              ?.find(undefined, undefined, (spec) => spec.token === token)[0]
              ?.from
        let inserted = false
        if (anchor !== undefined && !view.composing) {
          const tr = view.state.tr.replaceRange(
            anchor,
            anchor,
            markdownSlice(markdown),
          )
          tr.setMeta(uploads, { token, at: tr.mapping.map(anchor), label })
          inserted = tr.docChanged && options.dispatch(tr)
        }
        options.finished(file.name, inserted)
      }
    } finally {
      if (!view.isDestroyed)
        view.dispatch(view.state.tr.setMeta(uploads, { token }))
    }
  }

  return {
    plugin: uploads,
    clipboardSerializer,
    handleDOMEvents: {
      copy: copySelection,
      cut(view: EditorView, event: ClipboardEvent) {
        if (!view.editable || !copySelection(view, event)) return false
        view.dispatch(
          view.state.tr
            .deleteSelection()
            .scrollIntoView()
            .setMeta('uiEvent', 'cut'),
        )
        return true
      },
      paste(view: EditorView, event: ClipboardEvent) {
        const data = event.clipboardData
        const files = getClipboardFiles(data)
        if (
          files.length &&
          !hasTableSpans(data?.getData?.('text/html') ?? '')
        ) {
          event.preventDefault()
          void uploadFiles(view, files, view.state.selection.from)
          return true
        }
        clipboard = data
        richTable = null
        preferPlainPaste = false
        queueMicrotask(() => {
          if (clipboard === data) clipboard = null
        })
        return false
      },
      drop(view: EditorView, event: DragEvent) {
        const files = getClipboardFiles(event.dataTransfer)
        if (!files.length) return false
        event.preventDefault()
        const at =
          view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos ??
          view.state.selection.from
        void uploadFiles(view, files, at)
        return true
      },
    },
    // Parse table selections without flattening their cell boundaries.
    // Other rich clipboard content uses the existing Markdown converter.
    transformPastedHTML(htmlText: string, view: EditorView) {
      const data = clipboard
      const markdown = data?.getData(clipboardFormat) ?? ''
      clipboard = null
      richSlice = portableClipboardSlice(markdown)
      if (richSlice.size) {
        richTable = tableFromClipboardSlice(richSlice)
        return ''
      }
      if (data && !view.state.selection.$from.parent.type.spec.code) {
        richTable = readPastedTable(htmlText)
        if (richTable) return ''
      }
      try {
        richSlice = markdownSlice(htmlToMarkdown(htmlText))
      } catch {
        richSlice = Slice.empty
      }
      return ''
    },
    transformPasted(parsed: Slice, _view: EditorView, preferPlain: boolean) {
      preferPlainPaste = preferPlain
      const result = !preferPlain && richSlice.size ? richSlice : parsed
      richSlice = Slice.empty
      return result
    },
    handlePaste(view: EditorView, event: ClipboardEvent, slice: Slice) {
      const data = event.clipboardData
      const text = data?.getData('text/plain') ?? ''
      const plain = preferPlainPaste
      const htmlTable = richTable
      preferPlainPaste = false
      richTable = null
      const inTable = isInTable(view.state)
      if (
        data &&
        !fallingBackToText &&
        !view.state.selection.$from.parent.type.spec.code
      ) {
        if (!plain && htmlTable) return pasteTable(view, htmlTable, text)
        const explicitTSV = data.getData('text/tab-separated-values')
        if ((plain && inTable) || (!plain && !data.getData('text/html'))) {
          const textTable = readTextTableClipboard(
            explicitTSV || text,
            !inTable,
            !!explicitTSV,
          )
          if (textTable) return pasteTable(view, textTable)
        }
        if (view.state.selection instanceof CellSelection && slice.size) {
          const node = slice.content.firstChild
          const inline = node?.isInline
            ? slice.content
            : node?.type === nodes.paragraph && slice.content.childCount === 1
              ? node.content
              : null
          if (inline) return pasteTable(view, { table: { rows: [[inline]] } })
        }
      }
      if (slice.size) return false
      if (text && !fallingBackToText) {
        fallingBackToText = true
        try {
          view.pasteText(text, event)
        } finally {
          fallingBackToText = false
        }
      }
      return true
    },
  }
}

function tableCell(tag: 'td' | 'th', cell: Node): DOMOutputSpec {
  const align = cell.attrs.align
  return [
    tag,
    { align: ['left', 'right', 'center'].includes(align) ? align : null },
    0,
  ]
}

export function copySelection(
  view: EditorView,
  event: ClipboardEvent,
): boolean {
  const data = event.clipboardData
  const selection = view.state.selection
  if (!data || selection.empty) return false

  const slice = selection.content()
  const { dom, text } = view.serializeForClipboard(slice)
  data.clearData()
  data.setData('text/html', dom.innerHTML)
  const tsv =
    selection instanceof CellSelection ? serializeTableTSV(slice.content) : null
  data.setData('text/plain', tsv ?? text)
  if (tsv !== null) data.setData('text/tab-separated-values', tsv)
  event.preventDefault()

  try {
    const { $from, $to } = selection
    const content =
      $from.sameParent($to) && $from.parent.inlineContent
        ? view.state.doc.slice($from.pos, $to.pos).content
        : slice.content
    if (isPortable(content)) {
      const fragment = Fragment.fromArray(content.content.map(portableNode))
      const blocks = clipboardBlocks(fragment)
      const markdown = writeVisualDraft(
        emptyDraft,
        nodes.doc.createChecked(null, blocks),
      )
      if (markdown) data.setData(clipboardFormat, markdown)
    }
  } catch {
    // Browser clipboard formats and partial selections may not support a Markdown copy.
    // The standard clipboard representations are already available.
  }
  return true
}

function clipboardBlocks(fragment: Fragment): Node | Fragment {
  if (fragment.firstChild?.isInline)
    return nodes.paragraph.createChecked(null, fragment)
  if (fragment.firstChild?.type !== nodes.table_row) return fragment

  // Partial CellSelections serialize as rows without a table wrapper.
  const [first, ...body] = fragment.content
  const header = first.copy(
    Fragment.from(
      first.children.map((cell) =>
        nodes.table_header.createChecked(cell.attrs, cell.content),
      ),
    ),
  )
  return nodes.table.createChecked(null, [header, ...body])
}

function portableClipboardSlice(markdown: string) {
  try {
    const slice = markdownSlice(markdown)
    return isPortable(slice.content) ? slice : Slice.empty
  } catch {
    return Slice.empty
  }
}

export function isPortable(content: Fragment) {
  let portable = true
  content.descendants((node) => {
    const link = marks.link.isInSet(node.marks)
    if (
      node.type === nodes.protected_block ||
      (link &&
        !safeVisualUrl(link.attrs.href, ['http:', 'https:', 'mailto:'])) ||
      (node.type === nodes.image &&
        !safeVisualUrl(node.attrs.src, ['http:', 'https:']))
    )
      portable = false
    return portable
  })
  return portable
}

// A clipboard fragment can be pasted into a document with different reference definitions.
function portableNode(node: Node): Node {
  const links = node.marks.map((mark) =>
    mark.type === marks.link && mark.attrs.reference
      ? marks.link.create({ ...mark.attrs, reference: null })
      : mark,
  )
  if (node.type === nodes.image && node.attrs.reference) {
    return nodes.image.create({ ...node.attrs, reference: null }, null, links)
  }
  return node
    .copy(Fragment.fromArray(node.children.map(portableNode)))
    .mark(links)
}
