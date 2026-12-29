import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDown,
  ArrowDownToLine,
  ArrowLeft,
  ArrowLeftToLine,
  ArrowRight,
  ArrowRightToLine,
  ArrowUp,
  ArrowUpToLine,
  Bold,
  CheckSquare,
  Code,
  Columns3,
  Heading1,
  Heading2,
  Heading3,
  Heading4,
  Heading5,
  Heading6,
  Image,
  Italic,
  Link,
  List,
  ListOrdered,
  Paperclip,
  Pilcrow,
  Quote,
  Redo2,
  RotateCcw,
  Rows3,
  SquareCode,
  Strikethrough,
  Table,
  Trash2,
  Underline,
  Undo2,
  X,
} from 'lucide-react'
import {
  chainCommands,
  joinTextblockBackward,
  lift,
  setBlockType,
  toggleMark,
  wrapIn,
} from 'prosemirror-commands'
import { redo, undo } from 'prosemirror-history'
import type { Node, NodeType, ResolvedPos } from 'prosemirror-model'
import {
  sinkListItem,
  splitListItemKeepMarks,
  wrapInList,
} from 'prosemirror-schema-list'
import {
  AllSelection,
  EditorState,
  Selection,
  TextSelection,
  type Command,
  type Transaction,
} from 'prosemirror-state'
import { isInTable } from 'prosemirror-tables'
import { liftTarget, ReplaceStep } from 'prosemirror-transform'
import { visualSchema } from './model'
import {
  insertVisualTable,
  restoreQuickInsertCaret,
  visualTableActions,
} from './visualTableCommands'

const { nodes, marks } = visualSchema
const listTypes = [nodes.bullet_list, nodes.ordered_list]

export const formatIcons = {
  paragraph: Pilcrow,
  heading1: Heading1,
  heading2: Heading2,
  heading3: Heading3,
  heading4: Heading4,
  heading5: Heading5,
  heading6: Heading6,
  bulletList: List,
  orderedList: ListOrdered,
  taskList: CheckSquare,
  table: Table,
  quote: Quote,
  codeBlock: SquareCode,
  image: Image,
  attachment: Paperclip,
  link: Link,
  bold: Bold,
  italic: Italic,
  underline: Underline,
  strikethrough: Strikethrough,
  inlineCode: Code,
  undo: Undo2,
  redo: Redo2,
  addRowBefore: ArrowUpToLine,
  addRow: ArrowDownToLine,
  addColumnBefore: ArrowLeftToLine,
  addColumn: ArrowRightToLine,
  deleteRow: X,
  deleteColumn: X,
  moveRowUp: ArrowUp,
  moveRowDown: ArrowDown,
  moveColumnLeft: ArrowLeft,
  moveColumnRight: ArrowRight,
  alignColumnLeft: AlignLeft,
  alignColumnCenter: AlignCenter,
  alignColumnRight: AlignRight,
  selectTableRow: Rows3,
  selectTableColumn: Columns3,
  resetTableWidths: RotateCcw,
  deleteTable: Trash2,
}

export type VisualAction = keyof typeof formatIcons

export const slashFormats = [
  'paragraph',
  'heading1',
  'heading2',
  'heading3',
  'bulletList',
  'orderedList',
  'taskList',
  'table',
  'quote',
  'codeBlock',
  'image',
  'attachment',
  'link',
] as const satisfies VisualAction[]

export const formatMarks = {
  bold: marks.strong,
  italic: marks.em,
  underline: marks.underline,
  strikethrough: marks.strike,
  inlineCode: marks.code,
}

// A mixed selection becomes uniform on the first click, then clears on the next.
const toggleOptions = { removeWhenPresent: false }

function proseType(type: NodeType, level?: number): Command {
  return (state, dispatch) => {
    const { $from, $to, from, to } = state.selection
    const attrs = (node: Node) =>
      level === undefined
        ? { align: node.attrs.align ?? null }
        : { level, align: node.attrs.align ?? null }
    if ($from.sameParent($to) && $from.parent.isTextblock)
      return setBlockType(type, attrs($from.parent))(state, dispatch)
    if (!dispatch) {
      let applicable = false
      state.doc.nodesBetween(from, to, (node, _pos, parent, index) => {
        if (applicable) return false
        if (!node.isTextblock) return
        if (
          !node.hasMarkup(type, attrs(node)) &&
          parent?.canReplaceWith(index, index + 1, type)
        )
          applicable = true
        return false
      })
      return applicable
    }
    const tr = state.tr.setBlockType(from, to, type, attrs)
    if (!tr.docChanged) return false
    dispatch(tr.scrollIntoView())
    return true
  }
}

