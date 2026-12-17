import { baseKeymap, chainCommands, toggleMark } from 'prosemirror-commands'
import { closeHistory, history, redo, undo } from 'prosemirror-history'
import { keymap } from 'prosemirror-keymap'
import { DOMParser, type Node, type ParseOptions } from 'prosemirror-model'
import { EditorState, TextSelection, type Transaction } from 'prosemirror-state'
import { goToNextCell, tableEditing } from 'prosemirror-tables'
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
  backspaceListItem,
  changeListIndent,
  enterListItem,
  exitEmptyQuote,
  joinParagraphAfterList,
  removeEmptyParagraph,
} from '../editor/visual/visualCommands'
import {
  finishInlineInput,
  preserveInlineInput,
} from '../editor/visual/visualInlineInput'
import { markdownSlice } from '../editor/visual/visualInput'
import { slugifyHeadline } from '../preview/rehypeLineNumber'
import { editedTable } from './liveTable'
import { createSelectionTools } from './selectionTools'
import {
  isProtected,
  readLiveDraft,
  retainedProtected,
  touchesProtected,
} from './protectedMarkdown'
import './liveEditor.css'

type LiveOptions = {
  editable: boolean
  inline?: boolean
  onSelectionTools?: (tools: ReactNode) => void
  label: string
  onChange: (markdown: string) => void
  onSelection: (anchor: number, head: number) => void
  onComposition?: (active: boolean) => void
  onInvalid: () => void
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
function headingAnchors(doc: Node) {
  const counts = new Map<string, number>()
  const items: Decoration[] = []
  doc.forEach((node, pos) => {
    if (node.type !== visualSchema.nodes.heading) return
    const slug = slugifyHeadline(node.textContent)
    if (!slug) return
    const count = counts.get(slug) ?? 0
    counts.set(slug, count + 1)
    items.push(
      Decoration.node(pos, pos + node.nodeSize, {
        id: count ? `${slug}-${count}` : slug,
        'data-leafwiki-generated-id': 'true',
      }),
    )
  })
  return DecorationSet.create(doc, items)
}

function cursors(doc: Node, peers: Peer[], headings: DecorationSet) {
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
          // The name is presentation only. Text nodes would become part
          // of the paragraph when selected, copied or read by the browser.
          caret.dataset.username = username
          caret.style.setProperty('--peer-color', tint)
          caret.setAttribute('aria-hidden', 'true')
          return caret
        },
        {
          key: JSON.stringify([clientId, username, tint, head, anchor]),
          side: -1,
          ignoreSelection: true,
        },
      ),
    )
  }
  return headings.add(doc, items)
}

function pasteText(state: EditorState, text: string) {
  const { $from } = state.selection
  if (
    $from.parent.type.spec.code ||
    marks.code.isInSet(state.storedMarks ?? $from.marks()) ||
    !text.trim()
  )
    return state.tr.insertText(text)
  const slice = markdownSlice(text)
  if (slice.content.content.some(isProtected))
    throw new Error('Unsupported clipboard Markdown')
  if (
    slice.content.childCount === 1 &&
    slice.content.firstChild?.isText &&
    !slice.content.firstChild.marks.length
  )
    return state.tr.insertText(text)
  return state.tr.replaceSelection(slice)
}

// The writer relies on object identity to preserve unchanged bytes. Rebind
// reparsed source spans to the actual nodes retained by the editor.
function writerFor(draft: VisualDraft, doc: Node) {
  return createVisualDraftWriter({
    ...draft,
    doc,
    blocks: draft.blocks.map((block, i) => ({ ...block, node: doc.child(i) })),
  })
}

