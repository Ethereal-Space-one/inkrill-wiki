import { type EditorState, TextSelection } from 'prosemirror-state'
import { visualSchema } from './model'
import {
  slashFormats,
  isVisualActionAvailable,
  type VisualAction,
} from './visualCommands'
const { marks, nodes } = visualSchema
export type SlashQuery = { from: number; to: number; query: string }
export function readSlash(state: EditorState): SlashQuery | null {
  const selection = state.selection
  if (!(selection instanceof TextSelection) || !selection.empty) return null
  const { $from } = selection
  if (
    $from.parent.type !== nodes.paragraph ||
    $from
      .marks()
      .some((mark) => mark.type === marks.code || mark.type === marks.link)
  )
    return null
  const match = /^\/([\p{L}\p{N}][\p{L}\p{N}\p{M} -]{0,23})?$/u.exec(
    $from.parent.textBetween(0, $from.parentOffset, '', '\ufffc'),
  )
  return match
    ? { from: $from.start(), to: $from.pos, query: match[1] ?? '' }
    : null
}

export function matchingFormats(
  state: EditorState,
  query: string,
  label: (action: VisualAction) => string,
) {
  const fold = (value: string) =>
    value
      .toLowerCase()
      .normalize('NFD')
      .replace(/\p{Diacritic}/gu, '')
  const term = fold(query.trim())
  const formats: readonly VisualAction[] = term
    ? [...slashFormats, 'heading4', 'heading5', 'heading6']
    : slashFormats
  return formats.filter(
    (action) =>
      (action === 'paragraph' || isVisualActionAvailable(state, action)) &&
      [label(action), action, action.replace(/^heading/, 'h')].some((text) =>
        fold(text).includes(term),
      ),
  )
}