const paragraphFormat = chainCommands(
  proseType(nodes.paragraph),
  removeListFormat,
  liftItemQuote,
  (state, dispatch, view) =>
    !touchesBlock(state, listTypes) && lift(state, dispatch, view),
)
const heading = (level: number) =>
  blockFormat('block', proseType(nodes.heading, level), level)

export const actions: Partial<Record<VisualAction, Command>> = {
  paragraph: blockFormat('paragraph', paragraphFormat),
  heading1: heading(1),
  heading2: heading(2),
  heading3: heading(3),
  heading4: heading(4),
  heading5: heading(5),
  heading6: heading(6),
  bulletList: blockFormat('list', listFormat(nodes.bullet_list, false)),
  orderedList: blockFormat('list', listFormat(nodes.ordered_list, false)),
  taskList: blockFormat('list', listFormat(nodes.bullet_list, true)),
  table: insertVisualTable(2, 3),
  quote: blockFormat('block', quoteFormat),
  codeBlock: blockFormat('block', codeBlockFormat),
  bold: toggleMark(marks.strong, null, toggleOptions),
  italic: toggleMark(marks.em, null, toggleOptions),
  underline: toggleMark(marks.underline, null, toggleOptions),
  strikethrough: toggleMark(marks.strike, null, toggleOptions),
  inlineCode: toggleMark(marks.code, null, toggleOptions),
  undo,
  redo: (state, dispatch) =>
    redo(state, dispatch && ((tr) => dispatch(restoreQuickInsertCaret(tr)))),
  ...visualTableActions,
}

// A list item must begin with a paragraph. When converting an individual
// block, unwrap it and apply the new format in one undoable transaction.
function blockFormat(
  target: 'paragraph' | 'list' | 'block',
  command: Command,
  headingLevel?: number,
): Command {
  return (state, dispatch, view) => {
    const { selection } = state
    const { $from, $to } = selection
    const range = listRange(state)
    // Removing a top-level item would promote its children to unrelated
    // blocks. Switching list types, in contrast, keeps its full content.
    if (target !== 'list' && wouldDetachChildren(state, range)) return false
    if (
      !(selection instanceof TextSelection) &&
      !(selection instanceof AllSelection)
    )
      return false
    if (selection instanceof AllSelection || !$from.sameParent($to)) {
      // ProseMirror setBlockType silently skips incompatible nodes. A mixed
      // selection must succeed as a whole or leave every paragraph alone.
      if (
        touchesBlock(state, [
          nodes.table,
          nodes.protected_block,
          nodes.horizontal_rule,
        ])
      )
        return false
      // Wrapping across a quote boundary could also wrap paragraphs outside
      // the selection. Keep same-quote operations local to sibling blocks.
      if (
        touchesBlock(state, [nodes.blockquote]) &&
        (!($from.depth > 1 && $to.depth === $from.depth) ||
          $from.before(-1) !== $to.before(-1))
      )
        return false
      if (target !== 'list' && !range && touchesBlock(state, listTypes)) {
        if (
          isItemQuote($from) &&
          (command === quoteFormat || target === 'paragraph')
        )
          return liftItemQuote(state, dispatch)
        return false
      }
      if (target === 'block' && range) return false
      return command(state, dispatch, view)
    }
    const send =
      dispatch &&
      ((tr: Transaction) => {
        retainListOrigin($from.parent, tr.selection.$from.parent)
        dispatch(tr)
      })
    const code = $from.parent.type === nodes.code_block
    const title = $from.parent.type === nodes.heading
    const quoted = $from.depth > 1 && $from.node(-1).type === nodes.blockquote
    if (command === quoteFormat && ancestor($from, [nodes.blockquote]))
      return unquoteLine(state, send)
    if (
      (code && command === codeBlockFormat) ||
      (title && headingLevel === $from.parent.attrs.level)
    )
      return proseType(nodes.paragraph)(state, send)
    // Changing between list markers is safe, but changing a completed task
    // into a heading, code or quote would silently erase completion.
    if (
      target === 'block' &&
      range?.list.child(range.start).attrs.checked === true
    )
      return false
    if (target === 'paragraph') {
      // A plain paragraph removes the innermost wrapper as well as its
      // heading, code or list row. Never cross the owning list item.
      if (
        (quoted && (title || code)) ||
        (range && $from.node(range.depth - 1).type === nodes.blockquote)
      )
        return replaceBlock(state, unquoteLine, send)
      return command(state, send, view)
    }

    const fromQuote =
      (target === 'list' ||
        command === codeBlockFormat ||
        headingLevel !== undefined) &&
      quoted &&
      $from.parent.type === nodes.paragraph &&
      (target !== 'list' || !ancestor($from, listTypes))
    const fromTextStyle =
      (title || code) &&
      ((target === 'list' && !ancestor($from, listTypes)) ||
        command === quoteFormat)
    const fromList =
      target === 'block' &&
      $from.depth >= 3 &&
      $from.node(-1).type === nodes.list_item &&
      $from.index(-1) === 0 &&
      $from.node(-3).type !== nodes.list_item

    if (!fromTextStyle && !fromList && !fromQuote)
      return command(state, send, view)

    // The toolbar probes every heading at every caret movement. A single
    // lead paragraph can always be lifted here. Avoid splitting and copying
    // its entire list (and recording an origin) just to test availability.
    if (!dispatch && fromList) {
      if (command === codeBlockFormat) return canFormatCodeBlock(state)
      return true
    }
    return replaceBlock(state, command, send)
  }
}

