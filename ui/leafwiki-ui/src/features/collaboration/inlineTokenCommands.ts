import type { Node } from 'prosemirror-model'
import { TextSelection, type EditorState } from 'prosemirror-state'
import {
  isTokenDate,
  parseInlineToken,
  tokenColors,
  type InlineToken,
  type TokenKind,
} from './inlineTokenSyntax'

export const maxStatusLength = 40
export type TokenInput =
  | { kind: 'emoji'; text: string }
  | { kind: 'date'; date: string }
  | (Extract<InlineToken, { kind: 'status' }> & { text: string })

export function validStatusLabel(text: string) {
  return (
    !!text.trim() && text.length <= maxStatusLength && !/[\r\n\t]/.test(text)
  )
}

// One link may be split by bold, colour or collaboration decorations.
// Editing one of its pieces must never orphan the rest of the label.
export function tokenRange(doc: Node, pos: number) {
  if (pos < 0 || pos > doc.content.size) return
  const at = doc.resolve(pos)
  const parent = at.parent
  if (!parent.isTextblock) return
  const { node, offset, index } = parent.childAfter(at.parentOffset)
  if (!node?.isText) return
  const link = doc.type.schema.marks.link.isInSet(node.marks)
  if (!link || link.attrs.title) return
  const token = parseInlineToken(link.attrs.href)
  if (!token) return
  let from = at.start() + offset
  let to = from + node.nodeSize
  for (let i = index - 1; i >= 0; i--) {
    const sibling = parent.child(i)
    if (!sibling.isText || !link.isInSet(sibling.marks)) break
    from -= sibling.nodeSize
  }
  for (let i = index + 1; i < parent.childCount; i++) {
    const sibling = parent.child(i)
    if (!sibling.isText || !link.isInSet(sibling.marks)) break
    to += sibling.nodeSize
  }
  return { from, to, token }
}

export function tokenTarget(state: EditorState, kind: TokenKind) {
  const { doc, selection, schema } = state
  const { $from, $to, from, to, empty } = selection
  if (
    !(selection instanceof TextSelection) ||
    !$from.sameParent($to) ||
    !$from.parent.isTextblock ||
    $from.parent.type.spec.code
  )
    return
  const { link, code } = schema.marks
  if (kind !== 'emoji' && !$from.parent.type.allowsMarkType(link)) return
  const existing = tokenRange(doc, from)
  if (
    existing &&
    (empty
      ? from > existing.from
      : from === existing.from && to === existing.to)
  ) {
    if (existing.token.kind !== kind) return
    return { ...existing, text: doc.textBetween(existing.from, existing.to) }
  }
  if (empty) {
    const marks = state.storedMarks ?? $from.marks()
    if (link.isInSet(marks) || code.isInSet(marks)) return
    return { from, to, text: '', token: undefined }
  }
  if (to - from > maxStatusLength || kind === 'emoji') return
  let plain = true
  doc.nodesBetween(from, to, (child) => {
    if (
      child.isInline &&
      (!child.isText || link.isInSet(child.marks) || code.isInSet(child.marks))
    )
      plain = false
  })
  const text = doc.textBetween(from, to)
  if (
    !plain ||
    (kind === 'date'
      ? !isTokenDate(text)
      : !validStatusLabel(text) || text.trim() !== text)
  )
    return
  return { from, to, text, token: undefined }
}

export function canInsertToken(state: EditorState, kind: TokenKind) {
  return !!tokenTarget(state, kind)
}

export function prepareInlineToken(state: EditorState, input: TokenInput) {
  const target = tokenTarget(state, input.kind)
  if (!target) return
  const { from, to } = target
  const { schema, doc, tr } = state
  const link = schema.marks.link
  if (input.kind === 'date' && !isTokenDate(input.date)) return
  if (
    input.kind === 'status' &&
    (!validStatusLabel(input.text) || !tokenColors.includes(input.color))
  )
    return
  if (input.kind === 'emoji' && !input.text) return
  const text = input.kind === 'date' ? input.date : input.text.trim()
  if (!text) return
  const href =
    input.kind === 'date'
      ? '#inkrill-date-' + input.date
      : input.kind === 'status'
        ? '#inkrill-status-' + input.color
        : null
  const badge = href ? link.create({ href }) : undefined
  const start = doc.resolve(from)
  const end = doc.resolve(to)
  // Adjacent badges with identical metadata would otherwise merge into a
  // single Markdown link. Keep them independently editable after a reload.
  const leading = !!(
    badge &&
    start.nodeBefore &&
    badge.isInSet(start.nodeBefore.marks)
  )
  const trailing = !!(
    badge &&
    end.nodeAfter &&
    badge.isInSet(end.nodeAfter.marks)
  )
  if (text === target.text && badge) {
    tr.addMark(from, to, badge)
  } else {
    const previous =
      from === to
        ? (state.storedMarks ?? start.marks())
        : (start.marksAcross(end) ?? [])
    const base = link.removeFromSet(previous)
    tr.replaceWith(
      from,
      to,
      schema.text(text, badge ? badge.addToSet(base) : base),
    )
  }
  const after = from + text.length
  if (trailing) tr.insert(after, schema.text(' '))
  if (leading) tr.insert(from, schema.text(' '))
  const caret = after + Number(leading) + Number(trailing)
  // This replaces both the label and the fragment. Plain text typing would
  // intentionally restore the previous link, leaving a stale date or colour.
  return tr
    .setMeta('uiEvent', 'inkrill-token')
    .setMeta('liveBlockEdit', true)
    .setSelection(TextSelection.create(tr.doc, caret))
    .scrollIntoView()
}

export function removeInlineToken(state: EditorState, kind: TokenKind) {
  const target = tokenTarget(state, kind)
  if (!target?.token) return
  const tr = state.tr.removeMark(
    target.from,
    target.to,
    state.schema.marks.link,
  )
  return tr
    .setMeta('liveBlockEdit', true)
    .setSelection(TextSelection.create(tr.doc, target.to))
    .scrollIntoView()
}
