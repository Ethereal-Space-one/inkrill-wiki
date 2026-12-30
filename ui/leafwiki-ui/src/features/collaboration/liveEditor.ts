import { baseKeymap, toggleMark } from 'prosemirror-commands'
import {
  closeHistory,
  history,
  isHistoryTransaction,
  redo,
  undo,
  undoDepth,
} from 'prosemirror-history'
import { keymap } from 'prosemirror-keymap'
import { DOMParser, type Node, type ParseOptions } from 'prosemirror-model'
import {
  EditorState,
  TextSelection,
  type Command,
  type Transaction,
} from 'prosemirror-state'
import { columnResizingPluginKey, tableEditing } from 'prosemirror-tables'
import { ReplaceStep } from 'prosemirror-transform'
import { Decoration, DecorationSet, EditorView } from 'prosemirror-view'
import type { ReactNode } from 'react'
import 'prosemirror-view/style/prosemirror.css'
import 'prosemirror-tables/style/tables.css'
import {
  createVisualDraftWriter,
  visualSchema,
  type VisualDraft,
} from '../editor/visual/model'
import {
  clickBelowTitle,
  restoreClickedCaret,
  withBodyLine,
} from '../editor/visual/bodyCaret'
import { retainEditedListOrigin } from '../editor/visual/visualCommands'
import { visualBlockDecorations } from '../editor/visual/visualBlockDecorations'
import { createVisualTableResizing } from '../editor/visual/visualTableResize'
import type { VisualTablePasteError } from '../editor/visual/visualTablePaste'
import {
  compositionBaseline,
  deferCompositionEnd,
  finishInlineInput,
  preserveInlineInput,
} from '../editor/visual/visualInlineInput'
import {
  clipboardSerializer,
  copySelection,
} from '../editor/visual/visualInput'
import { createHeadlineIdAllocator } from '../preview/rehypeLineNumber'
import { inlineTaskItem } from './inlineCommandActions'
import { structuredGuard } from './StructuredBlockCommands'
import {
  inlineTargetStatus,
  revealInlineTarget,
  trackInlineTarget,
} from './inlineCommandTarget'
import { inlineBlockViews, type RegisterInlineBlock } from './InlineBlocksViews'
import { useTreeStore } from '@/stores/tree'
import { clickInlineMedia, inlineImage, inlineLinks } from './inlineMedia'
import { livePaste } from './livePaste'
import { editedTable, type TableHistory } from './liveTable'
import { replaceGeneratedHeading, typingKeys, typedBlock } from './liveTyping'
import { createPeerLabels } from './peerLabels'
import { watchInlineViewport } from './inlineViewport'
import { createSelectionTools } from './selectionTools'
import {
  readLiveDraft,
  retainedProtected,
  touchesProtected,
} from './protectedMarkdown'
import './liveEditor.css'

export type TablePasteChoice = {
  focus: () => void
  values: () => void
  plain?: () => void
  cancel: () => void
}

type LiveOptions = {
  editable: boolean
  inline?: boolean
  onBlock?: RegisterInlineBlock
  offerPasteUndo?: (action: () => void) => () => void
  onTablePaste?: (choice: TablePasteChoice | null) => void
  onPlainPasteChange?: (pending: boolean) => void
  onSelectionTools?: (tools: ReactNode) => void
  label: string
  onChange: (markdown: string) => void
  onSelection: (anchor: number, head: number) => void
  onComposition?: (active: boolean) => void
  onInvalid: (reason?: VisualTablePasteError) => void
}

type Peer = {
  clientId: string
  username: string
  anchor: number
  head: number
  color: string
}

const { marks } = visualSchema

// Preserve soft line breaks when the browser reparses an edited text block.
class LiveDOMParser extends DOMParser {
  override parse(dom: globalThis.Node, options: ParseOptions = {}) {
    return super.parse(
      dom,
      options.topNode?.isTextblock
        ? { ...options, preserveWhitespace: 'full' }
        : options,
    )
  }
}

const domParser = new LiveDOMParser(
  visualSchema,
  DOMParser.fromSchema(visualSchema).rules,
)