function replaceBlock(
  state: EditorState,
  command: Command,
  send?: Parameters<Command>[1],
) {
  const { $from } = state.selection
  let converted = false
  paragraphFormat(state, (reset) => {
    const body = EditorState.create({
      doc: reset.doc,
      selection: reset.selection,
    })
    if (send) retainListOrigin($from.parent, body.selection.$from.parent)
    converted = command(
      body,
      send &&
        ((changed) => {
          for (const step of changed.steps) reset.step(step)
          reset.setSelection(
            Selection.fromJSON(reset.doc, changed.selection.toJSON()),
          )
          retainListOrigin(
            body.selection.$from.parent,
            reset.selection.$from.parent,
          )
          send(reset.scrollIntoView())
        }),
    )
  })
  return converted
}

function unquoteLine(state: EditorState, dispatch?: Parameters<Command>[1]) {
  const { $from } = state.selection
  if (isItemQuote($from)) return liftItemQuote(state, dispatch)
  const quote = ancestor($from, [nodes.blockquote])
  if (!quote) return false
  // If a quote surrounds a list, removing it is local only when it contains
  // this single row. Never lift a child or its owner out of another list.
  if (
    $from.depth !== quote + 1 &&
    ($from.depth !== quote + 3 ||
      !listTypes.includes($from.node(quote + 1).type) ||
      $from.node(quote + 2).type !== nodes.list_item ||
      $from.node(quote + 1).childCount !== 1 ||
      $from.node(quote + 2).childCount !== 1 ||
      $from.node(quote - 1).type === nodes.list_item)
  )
    return false
  const range = $from.blockRange($from, (node) => node === $from.node(quote))
  if (!range || liftTarget(range) !== quote - 1) return false
  dispatch?.(state.tr.lift(range, quote - 1).scrollIntoView())
  return true
}

function ancestor($pos: ResolvedPos, types: NodeType[]) {
  for (let depth = $pos.depth; depth > 0; depth--) {
    if (types.includes($pos.node(depth).type)) return depth
  }
  return 0
}

function touchesBlock(state: EditorState, types: NodeType[]) {
  let found = false
  state.doc.nodesBetween(state.selection.from, state.selection.to, (node) => {
    if (types.includes(node.type)) found = true
    return !found
  })
  return found
}

type ListRange = {
  depth: number
  list: Node
  start: number
  end: number
}

// A list marker belongs to the first paragraph only. A continuation or
// quote inside the item must never redirect a command to the owning row.
function isItemLead(pos: ResolvedPos, depth: number) {
  return pos.depth === depth + 2 && pos.index(depth + 1) === 0
}

function listRange(state: EditorState): ListRange | null {
  const { $from, $to, empty } = state.selection
  const depth = ancestor($from, listTypes)
  if (
    !depth ||
    !isItemLead($from, depth) ||
    !isItemLead($to, depth) ||
    depth !== ancestor($to, listTypes) ||
    $from.before(depth) !== $to.before(depth)
  )
    return null

  const list = $from.node(depth)
  const start = $from.index(depth)
  const last = $to.index(depth)
  // A selection ending at the first character of the next item excludes it.
  const endsBeforeNext = !empty && last > start && $to.parentOffset === 0
  return { depth, list, start, end: last + Number(!endsBeforeNext) }
}

function wouldDetachChildren(state: EditorState, range = listRange(state)) {
  // Outdenting a nested item moves the entire item with its descendants.
  if (
    !range ||
    state.selection.$from.node(range.depth - 1).type === nodes.list_item
  )
    return false
  for (let i = range.start; i < range.end; i++) {
    if (range.list.child(i).childCount > 1) return true
  }
  return false
}

function listSlice(
  list: Node,
  start: number,
  end: number,
  orderOffset = start,
) {
  if (start >= end) return null
  const attrs =
    list.type === nodes.ordered_list
      ? { ...list.attrs, order: list.attrs.order + orderOffset }
      : list.attrs
  return list.type.create(attrs, list.children.slice(start, end))
}

