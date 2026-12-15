import { fromMarkdown } from 'mdast-util-from-markdown'
import { isHistoryTransaction } from 'prosemirror-history'
import type { Mark, Node } from 'prosemirror-model'
import type { EditorState, Transaction } from 'prosemirror-state'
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
  if (
    step.slice.size &&
    tr.selection.empty &&
    tr.selection.from === end &&
    styles?.length
  ) {
    const run = tr.selection.$from.nodeBefore
    if (run) tr.ensureMarks(run.marks)
    if (incomplete && tr.storedMarks) pendingAddress.add(tr.storedMarks)
  }
}

// Let the browser own its composing DOM. Reapply the final text as one edit
// only if it accounts for the entire change, including the surrounding nodes.
// This also keeps the restored marks in the same history entry as the text.
export function finishInlineInput(previous: EditorState, current: EditorState) {
  const { from, to, $from, $to } = previous.selection
  if (
    !$from.sameParent($to) ||
    (previous.selection.empty && !marks.link.isInSet($from.marks())) ||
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
  if (slice.content.childCount !== 1 || !slice.content.firstChild?.isText)
    return current
  const tr = previous.tr.replaceSelection(slice)
  if (!tr.doc.eq(current.doc)) return current
  preserveInlineInput(previous, tr)
  return tr.doc.eq(current.doc) ? current : previous.apply(tr)
}
