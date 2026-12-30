import { useEffect } from 'react'
import type { Node } from 'prosemirror-model'
import type { EditorState } from 'prosemirror-state'
import type { EditorView } from 'prosemirror-view'
import type { CommandSession } from './inlineCommandActions'
import { sessionMatches } from '../editor/editorSession'
import { LayoutBlockDialog } from './LayoutBlockDialog'
import { StructuredBlockDialog } from './StructuredBlock'
import { EquationDialog } from './EquationDialog'
import { DiagramDialog } from './DiagramDialog'
import { InlineTokenDialog } from './InlineTokenDialog'
import { isTextBlock, readStructured, isDiagram } from './StructuredBlockSource'
import { isDiagramKind } from './DiagramSource'
import type { Addition } from './inlineAdditionCommands'

export type BlockTarget = { view: EditorView; state: EditorState } & (
  | { original: Node; kind?: never }
  | {
      kind: Exclude<Addition, 'divider' | 'subpages' | 'smartsheet'>
      original?: never
    }
)

// A peer can replace the node view or revoke write access while this form
// contains unsent text. The document owns the draft until explicit dismissal.
// Writes still require the exact editor, original state and current account.
export function BlockDialog({
  target,
  pageId,
  userId,
  session,
  onClose,
}: {
  target: BlockTarget
  pageId: string
  userId: string
  session: { current: CommandSession | null }
  onClose: () => void
}) {
  const { view, state, original, kind } = target
  useEffect(() => {
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault()
      event.returnValue = true
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [])
  const props = {
    view,
    state,
    onClose,
    session: {
      get current() {
        return sessionMatches(userId) ? session.current : null
      },
    },
  }
  if (original) {
    if (original.attrs.kind === 'math')
      return <EquationDialog {...props} original={original} />
    const initial = readStructured(original)
    if (!initial || initial.kind === 'smartsheet') return null
    if (isTextBlock(initial))
      return (
        <StructuredBlockDialog
          {...props}
          kind={initial.kind}
          original={original}
        />
      )
    if (isDiagram(initial))
      return (
        <DiagramDialog
          {...props}
          kind={initial.kind}
          original={original}
          initial={initial}
        />
      )
    return (
      <LayoutBlockDialog
        {...props}
        pageId={pageId}
        initial={initial}
        original={original}
      />
    )
  }
  if (kind === 'date' || kind === 'emoji' || kind === 'status')
    return <InlineTokenDialog {...props} kind={kind} />
  if (kind === 'equation') return <EquationDialog {...props} />
  if (kind === 'callout' || kind === 'toggle')
    return <StructuredBlockDialog {...props} kind={kind} />
  if (isDiagramKind(kind)) return <DiagramDialog {...props} kind={kind} />
  return <LayoutBlockDialog {...props} pageId={pageId} kind={kind} />
}