function restoreListSelection(
  tr: Transaction,
  selection: Selection,
  position: ($pos: ResolvedPos) => number,
) {
  return tr
    .setSelection(
      TextSelection.between(
        tr.doc.resolve(position(selection.$anchor)),
        tr.doc.resolve(position(selection.$head)),
      ),
    )
    .scrollIntoView()
}

type ListOrigin = {
  order: number | null
  before: Node | null
  after: Node | null
  children: readonly Node[]
}

// A cleared row can be reattached to the same list during this editing session.
// The original nodes distinguish a continuation from neighboring imported lists.
const listOrigins = new WeakMap<Node, ListOrigin>()
const outdentedOrderedItems = new WeakMap<
  Node,
  { originalOwner: Node; remainingOwner: Node; itemOffset: number }
>()

function retainListOrigin(before: Node, after: Node) {
  const origin = listOrigins.get(before)
  if (origin && before !== after) listOrigins.set(after, origin)
}

export function retainEditedListOrigin(tr: Transaction) {
  const step = tr.steps[0]
  if (
    tr.steps.length !== 1 ||
    !(step instanceof ReplaceStep) ||
    step.slice.openStart ||
    step.slice.openEnd ||
    step.slice.content.content.some((node) => !node.isInline)
  )
    return
  const from = tr.before.resolve(step.from)
  if (!from.parent.isTextblock || !from.sameParent(tr.before.resolve(step.to)))
    return
  if (listOrigins.has(from.parent)) {
    const edited = tr.doc.resolve(tr.mapping.map(from.start(), -1)).parent
    retainListOrigin(from.parent, edited)
  }
}

function continueOrderedList(
  tr: Transaction,
  position: number,
  source?: ListOrigin,
) {
  // A cleared bullet can rejoin its own siblings on Backspace, but it
  // cannot supply numbering or continuation blocks to a new ordered list.
  const origin = source?.order === null ? undefined : source
  let list = tr.doc.nodeAt(position)!
  let end = position + list.nodeSize

  if (origin?.children.length && list.childCount === 1) {
    const $end = tr.doc.resolve(end)
    const siblings = $end.parent.children.slice($end.index())
    if (origin.children.every((child, index) => siblings[index] === child)) {
      // Reclaim only the original item's still-adjacent continuation blocks.
      const size = origin.children.reduce(
        (total, child) => total + child.nodeSize,
        0,
      )
      tr.delete(end, end + size).insert(end - 2, origin.children)
      list = tr.doc.nodeAt(position)!
      end = position + list.nodeSize
    }
  }

  const previous = tr.doc.resolve(position).nodeBefore
  const next = tr.doc.resolve(end).nodeAfter
  const left = previous?.type === nodes.ordered_list ? previous : null
  const right = next?.type === nodes.ordered_list ? next : null
  const joinLeft = left && (!origin || origin.before === left)
  const joinRight =
    right &&
    (origin
      ? origin.after === right
      : !joinLeft || right.attrs.order === left.attrs.order + left.childCount)

  const order = joinLeft
    ? left.attrs.order + left.childCount
    : (origin?.order ?? (joinRight ? right.attrs.order : list.attrs.order))
  const spread = list.attrs.spread || Boolean(joinRight && right.attrs.spread)
  if (order !== list.attrs.order || spread !== list.attrs.spread) {
    tr.setNodeMarkup(position, undefined, { ...list.attrs, order, spread })
  }
  if (joinRight) tr.join(end)
  if (joinLeft) {
    tr.join(position)
    if (spread && !left.attrs.spread) {
      tr.setNodeMarkup(position - left.nodeSize, undefined, {
        ...left.attrs,
        spread: true,
      })
    }
  }
}

