import type { Selection } from 'prosemirror-state'
import type { EditorView } from 'prosemirror-view'
import { type ReactNode, useMemo } from 'react'
import { VisualSelectionTools } from '../editor/visual/VisualSelectionTools'
import type { trackSelectionPointer } from '../editor/visual/visualSelectionPointer'

export function InlineSelectionBar({
  view,
  selectionPointer,
  selection,
  children,
  menuOpen,
}: {
  view: EditorView
  selectionPointer?: ReturnType<typeof trackSelectionPointer>
  selection: Selection
  children: ReactNode
  menuOpen: boolean
}) {
  const session = useMemo(
    () => ({
      view,
      handle: {
        focus: () => {
          if (!view.isDestroyed) view.focus()
        },
      },
      selectionPointer,
    }),
    [view, selectionPointer],
  )
  return (
    <VisualSelectionTools
      session={session}
      selection={selection}
      contextual
      menuOpen={menuOpen}
      testId="live-selection-toolbar"
    >
      {children}
    </VisualSelectionTools>
  )
}
