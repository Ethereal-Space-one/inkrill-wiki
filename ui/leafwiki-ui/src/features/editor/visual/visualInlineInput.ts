import { fromMarkdown } from 'mdast-util-from-markdown'
import { isHistoryTransaction } from 'prosemirror-history'
import type { Mark, Node } from 'prosemirror-model'
import {
  TextSelection,
  type EditorState,
  type Transaction,
} from 'prosemirror-state'
import { ReplaceStep } from 'prosemirror-transform'
import { visualSchema } from './model'

const { marks } = visualSchema

export function sharedInlineMarks(doc: Node, from: number, to: number) {
  let common: readonly Mark[] | undefined
  if (from !== to) {
    doc.nodesBetween(from, to, (node) => {
      if (!node.isInline) return
      common = common
        ? common.filter((mark) => mark.isInSet(node.marks))
        : node.marks
    })
  }
  return common ?? []
}

// Retyping an entire address goes through incomplete values such as
// "https:" or "a@example.". Keep that intent only for this typing run.
// ProseMirror clears stored marks when the selection moves.
const pendingAddress = new WeakSet<readonly Mark[]>()

// The reader and writer treat an address displayed as itself as an autolink.
// Follow edits inside that run, never an ordinary link label or a reference.
function updateAddress(state: EditorState, tr: Transaction, step: ReplaceStep) {
  const { from, to } = step
  const $from = state.doc.resolve(from)
  const continuing =
    from === to && state.storedMarks && marks.link.isInSet(state.storedMarks)
  const run = continuing
    ? $from.parent.childBefore($from.parentOffset)
    : $from.parent.childAfter($from.parentOffset)
  const node = run.node
  if (!node?.isText) return
  const start = $from.start() + run.offset
  const end = start + node.nodeSize
  if (to > end || (from === to && from === start)) return
  const link = marks.link.isInSet(node.marks)
  if (
    !link ||
    link.attrs.title ||
    link.attrs.reference ||
    (continuing && !continuing.eq(link))
  )
    return
  const { href } = link.attrs
  if (
    href !== node.text &&
    href !== 'mailto:' + node.text &&
    !(continuing && state.storedMarks && pendingAddress.has(state.storedMarks))
  )
    return
  if (!/^(?:https?:\/\/|mailto:)/i.test(href)) return
  const nextEnd = end + step.slice.size - (to - from)
  const text = tr.doc.textBetween(start, nextEnd)
  // Let the Markdown grammar decide whether the new address is complete.
  if (text && !/[\s<>]/.test(text)) {
    const block = fromMarkdown('<' + text + '>').children[0]
    const target = block?.type === 'paragraph' && block.children[0]
    if (
      target &&
      target.type === 'link' &&
      /^(?:https?:\/\/|mailto:)/i.test(target.url)
    ) {
      if (target.url !== href)
        tr.addMark(start, nextEnd, marks.link.create({ href: target.url }))
      return
    }
  }
  return true
}

// Non-inclusive marks should stop at an idle caret, but replacing marked text
// through the final character should retain the mark for this typing run.
export function preserveInlineInput(state: EditorState, tr: Transaction) {
  const [step] = tr.steps
  if (
    !(step instanceof ReplaceStep) ||
    tr.steps.length !== 1 ||
    step.slice.openStart ||
    step.slice.openEnd ||
    step.slice.content.childCount > 1 ||
    (step.slice.size && !step.slice.content.firstChild?.isText) ||
    isHistoryTransaction(tr) ||
    (tr.getMeta('uiEvent') &&
      !(tr.getMeta('paste') && !step.slice.content.firstChild?.marks.length))
  )
    return
  const { from, to } = step
  const $from = state.doc.resolve(from)
  const $to = state.doc.resolve(to)
  if (!$from.sameParent($to)) return
  const end = from + step.slice.size
  const styles = (
    from === to ? state.storedMarks : sharedInlineMarks(state.doc, from, to)
  )?.filter((mark) => mark.type === marks.link || mark.type === marks.highlight)
  const value = step.slice.content.firstChild?.text
  // A space at a non-inclusive edge leaves the just-replaced mark.
  if (from === to && styles?.length && value && /^\s/.test(value)) {
    for (const mark of styles) tr.removeMark(from, end, mark)
    return
  }
  if (value) {
    for (const mark of styles ?? []) {
      if (mark.type === marks.highlight && value.trim() !== value) {
        // A marker cannot begin or end with whitespace. Keep boundary
        // spaces as ordinary text and preserve spaces inside the run.
        const left = mark.isInSet($from.nodeBefore?.marks ?? [])
          ? from
          : end - value.trimStart().length
        const right = mark.isInSet($to.nodeAfter?.marks ?? [])
          ? end
          : from + value.trimEnd().length
        tr.removeMark(from, end, mark)
        if (left < right) tr.addMark(left, right, mark)
      } else tr.addMark(from, end, mark)
    }
  }
  const incomplete = updateAddress(state, tr, step)
  // Correcting the end of a link or highlight with Backspace should not
  // terminate an active replacement. An idle caret has no such stored marks.
  const correcting =
    !step.slice.size &&
    state.selection.empty &&
    state.selection.from === to &&
    styles?.some(
      (mark) =>
        mark.isInSet(state.storedMarks ?? []) &&
        mark.isInSet($from.nodeBefore?.marks ?? []),
    )
  if (
    (step.slice.size || correcting) &&
    tr.selection.empty &&
    tr.selection.from === end &&
    styles?.length
  ) {
    const run = tr.selection.$from.nodeBefore
    if (run) tr.ensureMarks(run.marks)
    if (incomplete && tr.storedMarks) pendingAddress.add(tr.storedMarks)
  }
}

