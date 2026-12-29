import type { Mark, ResolvedPos } from 'prosemirror-model'
import type { EditorState } from 'prosemirror-state'
import { visualSchema } from './model'
import { formatMarks } from './visualCommands'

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
