import { useEffect, useState, useId } from 'react'
import { useTranslation } from 'react-i18next'
import { EditorState, Selection } from 'prosemirror-state'
import type { EditorView } from 'prosemirror-view'
import { FormatMenu } from '../editor/visual/VisualFormatMenu'
import {
  matchingFormats,
  readSlash,
  type SlashQuery,
} from '../editor/visual/visualSlash'
import { actions, type VisualAction } from '../editor/visual/visualCommands'
import { dispatchInline, type CommandSession } from './inlineCommandActions'

type Menu = SlashQuery & {
  view: EditorView
  state: EditorState
  active: number
  items: VisualAction[]
}

export function InlineSlashMenu({
  session,
  open,
}: {
  session: { current: CommandSession | null }
  open: (view: EditorView, action: VisualAction) => void
}) {
  const { t } = useTranslation('editor')
  const [menu, setMenu] = useState<Menu>()
  const id = useId()
  function pick(action: VisualAction) {
    setMenu(undefined)
    const view = session.current?.commandView()
    if (!view || view.state !== menu?.state || !menu.items.includes(action))
      return
    // Remove the command and format its paragraph in the same transaction.
    const tr = view.state.tr.delete(menu.from, menu.to)
    const command = action === 'table' ? undefined : actions[action]
    if (command) {
      const state = EditorState.create({ doc: tr.doc, selection: tr.selection })
      command(
        state,
        (edit) => {
          for (const step of edit.steps) tr.step(step)
          if (edit.selectionSet)
            tr.setSelection(Selection.fromJSON(tr.doc, edit.selection.toJSON()))
          if (edit.storedMarksSet) tr.setStoredMarks(edit.storedMarks)
        },
        view,
      )
    }
    if (!dispatchInline(view, tr.scrollIntoView())) return
    if (command) view.focus()
    else open(view, action)
  }

  useEffect(() => {
    let frame = 0
    function input(e: Event) {
      if (
        !(e instanceof InputEvent) ||
        e.isComposing ||
        e.inputType === 'insertFromPaste'
      )
        return
      const view = session.current?.commandView()
      if (!view || e.target !== view.dom) return
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        if (session.current?.commandView() !== view || !view.hasFocus()) return
        const { state } = view
        const query = readSlash(state)
        if (!query) return setMenu(undefined)
        const items = matchingFormats(state, query.query, (a) =>
          t(`visual.command.${a}`),
        )
        setMenu({ ...query, items, active: 0, view, state })
      })
    }
    document.addEventListener('input', input, true)
    return () => {
      cancelAnimationFrame(frame)
      document.removeEventListener('input', input, true)
    }
  }, [session, t])

  useEffect(() => {
    if (!menu) return
    const { view, state, items, active } = menu
    const close = () => setMenu(undefined)
    function key(e: KeyboardEvent) {
      if (
        e.isComposing ||
        e.target !== view.dom ||
        e.ctrlKey ||
        e.altKey ||
        e.metaKey ||
        e.shiftKey
      )
        return
      if (view.state !== state) return close()
      if (e.key === 'Escape') close()
      else if (!items.length) return
      else if (e.key === 'Enter' || e.key === 'Tab') pick(items[active])
      else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        const next =
          (active + (e.key === 'ArrowUp' ? -1 : 1) + items.length) %
          items.length
        setMenu((current) => current && { ...current, active: next })
      } else return
      e.preventDefault()
      e.stopPropagation()
    }
    function outside(e: Event) {
      if (
        e.target instanceof Element &&
        !document.getElementById(id)?.contains(e.target)
      )
        close()
    }
    document.addEventListener('keydown', key, true)
    document.addEventListener('pointerdown', outside, true)
    view.dom.addEventListener('blur', close)
    return () => {
      document.removeEventListener('keydown', key, true)
      document.removeEventListener('pointerdown', outside, true)
      view.dom.removeEventListener('blur', close)
    }
  })
  return menu && menu.state === menu.view.state && !menu.view.isDestroyed ? (
    <FormatMenu id={id} menu={menu} view={menu.view} pick={pick} />
  ) : null
}
