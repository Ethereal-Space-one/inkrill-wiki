import {
  AllSelection,
  TextSelection,
  type Command,
  type EditorState,
} from 'prosemirror-state'
import { visualSchema } from './model'

export type ParagraphAlignment = 'left' | 'center' | 'right'

// Structural commands must never align a subset of a mixed selection or
// treat a table cell's paragraph as the column alignment control.
function paragraphs({ doc, selection }: EditorState) {
  if (!(
    selection instanceof TextSelection || selection instanceof AllSelection
  ))
    return []
  const { from, to, $to, empty } = selection
  const positions: { pos: number; current: ParagraphAlignment | null }[] = []
  const end = !empty && $to.depth === 1 && $to.parentOffset === 0 ? to - 1 : to
  let valid = true
  doc.nodesBetween(from, end, (node, pos) => {
    if (
      node.type === visualSchema.nodes.paragraph ||
      node.type === visualSchema.nodes.heading
    )
      positions.push({ pos, current: node.attrs.align })
    else valid = false
    return false
  })
  return valid ? positions : []
}

export function canAlign(state: EditorState) {
  return paragraphs(state).length > 0
}

export function readAlignment(state: EditorState): ParagraphAlignment | null {
  const positions = paragraphs(state)
  if (!positions.length) return null
  const first = positions[0].current
  return positions.every(({ current }) => current === first)
    ? (first ?? 'left')
    : null
}

export function alignParagraphs(value: ParagraphAlignment): Command {
  return (state, dispatch) => {
    if (value !== 'left' && value !== 'center' && value !== 'right')
      return false
    const align = value === 'left' ? null : value
    const changed = paragraphs(state).filter(({ current }) => current !== align)
    if (!changed.length) return false
    if (!dispatch) return true
    const tr = state.tr
    for (const { pos } of changed) tr.setNodeAttribute(pos, 'align', align)
    if (state.storedMarks) tr.setStoredMarks(state.storedMarks)
    dispatch(tr.scrollIntoView())
    return true
  }
}
