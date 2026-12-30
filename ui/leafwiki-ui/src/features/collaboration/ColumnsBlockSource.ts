import { readVisualDraft, visualSchema } from '../editor/visual/model'
import { isProtected } from './protectedMarkdown'

export type ColumnsBlockValue = {
  kind: 'columns'
  columns: 2 | 3
  cards: string[]
}

// The column count is independent of the number of cards. A reader with
// no knowledge of the layout can still read all Markdown in document order.
const marker = '<!-- inkrill:card -->'
const separator = '\n\n' + marker + '\n\n'
const opening = /^:::inkrill-columns ([23])\n\n/
const closing = '\n\n:::'

function validCard(card: string) {
  if (!card.trim() || card.includes(marker) || /\r|^[ \t]*:::/m.test(card))
    return false
  // A missing closing fence could swallow the separator and the next card.
  // Require a following block to survive the same parser as the editor.
  const { doc } = readVisualDraft(card + '\n\n---')
  return (
    doc.lastChild?.type === visualSchema.nodes.horizontal_rule &&
    !doc.children.some(isProtected)
  )
}

export function writeColumnsBlock(value: ColumnsBlockValue) {
  if (
    value.kind !== 'columns' ||
    (value.columns !== 2 && value.columns !== 3) ||
    value.cards.length < value.columns
  )
    return
  try {
    if (!value.cards.every(validCard)) return
  } catch {
    return
  }
  return (
    ':::inkrill-columns ' +
    value.columns +
    '\n\n' +
    value.cards.join(separator) +
    closing
  )
}

export function readColumnsBlock(
  source: string,
): ColumnsBlockValue | undefined {
  const match = opening.exec(source)
  if (!match || !source.endsWith(closing)) return
  const value: ColumnsBlockValue = {
    kind: 'columns',
    columns: match[1] === '2' ? 2 : 3,
    cards: source.slice(match[0].length, -closing.length).split(separator),
  }
  return writeColumnsBlock(value) === source ? value : undefined
}