function listFormat(type: NodeType, task: boolean): Command {
  return (state, dispatch) => {
    const existing = listRange(state)
    if (!existing && touchesBlock(state, listTypes)) return false
    let tr = state.tr
    if (
      !existing &&
      !wrapInList(type)(state, (wrapped) => {
        tr = wrapped
      })
    )
      return false

    const { $from } = tr.selection
    const depth = existing?.depth ?? ancestor($from, listTypes)
    if (!depth) return false
    const list = $from.node(depth)
    const start = existing?.start ?? 0
    const end = existing?.end ?? list.childCount
    const position = $from.before(depth)
    const selected = list.children.slice(start, end)
    const ordered = list.type === nodes.ordered_list
    const allTasks = selected.every((item) => item.attrs.checked !== null)
    const anyTasks = selected.some((item) => item.attrs.checked !== null)
    const hasDone = selected.some((item) => item.attrs.checked === true)
    const mayUnwrap =
      existing &&
      $from.node(depth - 1).type !== nodes.list_item &&
      !wouldDetachChildren(state, existing)
    if (
      existing &&
      ((task && allTasks && !ordered && mayUnwrap) ||
        (!task && !anyTasks && type === list.type))
    ) {
      return !!mayUnwrap && removeListFormat(state, dispatch)
    }
    // A numbered task has two independent controls. Removing the task keeps
    // its number. Removing the number keeps its checkbox and completion.
    const removeTask = task && allTasks
    const removeNumber = !task && allTasks && ordered
    if (!task && hasDone && type === list.type && !removeNumber) return false
    const destination = removeNumber
      ? nodes.bullet_list
      : task && anyTasks
        ? list.type
        : type
    const checkedValue = (item: Node) => {
      if (removeTask) return null
      if (task) return item.attrs.checked ?? false
      if (removeNumber || hasDone) return item.attrs.checked
      return null
    }

    if (list.type === destination) {
      list.forEach((item, offset, index) => {
        if (index < start || index >= end) return
        const checked = checkedValue(item)
        if (checked !== item.attrs.checked)
          tr.setNodeMarkup(position + offset + 1, undefined, {
            ...item.attrs,
            checked,
          })
      })
      if (!existing && destination === nodes.ordered_list) {
        continueOrderedList(
          tr,
          position,
          listOrigins.get(state.selection.$from.parent),
        )
      } else if (existing && tr.docChanged) {
        retainListOrigin(list, tr.doc.nodeAt(position)!)
      }
    } else {
      const before = listSlice(list, 0, start)
      const after = listSlice(list, end, list.childCount, start)
      const converted = selected.map((item) =>
        item.type.create(
          { ...item.attrs, checked: checkedValue(item) },
          item.content,
        ),
      )
      const changed = destination.create(
        { spread: list.attrs.spread },
        converted,
      )
      if (list.type === nodes.ordered_list) {
        listOrigins.set(changed, {
          order: list.attrs.order + start,
          before,
          after,
          children: [],
        })
      }
      tr.replaceWith(position, position + list.nodeSize, [
        ...(before ? [before] : []),
        changed,
        ...(after ? [after] : []),
      ])
      // The replacement inserts two list boundary positions at each split.
      restoreListSelection(tr, state.selection, ($pos) => {
        const item = $pos.index(depth)
        const boundaries =
          Number(start > 0 && item >= start) +
          Number(end < list.childCount && item >= end)
        return $pos.pos + 2 * boundaries
      })
      if (destination === nodes.ordered_list) {
        const origin =
          start === 0 && end === list.childCount
            ? listOrigins.get(list)
            : undefined
        continueOrderedList(tr, position + (before?.nodeSize ?? 0), origin)
      }
    }
    if (!tr.docChanged) return false
    dispatch?.(tr.scrollIntoView())
    return true
  }
}

const wrapQuote = wrapIn(nodes.blockquote)

export function isItemQuote(pos: ResolvedPos) {
  return (
    pos.depth > 1 &&
    pos.node(-1).type === nodes.blockquote &&
    ancestor(pos, [nodes.list_item]) > 0
  )
}

// Only unwrap direct children of the same quote within a list item. In
// particular, never lift an item out of a list that is itself inside a quote.
function liftItemQuote(state: EditorState, dispatch?: Parameters<Command>[1]) {
  const { selection } = state
  const { $from, $to } = selection
  if (
    !(selection instanceof TextSelection) ||
    $from.depth !== $to.depth ||
    !isItemQuote($from) ||
    $from.before(-1) !== $to.before(-1)
  )
    return false
  // A selection ending at the next paragraph start leaves that paragraph
  // quoted, just as a list selection leaves the following row untouched.
  const end =
    !$from.sameParent($to) && !$to.parentOffset
      ? state.doc.resolve($to.before())
      : $to
  const range = $from.blockRange(end)
  if (!range || liftTarget(range) !== range.depth - 1) return false
  if (!dispatch) return true
  const parentDepth = range.depth - 1
  const tr = state.tr.lift(range, parentDepth)
  const parent = $from.node(parentDepth)
  // Markdown such as "- > text" has an empty first paragraph inserted by
  // readMarkdown. The unquoted paragraph now fills that required slot.
  if (
    parent.type === nodes.list_item &&
    parent.attrs.checked === null &&
    !parent.firstChild!.content.size &&
    $from.index(parentDepth) === 1 &&
    range.startIndex === 0 &&
    $from.parent.type === nodes.paragraph
  ) {
    const start = $from.start(parentDepth)
    tr.delete(start, start + parent.firstChild!.nodeSize)
  }
  dispatch(tr.scrollIntoView())
  return true
}