export function openLiveEditor(
  host: HTMLElement,
  initial: string,
  options: LiveOptions,
) {
  const draft = readLiveDraft(initial)
  let write = createVisualDraftWriter(draft)
  let markdown = initial
  let editable = options.editable
  const anchors = (doc: Node) =>
    options.inline ? headingAnchors(doc) : DecorationSet.empty
  let headings = anchors(draft.doc)
  let decorations = headings
  let composing: EditorState | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  const localBlocks = new Set<number>()
  let localStructureChanged = false

  function trackLocalHistory(before: Node, after: Node) {
    if (before.childCount !== after.childCount) localStructureChanged = true
    if (localStructureChanged) return
    for (let i = 0; i < before.childCount; i++) {
      if (before.child(i) !== after.child(i)) localBlocks.add(i)
    }
  }

  function guardHistory(state: EditorState) {
    // addToHistory:false still maps older inverses over remote replacements.
    // Undoing 48 → 12 after a peer changed 12 → 24 could restore 48 over 24.
    // Only keep history when the edited blocks are demonstrably disjoint.
    const before = view.state.doc
    if (
      !localStructureChanged &&
      before.childCount === state.doc.childCount &&
      !Array.from(localBlocks).some(
        (i) => !before.child(i).eq(state.doc.child(i)),
      )
    )
      return state
    localBlocks.clear()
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

  function commit(previous: EditorState, next: EditorState) {
    let content = markdown
    if (previous.doc !== next.doc) {
      if (!retainedProtected(previous.doc, next.doc)) return reject(previous)
      try {
        const table = editedTable(markdown, previous.doc, next.doc)
        if (table) {
          content = table.markdown
          write = writerFor(table, next.doc)
        } else content = write(next.doc)
      } catch {
        return reject(previous)
      }
      trackLocalHistory(previous.doc, next.doc)
      decorations = headings = anchors(next.doc)
    }
    view.updateState(next)
    tools?.update()
    if (content !== markdown) {
      markdown = content
      options.onChange(content)
    }
    if (editable && !previous.selection.eq(next.selection))
      options.onSelection(next.selection.anchor, next.selection.head)
  }

  function dispatch(tr: Transaction) {
    const previous = view.state
    if (!editable && tr.docChanged) return
    if (tr.docChanged && touchesProtected(tr)) return reject(previous)
    let next: EditorState
    try {
      if (!composing) preserveInlineInput(previous, tr)
      next = previous.apply(tr)
    } catch {
      return reject(previous)
    }
    if (!composing) return commit(previous, next)
    if (previous.doc === composing.doc) composing = previous
    view.updateState(next)
  }

  function finishComposition(cancelled: boolean) {
    if (!composing || view.isDestroyed || view.composing) return
    const previous = composing
    composing = null
    if (
      cancelled &&
      previous.selection instanceof TextSelection &&
      !previous.selection.empty &&
      previous.tr.deleteSelection().doc.eq(view.state.doc)
    )
      view.updateState(previous)
    else commit(previous, finishInlineInput(previous, view.state))
    if (cancelled) tools?.update()
    options.onComposition?.(false)
  }

  const attributes = () => ({
    class: 'live-editor prose dark:prose-invert',
    role: 'textbox',
    'aria-multiline': 'true',
    'aria-label': options.label,
    'aria-readonly': String(!editable),
  })

  const view: EditorView = new EditorView(host, {
    state: EditorState.create({
      doc: draft.doc,
      plugins: [
        history(),
        keymap({
          'Mod-z': undo,
          'Shift-Mod-z': redo,
          'Mod-y': redo,
          'Mod-b': toggleMark(marks.strong),
          'Mod-i': toggleMark(marks.em),
          Escape: () => tools?.escape() ?? false,
          Enter: chainCommands(exitEmptyQuote, enterListItem, goToNextCell(1)),
          Backspace: chainCommands(
            backspaceListItem,
            removeEmptyParagraph,
            joinParagraphAfterList,
          ),
          Tab: chainCommands(goToNextCell(1), changeListIndent(false)),
          'Shift-Tab': chainCommands(goToNextCell(-1), changeListIndent(true)),
        }),
        keymap(baseKeymap),
        tableEditing(),
      ],
    }),
    domParser,
    editable: () => editable,
    attributes,
    decorations: () =>
      options.inline && host.hidden ? DecorationSet.empty : decorations,
    dispatchTransaction: dispatch,
    handleDOMEvents: {
      focus(view) {
        if (options.inline && editable && !host.hidden && !composing) {
          const { anchor, head } = view.state.selection
          options.onSelection(anchor, head)
        }
        return false
      },
      beforeinput(_view, event) {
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
        if (!editable) return false
        clearTimeout(timer)
        composing ??= view.state
        tools?.hide()
        options.onComposition?.(true)
        return false
      },
      compositionend(_view, event) {
        // Wait for the last native mutation before publishing a single edit.
        timer = setTimeout(finishComposition, 0, event.data === '')
        return false
      },
      paste(_view, event) {
        event.preventDefault()
        if (!editable || composing) return true
        const text = event.clipboardData?.getData('text/plain')
        if (!text || event.clipboardData?.files?.length) {
          options.onInvalid()
          return true
        }
        let tr: Transaction
        try {
          tr = pasteText(view.state, text.replace(/\r\n?/g, '\n'))
        } catch {
          options.onInvalid()
          return true
        }
        dispatch(
          closeHistory(tr)
            .setMeta('paste', true)
            .setMeta('uiEvent', 'paste')
            .scrollIntoView(),
        )
        return true
      },
    },
  })

  const tools =
    options.inline && options.onSelectionTools
      ? createSelectionTools(view, options.onSelectionTools)
      : undefined

  // Reading mode renders the ordinary preview next to a hidden editor.
  // Only one surface can own the heading ids. Reuse the cached decorations
  // and update them only when the host actually switches visibility.
  const visibility = options.inline
    ? new MutationObserver(() => {
        if (view.isDestroyed) return
        if (host.hidden) tools?.hide()
        view.updateState(view.state)
      })
    : undefined
  visibility?.observe(host, { attributeFilter: ['hidden'] })

  return {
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
    locate(position: number) {
      if (
        view.isDestroyed ||
        host.hidden ||
        composing ||
        view.composing ||
        !Number.isInteger(position)
      )
        return false
      const caret = view.dom.querySelector<HTMLElement>(
        `.live-peer-caret[data-peer-head="${position}"]`,
      )
      if (!caret) return false
      caret.scrollIntoView({ block: 'center', inline: 'nearest' })
      // A deliberate jump should reveal the name again, without focusing
      // the peer's paragraph or replacing the local selection.
      caret.getAnimations?.({ subtree: true }).forEach((animation) => {
        animation.currentTime = 0
      })
      return true
    },
    applyRemote(content: string) {
      if (view.isDestroyed || composing || view.composing) return false
      if (content === markdown) return true
      try {
        const incoming = readLiveDraft(content, view.state.doc)
        const patched = patchDocument(view.state, incoming.doc)
        if (!patched.doc.eq(incoming.doc)) return false
        const next = guardHistory(patched)
        const rebased = writerFor(incoming, next.doc)
        decorations = headings = anchors(next.doc)
        view.updateState(next)
        write = rebased
        markdown = content
        tools?.update()
        return true
      } catch {
        return false
      }
    },
    setPeers(peers: Peer[]) {
      if (view.isDestroyed || composing) return
      decorations = cursors(view.state.doc, peers, headings)
      if (!options.inline || !host.hidden) view.updateState(view.state)
    },
    setEditable(value: boolean) {
      if (view.isDestroyed || editable === value) return
      editable = value
      if (!editable && composing) {
        clearTimeout(timer)
        view.updateState(composing)
        composing = null
        options.onComposition?.(false)
      }
      view.setProps({ editable: () => editable, attributes })
      tools?.update()
    },
    destroy() {
      clearTimeout(timer)
      visibility?.disconnect()
      tools?.hide()
      view.destroy()
    },
  }
}