function patchContent(
  tr: Transaction,
  before: Node,
  after: Node,
  offset: number,
) {
  const start = before.content.findDiffStart(after.content)
  if (start === null) return
  const end = before.content.findDiffEnd(after.content)!
  // A repeated substring can be both the common prefix and common suffix.
  const overlap = Math.max(0, start - Math.min(end.a, end.b))
  // The slice already fits this exact document. Clipboard-style fitting
  // can split a table when the same update also adds another block.
  tr.step(
    new ReplaceStep(
      offset + start,
      offset + end.a + overlap,
      after.slice(start, end.b + overlap),
    ),
  )
}

// A slice spanning two table cells crosses isolating boundaries. Apply the
// changes inside each cell instead, keeping selections in untouched cells.
function patchBlock(tr: Transaction, before: Node, after: Node, pos: number) {
  if (before.eq(after)) return
  const tableNode = before.type.spec.tableRole
  if (
    !before.sameMarkup(after) ||
    (tableNode && before.childCount !== after.childCount)
  ) {
    tr.replaceWith(pos, pos + before.nodeSize, after)
    return
  }
  if (!tableNode) {
    patchContent(tr, before, after, pos + 1)
    return
  }
  let end = pos + 1 + before.content.size
  for (let i = before.childCount - 1; i >= 0; i--) {
    const child = before.child(i)
    end -= child.nodeSize
    patchBlock(tr, child, after.child(i), end)
  }
}

function patchDocument(state: EditorState, doc: Node) {
  const tr = state.tr
  // Keep a local edit between two incoming edits in the undo history.
  // Work backwards so every offset still points at the original block.
  if (state.doc.childCount === doc.childCount) {
    let pos = state.doc.content.size
    for (let i = doc.childCount - 1; i >= 0; i--) {
      const before = state.doc.child(i)
      const after = doc.child(i)
      pos -= before.nodeSize
      patchBlock(tr, before, after, pos)
    }
  } else patchContent(tr, state.doc, doc, 0)
  if (!tr.docChanged) return state
  return state.apply(closeHistory(tr).setMeta('addToHistory', false))
}

// Match the reader's heading anchors, counting all heading levels.
// Decorations are display-only and never become Markdown or undo steps.
function headingAnchors(doc: Node, source?: string) {
  const allocateId = createHeadlineIdAllocator()
  const items = inlineLinks(doc, source)
  doc.descendants((node, pos) => {
    if (node.type !== visualSchema.nodes.heading) return !node.isTextblock
    const id = allocateId(node.textContent)
    if (!id) return false
    items.push(
      Decoration.node(pos, pos + node.nodeSize, {
        id,
        'data-leafwiki-generated-id': 'true',
      }),
    )
    return false
  })
  return DecorationSet.create(doc, items)
}

function cursors(
  doc: Node,
  peers: Peer[],
  headings: DecorationSet,
  labels: ReturnType<typeof createPeerLabels>,
) {
  const items: Decoration[] = []
  const valid = (pos: number) =>
    Number.isInteger(pos) && pos >= 0 && pos <= doc.content.size
  for (const { clientId, username, anchor, head, color } of peers) {
    if (
      !valid(anchor) ||
      !valid(head) ||
      !doc.resolve(head).parent.inlineContent
    )
      continue
    const tint = /^#[a-f\d]{6}$/i.test(color) ? color : '#2563eb'
    if (anchor !== head) {
      items.push(
        Decoration.inline(Math.min(anchor, head), Math.max(anchor, head), {
          class: 'live-peer-selection',
          style: '--peer-color:' + tint,
        }),
      )
    }
    items.push(
      Decoration.widget(
        head,
        () => {
          const caret = document.createElement('span')
          caret.className = 'live-peer-caret'
          caret.dataset.peerHead = String(head)
          caret.dataset.peerId = clientId
          // The name is presentation only. Text nodes would become part
          // of the paragraph when selected, copied or read by the browser.
          caret.dataset.username = username
          caret.style.setProperty('--peer-color', tint)
          caret.setAttribute('aria-hidden', 'true')
          labels.show(caret)
          return caret
        },
        {
          destroy: (node) => labels.remove(node as HTMLElement),
          key: JSON.stringify([clientId, username, tint, head, anchor]),
          // The caret is an empty span painted by CSS. A default widget
          // becomes a non-editable island: Shift+Arrow then spends a step
          // on the marker rather than extending across the next character.
          raw: true,
          side: -1,
          ignoreSelection: true,
        },
      ),
    )
  }
  return headings.add(doc, items)
}