function quoteFormat(state: EditorState, dispatch?: Parameters<Command>[1]) {
  if (liftItemQuote(state, dispatch)) return true
  if (touchesBlock(state, [nodes.blockquote])) return false
  // A range that only starts or ends inside a continuation would wrap
  // its entire list, including the unselected first paragraph.
  const { $from, $to } = state.selection
  const shared = $from.sharedDepth($to.pos)
  for (const pos of [$from, $to]) {
    const item = ancestor(pos, [nodes.list_item])
    if (item > shared && pos.index(item) !== 0) return false
  }
  return wrapQuote(state, dispatch)
}

function canFormatCodeBlock(state: EditorState) {
  const { from, to } = state.selection
  let safe = true
  state.doc.nodesBetween(from, to, (node) => {
    if (!node.isTextblock) return safe
    if (
      node.children.some(
        (child) =>
          (!child.isText && child.type !== nodes.hard_break) ||
          child.marks.length > 0,
      )
    )
      safe = false
    return false
  })
  return safe
}

function codeBlockFormat(
  state: EditorState,
  dispatch?: Parameters<Command>[1],
) {
  if (!canFormatCodeBlock(state)) return false
  const { from, to } = state.selection
  const tr = state.tr.setBlockType(from, to, nodes.code_block, (node) =>
    node.type === nodes.code_block ? node.attrs : null,
  )
  if (!tr.docChanged) return false
  dispatch?.(tr.scrollIntoView())
  return true
}

export const insertDivider: Command = (state, dispatch) => {
  const { $from, empty } = state.selection
  if (
    !empty ||
    $from.depth !== 1 ||
    $from.parent.type !== nodes.paragraph ||
    $from.parentOffset !== 3 ||
    $from.parent.childCount !== 1 ||
    $from.parent.firstChild?.marks.length ||
    $from.parent.textContent !== '---'
  )
    return false
  if (dispatch) {
    const start = $from.before()
    const tr = state.tr.replaceWith(start, $from.after(), [
      nodes.horizontal_rule.create(),
      nodes.paragraph.create(),
    ])
    dispatch(
      tr.setSelection(TextSelection.create(tr.doc, start + 2)).scrollIntoView(),
    )
  }
  return true
}

export const insertHardBreak: Command = (state, dispatch) => {
  if (
    state.selection.$from.parent.type !== nodes.paragraph ||
    !(state.selection instanceof TextSelection) ||
    !state.selection.$from.sameParent(state.selection.$to)
  )
    return false
  dispatch?.(
    state.tr.replaceSelectionWith(nodes.hard_break.create()).scrollIntoView(),
  )
  return true
}

export const enterListItem: Command = (state, dispatch, view) => {
  const { $from, empty } = state.selection
  const item = ancestor($from, [nodes.list_item, nodes.blockquote])
  if (!item || $from.node(item).type !== nodes.list_item) return false
  if (
    empty &&
    $from.depth === item + 1 &&
    $from.index(item) === 0 &&
    isBlankParagraph($from.parent)
  )
    return wouldDetachChildren(state) || removeListFormat(state, dispatch)

  const checked = $from.node(item).attrs.checked
  const split = splitListItemKeepMarks(nodes.list_item, {
    checked: checked === null ? null : false,
  })
  return split(state, dispatch, view)
}

export const exitEmptyQuote: Command = (state, dispatch, view) => {
  const { $from, empty } = state.selection
  return (
    !view?.composing &&
    empty &&
    $from.depth > 1 &&
    $from.node(-1).type === nodes.blockquote &&
    isBlankParagraph($from.parent) &&
    (isItemQuote($from)
      ? liftItemQuote(state, dispatch)
      : lift(state, dispatch))
  )
}

