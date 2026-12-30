import {
  baseKeymap,
  chainCommands,
  newlineInCode,
  exitCode,
} from 'prosemirror-commands'
import { closeHistory } from 'prosemirror-history'
import { deleteCellSelection, goToNextCell } from 'prosemirror-tables'
import {
  listBackspace,
  changeCodeIndent,
  changeListIndent,
  enterListItem,
  exitEmptyQuote,
  insertDivider,
  insertHardBreak,
  joinParagraphAfterList,
  removeEmptyParagraph,
} from '../editor/visual/visualCommands'
import type { Node } from 'prosemirror-model'
import {
  TextSelection,
  type Command,
  type EditorState,
  type Transaction,
} from 'prosemirror-state'
import { visualSchema } from '../editor/visual/model'

const { nodes } = visualSchema

// Without a boundary, a fast Enter followed by typing can be undone
// together with the entire preceding paragraph.
function separateEdit(...commands: Command[]): Command {
  const command = chainCommands(...commands)
  return (state, dispatch, view) =>
    command(
      state,
      dispatch &&
        ((tr) =>
          dispatch(tr.docChanged ? tr.setMeta('liveBlockEdit', true) : tr)),
      view,
    )
}

export function typingKeys(inline: boolean) {
  return {
    Enter: separateEdit(
      ...(inline ? [insertDivider, startCodeFence] : []),
      exitEmptyQuote,
      enterListItem,
      goToNextCell(1),
      baseKeymap.Enter,
    ),
    'Mod-Enter': separateEdit(exitCode),
    'Shift-Enter': separateEdit(newlineInCode, insertHardBreak),
    Delete: separateEdit(deleteCellSelection),
    Backspace: separateEdit(
      deleteCellSelection,
      clearEmptyBlock,
      listBackspace(),
      removeEmptyParagraph,
      joinParagraphAfterList,
    ),
    Tab: separateEdit(
      goToNextCell(1),
      changeCodeIndent(false),
      changeListIndent(false),
    ),
    'Shift-Tab': separateEdit(
      goToNextCell(-1),
      changeCodeIndent(true),
      changeListIndent(true),
    ),
  }
}

function replaceParagraph(state: EditorState, block: Node) {
  const { $from } = state.selection
  const pos = $from.before()
  const tr = state.tr.replaceWith(pos, $from.after(), block)
  return tr
    .setSelection(TextSelection.near(tr.doc.resolve(pos + 1)))
    .scrollIntoView()
}

function plainLine(state: EditorState) {
  const { selection } = state
  if (!(selection instanceof TextSelection) || !selection.$cursor) return
  const { $cursor } = selection
  if (
    $cursor.parent.type !== nodes.paragraph ||
    $cursor.parentOffset !== $cursor.parent.content.size ||
    $cursor.parent.childCount !== 1 ||
    !$cursor.parent.firstChild?.isText ||
    $cursor.parent.firstChild.marks.length ||
    state.storedMarks?.length
  )
    return
  return $cursor.parent.textContent
}

// Only a fresh creation visit can supply this exact generated node. Keep
// removal in the formatting/paste transaction so one undo restores it.
export function replaceGeneratedHeading(
  tr: Transaction,
  generated: Node | undefined,
) {
  if (
    !generated ||
    tr.before.childCount !== 2 ||
    tr.before.firstChild !== generated ||
    tr.doc.firstChild !== generated ||
    tr.doc.childCount < 2
  )
    return
  const next = tr.doc.child(1)
  if (next.type === nodes.heading && next.attrs.level === 1)
    tr.delete(0, generated.nodeSize)
}

// Only the typed separator triggers the shortcut. Pasted material, IME
// candidates, and patches from the room never go through this handler.
export function typedBlock(
  state: EditorState,
  from: number,
  to: number,
  text: string,
  deflt: () => Transaction,
  generated?: Node,
) {
  const { selection } = state
  if (
    from !== to ||
    from !== selection.from ||
    !selection.empty ||
    selection.$from.parent.type !== nodes.paragraph ||
    selection.$from.parentOffset + text.length > 14 ||
    !/[ \u00A0]$/.test(text)
  )
    return
  const input = deflt()
  if (input.getMeta('composition')) return
  const literal = state.apply(input)
  const line = plainLine(literal)
  if (!line) return
  const marker = line.slice(0, -1)
  const { $from } = literal.selection
  const check = /^(?:[-+*] )?\[([ xX]?)\]$/.exec(marker)
  const checked = check ? check[1].toLowerCase() === 'x' : null
  let tr: Transaction
  if ($from.depth === 1) {
    const blank = nodes.paragraph.create()
    let block: Node
    if (/^#{1,6}$/.test(marker))
      block = nodes.heading.create({ level: marker.length })
    else if (marker === '>') block = nodes.blockquote.create(null, blank)
    else if (check || /^[-*+]$/.test(marker)) {
      block = nodes.bullet_list.create(
        null,
        nodes.list_item.create({ checked }, blank),
      )
    } else if (/^\d{1,9}[.)]$/.test(marker)) {
      block = nodes.ordered_list.create(
        { order: Number(marker.slice(0, -1)) },
        nodes.list_item.create(null, blank),
      )
    } else return
    tr = replaceParagraph(literal, block)
    if (marker === '#') replaceGeneratedHeading(tr, generated)
  } else {
    // "- " has already made a list item when the user types "[ ] ".
    const item = $from.node(-1)
    if (
      !check ||
      !marker.startsWith('[') ||
      item.type !== nodes.list_item ||
      $from.index(-1) !== 0 ||
      item.attrs.checked !== null
    )
      return
    tr = literal.tr
      .delete($from.start(), $from.end())
      .setNodeMarkup($from.before(-1), undefined, { ...item.attrs, checked })
  }
  // Keep the separator in the pre-format undo step, but never send that
  // intermediate text to the autosave session.
  const formatted = literal.apply(closeHistory(tr))
  return formatted.apply(closeHistory(formatted.tr))
}

export const startCodeFence: Command = (state, dispatch) => {
  if (state.selection.$from.depth !== 1) return false
  const line = plainLine(state)
  const match = line && /^(?:```|~~~)([\w.+#-]{1,40})?$/.exec(line)
  if (!match || /^(?:mermaid|plantuml|inkrill-smartsheet)$/i.test(match[1]))
    return false
  const block = nodes.code_block.create({ language: match[1] ?? null })
  dispatch?.(replaceParagraph(state, block))
  return true
}

export const clearEmptyBlock: Command = (state, dispatch) => {
  const { $from, empty } = state.selection
  if (
    !empty ||
    $from.parent.content.size ||
    ($from.parent.type !== nodes.heading &&
      $from.parent.type !== nodes.code_block)
  )
    return false
  dispatch?.(replaceParagraph(state, nodes.paragraph.create()))
  return true
}
