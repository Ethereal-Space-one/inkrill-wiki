import { isHistoryTransaction } from 'prosemirror-history'
import type { Node } from 'prosemirror-model'
import {
  TextSelection,
  type EditorState,
  type Transaction,
} from 'prosemirror-state'
import type { EditorView } from 'prosemirror-view'
import { visualSchema } from '../editor/visual/model'
import {
  equationNode,
  inlineContext,
  readEquation,
  type Equation,
} from './EquationSource'
import { dispatchInline } from './inlineCommandActions'
import { isProtected } from './protectedMarkdown'
import {
  readStructured,
  structuredNode,
  type StructuredValue,
} from './StructuredBlockSource'

const { nodes } = visualSchema
// Editing a protected block is an explicit capability of these commands,
// never of pasted HTML, drag/drop or a generic transaction carrying a flag.
const approved = new WeakMap<Transaction, readonly Node[]>()
export function structuredGuard() {
  const edited = new WeakSet<Node>()
  function allows(tr: Transaction) {
    const targets = approved.get(tr)
    if (targets) {
      approved.delete(tr)
      for (const node of targets) edited.add(node)
      return true
    }
    if (!isHistoryTransaction(tr)) return false
    // Only history that adds/removes one of the nodes managed in this
    // session may touch source. A peer replacement has a different identity.
    const before = tr.before.children.filter(isProtected)
    const after = tr.doc.children.filter(isProtected)
    if (
      before.length === after.length &&
      before.every((node, i) => node === after[i])
    )
      return false
    const untouched = (node: Node) => !edited.has(node)
    const previous = before.filter(untouched)
    const next = after.filter(untouched)
    return (
      (previous.length < before.length || next.length < after.length) &&
      previous.length === next.length &&
      previous.every((node, i) => node === next[i])
    )
  }
  return { edited, allows }
}

export function canInsertStructured(state: EditorState) {
  const { selection } = state
  const { $from, $to } = selection
  return (
    selection instanceof TextSelection &&
    $from.sameParent($to) &&
    $from.depth === 1 &&
    ($from.parent.type === nodes.paragraph ||
      $from.parent.type === nodes.heading)
  )
}

function available(view: EditorView) {
  return (
    !view.isDestroyed &&
    view.editable &&
    !view.composing &&
    !view.dom.closest('[hidden]')
  )
}

function insertBelow(view: EditorView, block: Node) {
  if (!available(view) || !canInsertStructured(view.state)) return false
  const { tr, selection } = view.state
  const { $from } = selection
  const end = $from.after()
  const start =
    $from.parent.type === nodes.paragraph && !$from.parent.content.size
      ? $from.before()
      : end
  // Leave a typing target without adding a blank line to the Markdown.
  const next = view.state.doc.nodeAt(end)
  tr.replaceWith(
    start,
    end,
    next?.type === nodes.paragraph ? block : [block, nodes.paragraph.create()],
  )
  tr.setSelection(TextSelection.create(tr.doc, start + block.nodeSize + 1))
  if (isProtected(block)) approved.set(tr, [block])
  return dispatchInline(
    view,
    tr.setMeta('liveBlockEdit', true).scrollIntoView(),
  )
}

export function insertDividerBelow(view: EditorView) {
  return insertBelow(view, nodes.horizontal_rule.create())
}

export function applyStructured(
  view: EditorView,
  state: EditorState,
  value: StructuredValue | null,
  original?: Node,
) {
  if (!available(view) || state !== view.state) return false
  const prior = original && readStructured(original)
  if (original && (!prior || (value && value.kind !== prior.kind))) return false
  const newline = original?.attrs.source.includes('\r\n') ? '\r\n' : '\n'
  const block = value && structuredNode(value, newline)
  if (value && !block) return false
  if (!original) return !!block && insertBelow(view, block)
  const index = state.doc.children.indexOf(original)
  if (index < 0) return false
  if (block?.attrs.source === original.attrs.source) return true
  const from = state.doc.children
    .slice(0, index)
    .reduce((pos, node) => pos + node.nodeSize, 0)
  const tr = state.tr
  if (block) tr.replaceWith(from, from + original.nodeSize, block)
  else tr.delete(from, from + original.nodeSize)
  approved.set(tr, block ? [original, block] : [original])
  return dispatchInline(view, tr.setMeta('liveBlockEdit', true))
}

// Inline math lives in a protected paragraph. The form may edit just that
// paragraph, including returning it to editable prose after the last removal.
export function applyEquation(
  view: EditorView,
  state: EditorState,
  value: Equation | null,
  original?: Node,
) {
  if (!available(view) || view.state !== state) return false
  const prior = original && readEquation(original)
  if (
    original &&
    (!prior || (value ? value.display !== prior.display : !prior.display))
  )
    return false
  const newline = original?.attrs.source.includes('\r\n') ? '\r\n' : '\n'
  const block = value && equationNode(value, newline, state.doc)
  if (block === undefined) return false
  if (!original && (!block || !isProtected(block))) return false
  if (!original && value?.display && block) return insertBelow(view, block)
  const tr = state.tr
  if (original) {
    const index = state.doc.children.indexOf(original)
    if (index < 0) return false
    if (block?.attrs.source === original.attrs.source) return true
    const start = state.doc.children
      .slice(0, index)
      .reduce((n, child) => n + child.nodeSize, 0)
    if (block) tr.replaceWith(start, start + original.nodeSize, block)
    else tr.delete(start, start + original.nodeSize)
    approved.set(
      tr,
      block && isProtected(block) ? [original, block] : [original],
    )
  } else {
    if (!block || !inlineContext(state)) return false
    const { $from } = state.selection
    const below = state.doc.nodeAt($from.after())
    const start = $from.before()
    tr.replaceWith(
      start,
      $from.after(),
      below?.type === nodes.paragraph
        ? block
        : [block, nodes.paragraph.create()],
    )
    tr.setSelection(
      TextSelection.create(tr.doc, start + block.nodeSize + 1),
    ).scrollIntoView()
    approved.set(tr, [block])
  }
  return dispatchInline(view, tr.setMeta('liveBlockEdit', true))
}