function removeListFormat(
  state: EditorState,
  dispatch?: Parameters<Command>[1],
) {
  const { selection } = state
  if (!(selection instanceof TextSelection)) return false
  const range = listRange(state)
  if (!range) return false
  const { depth, list, start, end } = range
  const { $from } = selection
  if (!dispatch) return true

  const from = $from.before(depth)
  const ownerDepth = depth - 1
  const owner = $from.node(ownerDepth)
  const selected = list.children.slice(start, end)
  const left = listSlice(list, 0, start)
  const right = listSlice(list, end, list.childCount, start)
  const tr = state.tr
  const itemPositions: number[] = []
  const placeItems = (
    items: readonly Node[],
    index: number,
    position: number,
    unwrap = false,
  ) => {
    for (const item of items) {
      itemPositions[index++] = position - Number(unwrap)
      position += unwrap ? item.content.size : item.nodeSize
    }
  }

  if (owner.type === nodes.list_item) {
    // Lift only the chosen items. Their former siblings stay with their owner.
    const remaining = [
      ...list.children.slice(0, start),
      ...list.children.slice(end),
    ]
    const children = [...owner.children]
    const listIndex = $from.index(ownerDepth)
    const replacement = remaining.length
      ? [list.type.create(list.attrs, remaining)]
      : []
    children.splice(listIndex, 1, ...replacement)
    const spread =
      owner.attrs.spread ||
      (remaining.length > 0 &&
        list.type === nodes.ordered_list &&
        list.attrs.order !== 1 &&
        children[listIndex - 1]?.isTextblock)
    const updatedOwner = owner.type.create({ ...owner.attrs, spread }, children)
    const ownerStart = $from.before(ownerDepth)
    if (list.type === nodes.ordered_list && selected.length === 1) {
      outdentedOrderedItems.set(selected[0], {
        originalOwner: owner,
        remainingOwner: updatedOwner,
        itemOffset: $from.before(depth + 1) - ownerStart,
      })
    }
    tr.replaceWith(ownerStart, ownerStart + owner.nodeSize, [
      updatedOwner,
      ...selected,
    ])
    placeItems(list.children.slice(0, start), 0, from + 1)
    placeItems(
      list.children.slice(end),
      end,
      from + 1 + (left?.content.size ?? 0),
    )
    placeItems(selected, start, ownerStart + updatedOwner.nodeSize)
  } else {
    const blocks = selected.flatMap((item) => item.children)
    const ordered = list.type === nodes.ordered_list
    if (ordered || (left && right)) {
      selected.forEach((item, index) => {
        listOrigins.set(item.firstChild!, {
          order: ordered ? list.attrs.order + start + index : null,
          before: left,
          after: right,
          children: ordered ? item.children.slice(1) : [],
        })
      })
    }
    tr.replaceWith(from, from + list.nodeSize, [
      ...(left ? [left] : []),
      ...blocks,
      ...(right ? [right] : []),
    ])
    const middle = from + (left?.nodeSize ?? 0)
    const size = selected.reduce((total, item) => total + item.content.size, 0)
    placeItems(list.children.slice(0, start), 0, from + 1)
    placeItems(selected, start, middle, true)
    placeItems(list.children.slice(end), end, middle + size + 1)
  }
  dispatch(
    restoreListSelection(
      tr,
      selection,
      ($pos) =>
        itemPositions[$pos.index(depth)] + $pos.pos - $pos.before(depth + 1),
    ),
  )
  return true
}

export function listBackspace({ allowNumberedSplit = false } = {}): Command {
  return (state, dispatch, view) => {
    const { selection } = state
    const { $from, empty } = selection
    if (
      view?.composing ||
      !(selection instanceof TextSelection) ||
      !empty ||
      $from.depth < 3 ||
      $from.parentOffset !== 0 ||
      $from.index(-1) !== 0 ||
      $from.node(-1).type !== nodes.list_item
    )
      return false
    // Only the manual-save visual editor supports removing a number, editing
    // the draft and reattaching its children before the document is saved.
    if (
      wouldDetachChildren(state) &&
      !(
        allowNumberedSplit &&
        $from.node(-2).type === nodes.ordered_list &&
        $from.node(-1).attrs.checked === null &&
        !isBlankParagraph($from.parent)
      )
    )
      return true
    return removeListFormat(state, dispatch)
  }
}

function rejoinsOriginalList($cursor: ResolvedPos): boolean {
  const split = listOrigins.get($cursor.parent)
  if (!split?.before || !split.after) return false
  return (
    $cursor.doc.resolve($cursor.before()).nodeBefore === split.before &&
    $cursor.doc.resolve($cursor.after()).nodeAfter === split.after
  )
}

function isBlankParagraph(node: Node) {
  return (
    node.type === nodes.paragraph &&
    node.children.every((child) => child.isText && !child.text?.trim())
  )
}

export const removeEmptyParagraph: Command = (state, dispatch, view) => {
  const { selection } = state
  if (view?.composing || !(selection instanceof TextSelection)) return false
  const { $cursor } = selection
  if (!$cursor || !isBlankParagraph($cursor.parent)) return false

  const index = $cursor.index(-1)
  if (!$cursor.node(-1).canReplace(index, index + 1)) return false
  if (dispatch) {
    // Remove the blank row itself. A generic join can pull it into the
    // previous list and create an empty continuation Markdown cannot retain.
    const from = $cursor.before()
    const tr = state.tr.delete(from, $cursor.after())
    if (rejoinsOriginalList($cursor)) tr.join(from)
    const boundary = tr.doc.resolve(tr.mapping.map(from, -1))
    const caret =
      Selection.findFrom(boundary, -1, true) ??
      Selection.findFrom(boundary, 1, true) ??
      Selection.near(boundary)
    dispatch(tr.setSelection(caret).scrollIntoView())
  }
  return true
}

