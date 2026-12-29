import type { Mark, ResolvedPos } from 'prosemirror-model'
import type { EditorState } from 'prosemirror-state'
import { visualSchema } from './model'
import { formatMarks, type VisualAction } from './visualCommands'

const { nodes, marks } = visualSchema
const headings = [
  'heading1',
  'heading2',
  'heading3',
  'heading4',
  'heading5',
  'heading6',
] as const
const tracked = { ...formatMarks, link: marks.link }
type Inline = keyof typeof tracked
const inlineKeys = Object.keys(tracked) as Inline[]
type Pressed = Record<Inline, boolean | 'mixed'>

export function blockAt(pos: ResolvedPos) {
  for (let depth = pos.depth; depth > 0; depth--) {
    const node = pos.node(depth)
    if (node.type === nodes.heading) return headings[node.attrs.level - 1]
    if (node.type === nodes.code_block) return 'codeBlock'
    if (node.type === nodes.blockquote) return 'quote'
    if (node.type === nodes.table) return 'table'
    if (node.type === nodes.list_item) {
      if (pos.index(depth) !== 0) return 'paragraph'
      if (node.attrs.checked !== null) return 'taskList'
      return pos.node(depth - 1).type === nodes.ordered_list
        ? 'orderedList'
        : 'bulletList'
    }
  }
  return pos.parent.isTextblock ? 'paragraph' : null
}

// The compact block label reports the closest format. A line menu must also
// show independently removable layers, e.g. a checked row in a quoted list.
export function activeLineFormats(pos: ResolvedPos): VisualAction[] {
  const current = blockAt(pos)
  if (!current) return []
  const active: VisualAction[] = [current]
  if (current === 'taskList' && pos.node(-2).type === nodes.ordered_list)
    active.push('orderedList')
  for (let depth = pos.depth - 1; depth > 0; depth--) {
    const type = pos.node(depth).type
    if (type === nodes.list_item && pos.index(depth) !== 0) break
    if (type === nodes.blockquote) {
      if (current !== 'quote') active.push('quote')
      break
    }
  }
  return active
}

export function visualFormatState({
  doc,
  selection,
  storedMarks,
}: EditorState): {
  block: ReturnType<typeof blockAt> | 'mixed'
  pressed: Pressed
  hasSelection: boolean
} {
  const { $from, $to } = selection
  let block: ReturnType<typeof blockAt> | 'mixed' = blockAt($from)
  const pressed: Pressed = {
    bold: false,
    italic: false,
    underline: false,
    strikethrough: false,
    inlineCode: false,
    link: false,
  }
  let hasText = false
  function include(styles: readonly Mark[]) {
    for (const key of inlineKeys) {
      const enabled = !!tracked[key].isInSet(styles)
      pressed[key] = hasText && pressed[key] !== enabled ? 'mixed' : enabled
    }
    hasText = true
  }
  if (selection.empty) {
    include(storedMarks ?? $from.marks())
    return { block, pressed, hasSelection: false }
  }

  // A rectangular selection has a separate range for each cell. The stretch
  // between its first and last positions can contain unselected columns.
  const multiple = !$from.sameParent($to)
  for (const range of selection.ranges) {
    const start = range.$from.pos,
      end = range.$to.pos
    doc.nodesBetween(start, end, (node, pos) => {
      if (multiple && node.isTextblock && block !== 'mixed' && pos + 1 < end) {
        const current = blockAt(doc.resolve(pos + 1))
        block = block && current !== block ? 'mixed' : current
      }
      if (
        node.isText &&
        node
          .textBetween(
            Math.max(0, start - pos),
            Math.min(node.nodeSize, end - pos),
          )
          .trim()
      ) {
        include(node.marks)
      }
    })
  }
  return { block, pressed, hasSelection: hasText }
}
