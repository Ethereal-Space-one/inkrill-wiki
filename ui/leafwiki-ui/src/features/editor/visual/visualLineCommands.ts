import type { Node, ResolvedPos } from 'prosemirror-model'
import {
  Selection,
  TextSelection,
  type EditorState,
  type Transaction,
} from 'prosemirror-state'
import type { EditorView } from 'prosemirror-view'
import { visualSchema } from './model'
import {
  actions,
  isVisualActionAvailable,
  retainOrderedListOrigin,
  type VisualAction,
} from './visualCommands'

const { nodes } = visualSchema
const listFormats = ['bulletList', 'orderedList', 'taskList'] as const

export const visualLineFormats = [
  'paragraph',
  'heading1',
  'heading2',
  'heading3',
  'heading4',
  'heading5',
  'heading6',
  ...listFormats,
  'quote',
  'codeBlock',
] as const satisfies VisualAction[]

export const visualLineInsertions = [
  'table',
  'link',
  'image',
  'attachment',
] as const satisfies VisualAction[]

export type VisualLineAction = VisualAction | 'insertBelow'

export type VisualLineTarget = {
  doc: Node
  position: number
}

const wholeBlocks = [nodes.table, nodes.horizontal_rule, nodes.protected_block]

export function isVisualLineInsertion(
  action: VisualLineAction,
): action is (typeof visualLineInsertions)[number] {
  return visualLineInsertions.some((insertion) => insertion === action)
}

export function findVisualLineTarget(
  view: Pick<EditorView, 'state'>,
  position: number,
): VisualLineTarget | null {
  const { doc } = view.state
  if (
    !Number.isInteger(position) ||
    position < 0 ||
    position > doc.content.size
  )
    return null

  const $pos = doc.resolve(position)
  for (let depth = $pos.depth; depth > 0; depth--) {
    if ($pos.node(depth).type === nodes.table)
      return { doc, position: $pos.before(depth) }
  }
  if ($pos.parent.isTextblock) return { doc, position: $pos.start() }
  const block = $pos.nodeAfter
  if (block && wholeBlocks.includes(block.type)) return { doc, position }
  return null
}

function appendLine(state: EditorState, $pos: ResolvedPos) {
  let block = nodes.paragraph.create()
  let position = $pos.depth ? $pos.after(1) : $pos.pos
  let caretOffset = 1

  if (!$pos.depth && $pos.nodeAfter)
    position = $pos.pos + $pos.nodeAfter.nodeSize

  for (let depth = $pos.depth; depth > 0; depth--) {
    const item = $pos.node(depth)
    if (item.type !== nodes.list_item) continue
    position = $pos.after(depth)
    block = nodes.list_item.create(
      { checked: item.attrs.checked == null ? null : false },
      block,
    )
    caretOffset = 2
    break
  }

  const $insert = state.doc.resolve(position)
  const index = $insert.index()
  if (!$insert.parent.canReplaceWith(index, index, block.type)) return null

  const tr = state.tr.insert(position, block)
  return tr
    .setSelection(TextSelection.create(tr.doc, position + caretOffset))
    .scrollIntoView()
}

function applyBlockFormat(
  state: EditorState,
  action: VisualAction,
): Transaction | null {
  let result: Transaction | null = null
  if (isVisualActionAvailable(state, action))
    actions[action]?.(state, (tr) => {
      result = tr
    })
  return result
}

export function prepareVisualLineAction(
  state: EditorState,
  target: VisualLineTarget,
  action: VisualLineAction,
): Transaction | null {
  if (state.doc !== target.doc) return null
  const $target = state.doc.resolve(target.position)
  if (action === 'insertBelow') return appendLine(state, $target)
  if (!$target.parent.isTextblock) return null

  if (isVisualLineInsertion(action)) {
    const { selection } = state
    const tr = state.tr
    const selectionOnLine =
      selection instanceof TextSelection &&
      selection.$from.sameParent($target) &&
      selection.$to.sameParent($target)
    const selected = selectionOnLine
      ? state
      : state.apply(
          tr.setSelection(TextSelection.create(tr.doc, $target.end())),
        )
    return isVisualActionAvailable(selected, action) ? tr : null
  }

  if (!visualLineFormats.some((format) => format === action)) return null

  const selection = TextSelection.create(state.doc, target.position)
  const selected = state.apply(state.tr.setSelection(selection))
  const toList = listFormats.some((format) => format === action)
  const fromQuote =
    toList &&
    $target.depth === 2 &&
    $target.node(-1).type === nodes.blockquote &&
    $target.node(-1).childCount === 1
  const direct = fromQuote ? null : applyBlockFormat(selected, action)
  if (direct) {
    retainOrderedListOrigin($target.parent, direct.selection.$from.parent)
    return direct
  }

  // Reuse the body transition for block formats that need to be unwrapped.
  const fromHeading = $target.parent.type === nodes.heading && toList
  const fromList =
    (action.startsWith('heading') ||
      action === 'quote' ||
      action === 'codeBlock') &&
    $target.depth >= 3 &&
    $target.node(-1).type === nodes.list_item &&
    $target.index(-1) === 0 &&
    $target.node(-3).type !== nodes.list_item
  if (!fromHeading && !fromList && !fromQuote) return null

  const reset = applyBlockFormat(selected, 'paragraph')
  if (!reset) return null
  const body = selected.apply(reset)
  retainOrderedListOrigin($target.parent, body.selection.$from.parent)
  const changed = applyBlockFormat(body, action)
  if (!changed) return null

  for (const step of changed.steps) reset.step(step)
  reset.setSelection(Selection.fromJSON(reset.doc, changed.selection.toJSON()))
  retainOrderedListOrigin(
    body.selection.$from.parent,
    reset.selection.$from.parent,
  )
  return reset.scrollIntoView()
}