// The writer relies on object identity to preserve unchanged bytes. Rebind
// reparsed source spans to the actual nodes retained by the editor.
function writerFor(
  draft: VisualDraft,
  doc: Node,
  editedBlocks?: WeakSet<Node>,
) {
  // Empty editing rows after a table have no matching source span.
  if (draft.blocks.length !== doc.childCount)
    return createVisualDraftWriter(draft, editedBlocks)
  return createVisualDraftWriter(
    {
      ...draft,
      doc,
      blocks: draft.blocks.map((block, i) => ({
        ...block,
        node: doc.child(i),
      })),
    },
    editedBlocks,
  )
}

export function openLiveEditor(
  host: HTMLElement,
  initial: string,
  options: LiveOptions,
) {
  function readEditorDraft(source: string, previous?: Node) {
    const parsed = readLiveDraft(source, previous)
    return { ...parsed, doc: withBodyLine(parsed.doc) }
  }
  const draft = readEditorDraft(initial)
  const resizing = options.inline ? createVisualTableResizing() : null
  const structured = options.inline ? structuredGuard() : undefined
  let write = createVisualDraftWriter(draft, structured?.edited)
  let tables: TableHistory = new WeakMap()
  let markdown = initial
  let generatedHeading: Node | undefined
  let editable = options.editable
  let dismissPaste: (() => void) | undefined
  let pendingPaste: TablePasteChoice | undefined
  function cancelPendingPaste() {
    if (!pendingPaste) return
    pendingPaste = undefined
    options.onTablePaste?.(null)
  }
  function clearPaste() {
    cancelPendingPaste()
    dismissPaste?.()
    dismissPaste = undefined
  }
  let plainOnce = false
  let plainShortcut = false
  function setPlainOnce(pending: boolean) {
    if (plainOnce === pending) return
    plainOnce = pending
    options.onPlainPasteChange?.(pending)
  }
  const anchors = (doc: Node) =>
    options.inline
      ? headingAnchors(doc, host.dataset.linkSource)
      : DecorationSet.empty
  let headings = anchors(draft.doc)
  let decorations = headings
  let composing: EditorState | null = null
  const compositionEnd = deferCompositionEnd(finishComposition)
  const localBlocks = new Set<number>()
  let localStructureChanged = false

  function trackLocalHistory(before: Node, after: Node) {
    if (before.childCount !== after.childCount) localStructureChanged = true
    if (localStructureChanged) return
    for (let i = 0; i < before.childCount; i++) {
      if (before.child(i) !== after.child(i)) localBlocks.add(i)
    }
  }

  function guardHistory(
    state: EditorState,
    sharedSheet: boolean,
    incoming: VisualDraft,
  ) {
    // addToHistory:false still maps older inverses over remote replacements.
    // Undoing 48 → 12 after a peer changed 12 → 24 could restore 48 over 24.
    // Only keep history when the edited blocks are demonstrably disjoint.
    const before = view.state.doc
    if (
      !sharedSheet &&
      !localStructureChanged &&
      before.childCount === state.doc.childCount &&
      !Array.from(localBlocks).some((i) => {
        const node = before.child(i)
        if (!node.eq(state.doc.child(i))) return true
        // The rendered grid can be identical while a peer has changed
        // Markdown spacing, emphasis markers or separator spelling.
        const table = tables.get(node)
        if (!table) return false
        const block = incoming.blocks[i]
        return (
          !block ||
          incoming.markdown.slice(block.from, block.to) !== table.source
        )
      })
    )
      return state
    localBlocks.clear()
    tables = new WeakMap()
    localStructureChanged = false
    return EditorState.create({
      doc: state.doc,
      selection: state.selection,
      plugins: state.plugins,
    })
  }

  function reject(previous: EditorState) {
    view.updateState(previous)
    options.onInvalid()
  }

  function commit(
    previous: EditorState,
    next: EditorState,
    placed?: boolean,
    structuredEdit = false,
    direction?: 'undo' | 'redo',
  ) {
    if (!previous.selection.eq(next.selection)) cancelPendingPaste()
    let content = markdown
    if (previous.doc !== next.doc) {
      if (!structuredEdit && !retainedProtected(previous.doc, next.doc))
        return reject(previous)
      try {
        const table = editedTable(
          markdown,
          previous.doc,
          next.doc,
          write,
          tables,
          direction,
        )
        if (table) {
          content = table.markdown
          write = writerFor(table, next.doc, structured?.edited)
        } else content = write(next.doc)
      } catch {
        return reject(previous)
      }
      clearPaste()
      trackLocalHistory(previous.doc, next.doc)
      decorations = headings = anchors(next.doc)
    }
    view.updateState(next)
    tools?.update()
    target?.update(placed)
    if (content !== markdown) {
      markdown = content
      options.onChange(content)
    }
    if (editable && !previous.selection.eq(next.selection))
      options.onSelection(next.selection.anchor, next.selection.head)
  }

  // A pointer drag holds a preview of the old table. Clear both the DOM
  // preview and the library's pending mouseup before rebasing the document.
  function cancelResize() {
    if (!resizing || view.isDestroyed) return
    const resize = columnResizingPluginKey.getState(view.state)
    if (!resize || (!resize.dragging && resize.activeHandle < 0)) return
    const reset = view.state.tr.setMeta(columnResizingPluginKey, {
      setHandle: -1,
    })
    resizing.prepare(view, reset)
    view.updateState(view.state.apply(reset))
  }

  function dispatch(transaction: Transaction) {
    if (!editable && transaction.docChanged) return
    const { tr, resized } = resizing?.prepare(view, transaction) ?? {
      tr: transaction,
      resized: false,
    }
    if (tr.docChanged && !resized) cancelResize()
    const previous = view.state
    if (tr.getMeta('liveGeneratedHeading'))
      generatedHeading = previous.doc.firstChild ?? undefined
    const structuredEdit = tr.docChanged && !composing && structured?.allows(tr)
    if (tr.docChanged && !structuredEdit && touchesProtected(tr))
      return reject(previous)
    let next: EditorState
    try {
      if (!composing && !resized) {
        preserveInlineInput(previous, tr)
        if (tr.docChanged) retainEditedListOrigin(tr)
      }
      const separate = resized || tr.getMeta('liveBlockEdit')
      next = previous.apply(separate ? closeHistory(tr) : tr)
      if (separate) next = next.apply(closeHistory(next.tr))
    } catch {
      return reject(previous)
    }
    if (!composing)
      return commit(
        previous,
        next,
        tr.selectionSet && editable && !host.hidden ? true : undefined,
        structuredEdit,
        isHistoryTransaction(tr)
          ? undoDepth(next) < undoDepth(previous)
            ? 'undo'
            : 'redo'
          : undefined,
      )
    composing = compositionBaseline(composing, previous)
    view.updateState(next)
  }

  function finishComposition(cancelled: boolean) {
    if (!composing || view.isDestroyed || view.composing) return
    const previous = composing
    composing = null
    commit(previous, finishInlineInput(previous, view.state, cancelled))
    if (linksPending) refreshLinks()
    options.onComposition?.(false)
  }

  const attributes = () => ({
    class: 'live-editor prose dark:prose-invert',
    role: 'textbox',
    'aria-multiline': 'true',
    'aria-label': options.label,
    'aria-readonly': String(!editable),
  })

  function visibleFormat(command: Command): Command {
    if (!options.inline) return command
    return (state, dispatch, view) => {
      if (!view) return false
      const status = inlineTargetStatus(view, state)
      if (status === 'offscreen') revealInlineTarget(view, state)
      return status !== 'ready' || command(state, dispatch, view)
    }
  }

  const view: EditorView = new EditorView(host, {
    state: EditorState.create({
      doc: draft.doc,
      plugins: [
        history(),
        keymap({
          'Mod-z': undo,
          'Shift-Mod-z': redo,
          'Mod-y': redo,
          'Mod-b': visibleFormat(toggleMark(marks.strong)),
          'Mod-i': visibleFormat(toggleMark(marks.em)),
          'Mod-u': visibleFormat(toggleMark(marks.underline)),
          Escape: () => tools?.escape() ?? false,
          ...typingKeys(!!options.inline),
        }),
        keymap(baseKeymap),
        ...(resizing ? [resizing.plugin] : []),
        tableEditing(),
        visualBlockDecorations,
      ],
    }),
    domParser,
    clipboardSerializer,
    nodeViews: options.inline
      ? {
          ...inlineBlockViews(options.onBlock),
          list_item: inlineTaskItem(() => !!commandView()),
          image: inlineImage,
        }
      : undefined,
    editable: () => editable,
    attributes,
    decorations: () =>
      options.inline && host.hidden ? DecorationSet.empty : decorations,
    dispatchTransaction: dispatch,
    handleTextInput(view, from, to, text, deflt) {
      if (!options.inline || !commandView()) return false
      const current = view.state
      const next = typedBlock(current, from, to, text, deflt, generatedHeading)
      if (!next) return false
      commit(current, next)
      return view.state === next
    },
    handleDOMEvents: {
      click(view, event) {
        if (!commandView()) return false
        if (clickBelowTitle(view, event)) return true
        if (!options.inline) return false
        target?.update(true)
        const media = clickInlineMedia(event, (href, anchor) => {
          if (!view.hasFocus()) view.focus()
          tools?.showLink(href, anchor)
        })
        return media || restoreClickedCaret(view, event)
      },
      focus(view) {
        if (options.inline && editable && !host.hidden && !composing) {
          target?.update(true)
          const { anchor, head } = view.state.selection
          options.onSelection(anchor, head)
        }
        return false
      },
      beforeinput(_view, event) {
        compositionEnd.beforeInput(event)
        const command =
          event.inputType === 'historyUndo'
            ? undo
            : event.inputType === 'historyRedo'
              ? redo
              : null
        if (!command) return false
        event.preventDefault()
        if (editable && !composing) command(view.state, dispatch)
        return true
      },
      compositionstart() {
        compositionEnd.flush()
        cancelPendingPaste()
        if (!editable) return false
        cancelResize()
        composing ??= view.state
        tools?.hide()
        target?.update()
        options.onComposition?.(true)
        return false
      },
      compositionend(_view, event) {
        compositionEnd.schedule(event)
        return false
      },
      keydown(_view, event) {
        // Let the IME accept or cancel its own candidate without also
        // splitting a paragraph or taking a history step.
        if (event.isComposing || event.keyCode === 229) return true
        compositionEnd.flush()
        if (event.key === 'Escape' && plainOnce) {
          setPlainOnce(false)
          event.preventDefault()
          event.stopPropagation()
          return true
        }
        // ProseMirror consumes even an unbound Escape. Let the selection
        // toolbar handle it before it bubbles to the page's focus mode.
        if (options.inline && event.key === 'Escape') {
          if (tools?.escape()) {
            event.preventDefault()
            event.stopPropagation()
          }
          return true
        }
        plainShortcut =
          (event.metaKey || event.ctrlKey) &&
          event.shiftKey &&
          (event.code === 'KeyV' || event.key?.toLowerCase() === 'v')
        // Let the browser supply the paste event and its clipboard data.
        return false
      },
      keyup() {
        plainShortcut = false
        return false
      },
      blur() {
        plainShortcut = false
        return false
      },
      copy: copySelection,
      cut(view, event) {
        event.preventDefault()
        if (!commandView() || view.state.selection.empty) return true
        const tr = view.state.tr.deleteSelection()
        // Do not change the clipboard if the selection could not be cut.
        if (touchesProtected(tr)) {
          options.onInvalid()
          return true
        }
        try {
          if (!copySelection(view, event)) return true
        } catch {
          options.onInvalid()
          return true
        }
        dispatch(closeHistory(tr).setMeta('uiEvent', 'cut').scrollIntoView())
        dispatch(closeHistory(view.state.tr))
        return true
      },
      paste(_view, event) {
        event.preventDefault()
        const plain = plainOnce || plainShortcut
        setPlainOnce(false)
        plainShortcut = false
        if (!commandView()) return true
        cancelPendingPaste()
        const { doc, selection } = view.state
        const data = event.clipboardData
        let result: ReturnType<typeof livePaste>
        try {
          result = data && livePaste(view.state, data, plain, !!options.inline)
        } catch {
          result = null
        }
        if (result && 'error' in result) {
          options.onInvalid(result.error)
        } else if (result && 'values' in result) {
          if (!options.onTablePaste) {
            options.onInvalid('mergedCells')
            return true
          }
          // A dialog can outlive its selection, document or write permission.
          // A stale action must never paste into a different destination.
          const apply = (asText: boolean) => {
            if (pendingPaste !== choice) return
            cancelPendingPaste()
            if (
              !commandView() ||
              view.state.doc !== doc ||
              !view.state.selection.eq(selection)
            )
              return
            try {
              dispatchPaste(asText ? result.plain?.() : result.values, false)
            } catch {
              options.onInvalid('unsupportedContent')
            }
          }
          const choice: TablePasteChoice = {
            focus: () => commandView()?.focus(),
            values: () => apply(false),
            plain: result.plain ? () => apply(true) : undefined,
            cancel: () => {
              if (pendingPaste === choice) cancelPendingPaste()
            },
          }
          pendingPaste = choice
          options.onTablePaste(choice)
        } else dispatchPaste(result, plain)
        return true
      },
    },
  })

  const target = options.inline
    ? trackInlineTarget(view, commandView)
    : undefined
  const tools =
    options.inline && options.onSelectionTools
      ? createSelectionTools(view, options.onSelectionTools, commandView)
      : undefined

  // Reading mode renders the ordinary preview next to a hidden editor.
  // Only one surface can own the heading ids. Reuse the cached decorations
  // and update them only when the host actually switches visibility.
  let linksPending = false
  const labels = createPeerLabels(host)
  let activePeers: Peer[] = []
  function refreshLinks() {
    if (view.isDestroyed) return
    linksPending = !!composing || view.composing
    if (linksPending || !view.dom.querySelector('[data-inline-link]')) return
    headings = anchors(view.state.doc)
    decorations = cursors(view.state.doc, activePeers, headings, labels)
    view.updateState(view.state)
    tools?.update()
  }
  const stopWatchingLinks = options.inline
    ? useTreeStore.subscribe((tree, previous) => {
        if (previous.byPath !== tree.byPath) refreshLinks()
      })
    : undefined

  const visibility = options.inline
    ? new MutationObserver((records) => {
        if (view.isDestroyed) return
        if (records.some((r) => r.attributeName === 'data-link-source'))
          refreshLinks()
        if (host.hidden) {
          cancelPendingPaste()
          cancelResize()
          tools?.hide()
          target?.update(false)
        }
        view.updateState(view.state)
      })
    : undefined
  visibility?.observe(host, { attributeFilter: ['hidden', 'data-link-source'] })
  const stopViewport = options.inline
    ? watchInlineViewport(view, host)
    : undefined

  function dispatchPaste(tr: Transaction | null | undefined, plain: boolean) {
    if (!tr?.docChanged) {
      options.onInvalid()
      return
    }
    const before = view.state.doc
    if (
      !plain &&
      view.state.selection.empty &&
      view.state.selection.$from.parent === before.lastChild &&
      !before.lastChild?.content.size
    )
      replaceGeneratedHeading(tr, generatedHeading)
    dispatch(
      closeHistory(tr)
        .setMeta('paste', true)
        .setMeta('uiEvent', 'paste')
        .scrollIntoView(),
    )
    // Isolate both sides so immediately typing after a paste remains
    // a separate undo, even inside the normal history grouping delay.
    dispatch(closeHistory(view.state.tr))
    const pasted = view.state.doc
    if (!plain && pasted !== before && options.offerPasteUndo) {
      dismissPaste = options.offerPasteUndo(() => {
        // The toast can outlive its paste during an animation. Never undo
        // a later edit, a remote patch, or another document.
        if (!commandView() || view.state.doc !== pasted || !dismissPaste) return
        undo(view.state, dispatch)
        view.focus()
      })
    }
  }

  // A peer update can arrive between Shift+Arrow and selectionchange.
  // A redraw would then restore the previous selection, replacing only
  // part of the text on the next keystroke. Read both endpoints first.
  function syncPendingTextSelection() {
    if (
      !commandView() ||
      !view.hasFocus() ||
      !(view.state.selection instanceof TextSelection)
    )
      return
    const native = view.dom.ownerDocument.getSelection()
    if (
      !native?.anchorNode ||
      !native.focusNode ||
      !view.dom.contains(native.anchorNode) ||
      !view.dom.contains(native.focusNode)
    )
      return
    const anchor = view.posAtDOM(native.anchorNode, native.anchorOffset)
    const head = view.posAtDOM(native.focusNode, native.focusOffset)
    const { doc, selection } = view.state
    if (anchor === selection.anchor && head === selection.head) return
    if (
      Math.min(anchor, head) < 0 ||
      Math.max(anchor, head) > doc.content.size ||
      !doc.resolve(anchor).parent.inlineContent ||
      !doc.resolve(head).parent.inlineContent
    )
      return
    dispatch(
      view.state.tr
        .setSelection(TextSelection.create(doc, anchor, head))
        .setMeta('addToHistory', false),
    )
  }

  function commandView() {
    if (
      editable &&
      !host.hidden &&
      !view.isDestroyed &&
      !composing &&
      !view.composing
    )
      return view
  }

  return {
    commandView,
    pastePlainOnce(pending = true) {
      if (!commandView()) return
      setPlainOnce(pending)
      view.focus()
    },
    focusedSelection() {
      if (
        !editable ||
        host.hidden ||
        view.isDestroyed ||
        composing ||
        view.composing ||
        !view.hasFocus()
      )
        return
      const { anchor, head } = view.state.selection
      return { anchor, head }
    },
    locate(position: number, peerId?: string) {
      if (
        view.isDestroyed ||
        host.hidden ||
        composing ||
        view.composing ||
        !Number.isInteger(position)
      )
        return false
      const caret = Array.from(
        view.dom.querySelectorAll<HTMLElement>(
          `.live-peer-caret[data-peer-head="${position}"]`,
        ),
      ).find((node) => !peerId || node.dataset.peerId === peerId)
      if (!caret) return false
      caret.scrollIntoView({ block: 'center', inline: 'nearest' })
      // A deliberate jump should reveal the name again, without focusing
      // the peer's paragraph or replacing the local selection.
      labels.show(caret, true)
      return true
    },
    applyRemote(content: string, earlier: string[] = [], sharedSheet = false) {
      if (view.isDestroyed || composing || view.composing) return false
      // Editing a sheet replaces its whole protected node. If the peer's
      // change is already present locally, an old inverse still conflicts
      // even though there is no visible document diff to map it through.
      if (content === markdown && !sharedSheet) return true
      try {
        syncPendingTextSelection()
        cancelResize()
        // Map the caret through each change. A single replacement spanning
        // both ends of a paragraph would swallow the untouched selection.
        // Publish only the final state, after every patch has been verified.
        let state = view.state
        for (const step of earlier) {
          const draft = readEditorDraft(step, state.doc)
          state = patchDocument(state, draft.doc)
          if (!state.doc.eq(draft.doc)) return false
        }
        const incoming = readEditorDraft(content, state.doc)
        const patched = patchDocument(state, incoming.doc)
        if (!patched.doc.eq(incoming.doc)) return false
        const next = guardHistory(patched, sharedSheet, incoming)
        const rebased = writerFor(incoming, next.doc, structured?.edited)
        generatedHeading = undefined
        decorations = headings = anchors(next.doc)
        view.updateState(next)
        clearPaste()
        write = rebased
        markdown = content
        tools?.update()
        target?.update()
        return true
      } catch {
        return false
      }
    },
    setPeers(peers: Peer[]) {
      if (view.isDestroyed || composing) return
      syncPendingTextSelection()
      activePeers = peers
      decorations = cursors(view.state.doc, peers, headings, labels)
      if (!options.inline || !host.hidden) view.updateState(view.state)
    },
    setEditable(value: boolean) {
      if (view.isDestroyed || editable === value) return
      cancelResize()
      clearPaste()
      editable = value
      setPlainOnce(false)
      plainShortcut = false
      if (!editable && composing) {
        compositionEnd.clear()
        view.updateState(composing)
        composing = null
        options.onComposition?.(false)
      }
      // Regranting write permission must not revive a pending menu or dialog.
      if (!editable && target) view.updateState(view.state.apply(view.state.tr))
      view.setProps({ editable: () => editable, attributes })
      tools?.update()
      target?.update(false)
    },
    destroy() {
      setPlainOnce(false)
      cancelResize()
      resizing?.destroy()
      clearPaste()
      compositionEnd.clear()
      stopWatchingLinks?.()
      visibility?.disconnect()
      stopViewport?.()
      tools?.destroy()
      view.destroy()
      target?.destroy()
    },
  }
}
