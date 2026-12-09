import { normalizeTextColor } from '@/lib/markdownTextColor'
import type { Mark } from 'prosemirror-model'
import { TextSelection, type EditorState } from 'prosemirror-state'
import { visualSchema } from './model'

function colorMark(marks: readonly Mark[]) {
  return visualSchema.marks.text_color.isInSet(marks)
}

function eligibleCaret(state: EditorState) {
  const { selection } = state
  return (
    selection instanceof TextSelection &&
    selection.empty &&
    selection.$from.parent.isTextblock &&
    selection.$from.parent.type.allowsMarkType(visualSchema.marks.text_color)
  )
}

function caretMarks(state: EditorState) {
  return state.storedMarks ?? state.selection.$from.marks()
}

function selectedTextRanges(state: EditorState) {
  const { doc, selection } = state
  const ranges: { from: number; to: number; mark: Mark | undefined }[] = []
  for (const { $from, $to } of selection.ranges) {
    doc.nodesBetween($from.pos, $to.pos, (node, pos, parent) => {
      if (
        !node.isText ||
        !parent?.type.allowsMarkType(visualSchema.marks.text_color)
      )
        return

      ranges.push({
        from: Math.max(pos, $from.pos),
        to: Math.min(pos + node.nodeSize, $to.pos),
        mark: colorMark(node.marks),
      })
    })
  }
  return ranges
}

export function canApplyVisualTextColor(state: EditorState) {
  return state.selection.empty
    ? eligibleCaret(state)
    : selectedTextRanges(state).length > 0
}

export function readVisualTextColor(state: EditorState): string | null {
  if (state.selection.empty)
    return eligibleCaret(state)
      ? (colorMark(caretMarks(state))?.attrs.color ?? null)
      : null

  const ranges = selectedTextRanges(state)
  const color = ranges[0]?.mark?.attrs.color
  return color && ranges.every(({ mark }) => mark?.attrs.color === color)
    ? color
    : null
}

export function prepareVisualTextColor(
  state: EditorState,
  requested: string | null,
) {
  const color = requested === null ? null : normalizeTextColor(requested)
  if (requested !== null && color === null) return null

  const type = visualSchema.marks.text_color
  const next = color ? type.create({ color }) : null
  if (state.selection.empty) {
    if (
      !eligibleCaret(state) ||
      (colorMark(caretMarks(state))?.attrs.color ?? null) === color
    )
      return null
    return next ? state.tr.addStoredMark(next) : state.tr.removeStoredMark(type)
  }

  const tr = state.tr
  for (const { from, to, mark } of selectedTextRanges(state)) {
    if ((mark?.attrs.color ?? null) === color) continue
    // Record the old mark removal so Undo can restore its exact color.
    if (mark) tr.removeMark(from, to, mark)
    if (next) tr.addMark(from, to, next)
  }
  return tr.docChanged ? tr : null
}
