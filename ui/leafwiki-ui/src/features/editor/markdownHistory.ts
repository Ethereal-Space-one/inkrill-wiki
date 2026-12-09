import { redo, redoDepth, undo, undoDepth } from '@codemirror/commands'
import type { EditorState } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import {
  historyCursor,
  type DocumentHistoryBridge,
  type HistoryDirection,
  type NativeDocumentHistory,
} from './documentHistory'

export function moveMarkdownHistory(
  view: EditorView,
  direction: HistoryDirection,
  bridge?: DocumentHistoryBridge,
) {
  if (view.composing || view.state.readOnly) return false
  const command = direction === 'undo' ? undo : redo
  return command(view) || (bridge?.restore(direction) ?? false)
}

export function captureMarkdownHistory(
  state: EditorState,
): NativeDocumentHistory {
  const capture = (command: typeof undo, depth: typeof undoDepth) =>
    historyCursor(
      state,
      depth,
      (current) => {
        let next: EditorState | undefined
        command({
          state: current,
          dispatch: (tr) => {
            next = tr.state
          },
        })
        return next
      },
      (current) => current.doc.toString(),
    )
  return { undo: capture(undo, undoDepth), redo: capture(redo, redoDepth) }
}