// The browser can rebuild the whole anchor or highlight as plain text during
// composition. Accept that discrepancy only inside the edited text block and
// only for these two marks. Other content and formatting must still match.
function withoutEdgeMarks(tr: Transaction, pos: number) {
  const point = tr.doc.resolve(pos)
  if (!point.parent.isTextblock) return tr.doc
  return tr
    .removeMark(point.start(), point.end(), marks.link)
    .removeMark(point.start(), point.end(), marks.highlight).doc
}

// The editor may publish the final range after compositionstart, then
// collapse it before the first DOM replacement. Keep the last real range.
export function compositionBaseline(start: EditorState, previous: EditorState) {
  if (previous.doc !== start.doc) return start
  return !start.selection.empty && previous.selection.empty ? start : previous
}

// ProseMirror reads the last native mutation after compositionend. If another
// candidate starts before the timer fires, settle the first one separately.
export function deferCompositionEnd(finish: (cancelled: boolean) => void) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let pending: boolean | undefined
  function clear() {
    clearTimeout(timer)
    pending = undefined
  }
  function flush() {
    if (pending === undefined) return
    const cancelled = pending
    clear()
    finish(cancelled)
  }
  return {
    schedule(event: CompositionEvent) {
      clear()
      pending = event.data === ''
      timer = setTimeout(flush, 0)
    },
    beforeInput(event: InputEvent) {
      // A new ordinary input (including a soft keyboard) owns a separate edit.
      if (!event.isComposing && !event.inputType?.includes('Composition'))
        flush()
    },
    flush,
    clear,
  }
}

// Let the browser own its composing DOM, then replay the final insertion as
// one edit so undo restores both the text and its original formatting.
export function finishInlineInput(
  previous: EditorState,
  current: EditorState,
  cancelled = false,
) {
  const { from, to, $from, $to, empty } = previous.selection
  // A cancelled replacement can unwrap the rest of a link or leave part of
  // the candidate behind. Discard the entire provisional edit and its history.
  if (cancelled && !empty && previous.selection instanceof TextSelection)
    return previous
  const active = previous.storedMarks ?? $from.marks()
  if (
    !$from.sameParent($to) ||
    (empty &&
      !marks.link.isInSet(active) &&
      !marks.highlight.isInSet(active)) ||
    !current.selection.empty ||
    previous.doc.eq(current.doc)
  )
    return current
  const end = current.selection.from
  if (
    end <= from ||
    end !== to + current.doc.content.size - previous.doc.content.size
  )
    return current
  const slice = current.doc.slice(from, end)
  const text = slice.content.firstChild?.text
  if (slice.content.childCount !== 1 || !text) return current
  const tr = empty
    ? previous.tr.insertText(text)
    : previous.tr.replaceSelection(slice)
  preserveInlineInput(previous, tr)
  const next = previous.apply(tr)
  if (next.doc.eq(current.doc)) return tr.storedMarks ? next : current
  return withoutEdgeMarks(next.tr, from).eq(withoutEdgeMarks(current.tr, from))
    ? next
    : current
}
