import { closeHistory } from 'prosemirror-history'
import type { Command, EditorState, Transaction } from 'prosemirror-state'
import type { EditorView, NodeViewConstructor } from 'prosemirror-view'
import { taskItem } from '../editor/visual/visualNodeViews'
import {
  actions,
  isVisualActionAvailable,
  type VisualAction,
} from '../editor/visual/visualCommands'
import { insertedCellSelection } from '../editor/visual/visualTableCommands'

export type CommandSession = {
  commandView(): EditorView | undefined
  pastePlainOnce(pending?: boolean): void
}

export function inlineTaskItem(canEdit: () => boolean): NodeViewConstructor {
  return (node, view, getPos) =>
    taskItem(node, view, getPos, (tr) => {
      if (!canEdit()) return false
      return dispatchInline(view, tr)
    })
}

export function dispatchInline(view: EditorView, tr: Transaction) {
  const before = view.state
  view.dispatch(closeHistory(tr))
  return view.state !== before
}

// A menu, link form or confirmation can outlive the original selection,
// document, or permission. Don't apply the command at a different target.
export function commandTarget(
  session: CommandSession | null,
  saved: EditorState,
) {
  const view = session?.commandView()
  if (view?.state === saved) return view
}

export function runInlineCommand(
  view: EditorView,
  action: VisualAction,
  command: Command | undefined = actions[action],
) {
  const before = view.state
  if (!command || !isVisualActionAvailable(before, action)) return
  command(before, (tr) => dispatchInline(view, tr), view)
  if (action === 'addRow' || action === 'addColumn') {
    const next = insertedCellSelection(before, view.state, action)
    if (next) view.dispatch(view.state.tr.setSelection(next).scrollIntoView())
  }
}