export const joinParagraphAfterList: Command = (state, dispatch, view) => {
  const { selection } = state
  if (view?.composing || !(selection instanceof TextSelection)) return false
  const { $cursor } = selection
  if (
    !$cursor ||
    $cursor.parentOffset ||
    $cursor.parent.type !== nodes.paragraph
  )
    return false
  const previous = state.doc.resolve($cursor.before()).nodeBefore
  if (!previous || !listTypes.includes(previous.type)) return false
  let last = previous.lastChild
  while (last && !last.isTextblock) last = last.lastChild
  if (last?.type !== nodes.paragraph) return false
  return joinTextblockBackward(
    state,
    dispatch &&
      ((tr) => {
        if (rejoinsOriginalList($cursor))
          tr.join(tr.mapping.map($cursor.after(), -1))
        dispatch(tr)
      }),
    view,
  )
}

const sinkVisualListItem = sinkListItem(nodes.list_item)

function restoreIndentedItem(
  state: EditorState,
  range: ListRange,
  dispatch?: Parameters<Command>[1],
) {
  if (range.end !== range.start + 1) return false
  const item = range.list.child(range.start)
  const origin = outdentedOrderedItems.get(item)
  if (!origin) return false

  const { selection } = state
  const itemStart = selection.$from.before(range.depth + 1)
  if (
    selection.to >= itemStart + item.nodeSize ||
    state.doc.resolve(itemStart).nodeBefore !== origin.remainingOwner
  )
    return false
  if (dispatch) {
    const ownerStart = itemStart - origin.remainingOwner.nodeSize
    const tr = state.tr.replaceWith(
      ownerStart,
      itemStart + item.nodeSize,
      origin.originalOwner,
    )
    dispatch(
      restoreListSelection(
        tr,
        selection,
        ($pos) => ownerStart + origin.itemOffset + $pos.pos - itemStart,
      ),
    )
  }
  return true
}

export function changeListIndent(outdent: boolean): Command {
  return (state, dispatch, view) => {
    const { $from } = state.selection
    if (view?.composing || isInTable(state) || !ancestor($from, listTypes))
      return false
    const range = listRange(state)
    if (range && outdent && !wouldDetachChildren(state, range))
      removeListFormat(state, dispatch)
    if (range && !outdent && !restoreIndentedItem(state, range, dispatch)) {
      const { $to, from, anchor } = state.selection
      let selected = state
      if ($to.index(range.depth) === range.end) {
        const boundary = state.doc.resolve($to.before(range.depth + 1))
        const end = Selection.findFrom(boundary, -1, true)
        if (end) {
          const forward = anchor === from
          selected = state.apply(
            state.tr.setSelection(
              TextSelection.create(
                state.doc,
                forward ? from : end.from,
                forward ? end.from : from,
              ),
            ),
          )
        }
      }
      sinkVisualListItem(selected, dispatch, view)
    }
    // If there is no valid parent item, keep the caret in the editor.
    return true
  }
}

export function changeCodeIndent(outdent: boolean): Command {
  return (state, dispatch, view) => {
    const { $from, $to, empty } = state.selection
    if (
      view?.composing ||
      !$from.sameParent($to) ||
      $from.parent.type !== nodes.code_block
    )
      return false
    if (!dispatch) return true

    const text = $from.parent.textContent
    let line = text.slice(0, $from.parentOffset).lastIndexOf('\n') + 1
    const end = $to.parentOffset - Number(!empty)
    const start = $from.start()
    const tr = state.tr
    while (line <= end) {
      const pos = tr.mapping.map(start + line)
      if (outdent) {
        const indent = /^(?:\t| {1,4})/.exec(text.slice(line))?.[0]
        if (indent) tr.delete(pos, pos + indent.length)
      } else {
        tr.insert(pos, visualSchema.text('\t'))
      }
      const next = text.indexOf('\n', line)
      if (next < 0) break
      line = next + 1
    }
    if (tr.docChanged) dispatch(tr.scrollIntoView())
    return true
  }
}

export function isVisualActionAvailable(
  state: EditorState,
  action: VisualAction,
) {
  if (action === 'link') {
    const { $from, $to } = state.selection
    return (
      $from.sameParent($to) &&
      $from.parent.isTextblock &&
      $from.parent.type.allowsMarkType(marks.link)
    )
  }
  if (action === 'image' || action === 'attachment') {
    const { $from, $to } = state.selection
    return (
      $from.sameParent($to) &&
      $from.parent.isTextblock &&
      !$from.parent.type.spec.code
    )
  }
  if (
    isInTable(state) &&
    [
      'quote',
      'heading1',
      'heading2',
      'heading3',
      'heading4',
      'heading5',
      'heading6',
      'bulletList',
      'orderedList',
      'taskList',
      'codeBlock',
    ].includes(action)
  ) {
    return false
  }
  return actions[action]?.(state) ?? false
}
