import { TextSelection } from 'prosemirror-state'
import type { EditorView } from 'prosemirror-view'
import { useEffect, useEffectEvent } from 'react'
import type { CommandSession } from './inlineCommandActions'
import { tokenRange } from './inlineTokenCommands'

export { canInsertToken } from './inlineTokenCommands'
export { InlineTokenDialog } from './InlineTokenDialog'
export type { TokenKind } from './inlineTokenSyntax'

export function useInlineTokenClick(
  editor: EditorView | undefined,
  session: { current: CommandSession | null },
  open: (view: EditorView, kind: 'date' | 'status') => void,
) {
  const change = useEffectEvent(open)
  useEffect(() => {
    if (!editor) return
    const view = editor
    let press: PointerEvent | undefined
    function down(event: PointerEvent) {
      press =
        event.target instanceof Element &&
        event.target.closest('[data-inkrill-token]')
          ? event
          : undefined
    }
    function click(event: MouseEvent) {
      const start = press
      press = undefined
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.shiftKey ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        !(event.target instanceof Element) ||
        session.current?.commandView() !== view
      )
        return
      const chip = event.target.closest('[data-inkrill-token]')
      if (!chip || !view.dom.contains(chip)) return
      // A cancelled edit restores the badge selection. A new click inside
      // that selection should reopen it. Preserve actual drag selections
      // and long presses instead of reacting to their trailing click.
      if (
        view.dom.ownerDocument.getSelection()?.isCollapsed === false &&
        (!start ||
          event.timeStamp - start.timeStamp > 500 ||
          Math.hypot(
            start.clientX - event.clientX,
            start.clientY - event.clientY,
          ) > 4)
      )
        return
      const target = tokenRange(view.state.doc, view.posAtDOM(chip, 0))
      if (!target) return
      event.preventDefault()
      const selection = TextSelection.create(
        view.state.doc,
        target.from,
        target.to,
      )
      view.dispatch(
        view.state.tr.setSelection(selection).setMeta('addToHistory', false),
      )
      if (view.state.selection.eq(selection)) change(view, target.token.kind)
    }
    view.dom.addEventListener('pointerdown', down, true)
    view.dom.addEventListener('click', click, true)
    return () => {
      view.dom.removeEventListener('pointerdown', down, true)
      view.dom.removeEventListener('click', click, true)
    }
  }, [editor, session])
}
