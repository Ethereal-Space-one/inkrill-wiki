import { Button } from '@/components/ui/button'
import { X } from 'lucide-react'
import { TextSelection, type EditorState } from 'prosemirror-state'
import type { EditorView } from 'prosemirror-view'
import { useEffect, useId, useState } from 'react'
import { flushSync } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { visualSchema } from '../editor/visual/model'
import { FormatMenu } from '../editor/visual/VisualFormatMenu'
import type { VisualAction } from '../editor/visual/visualCommands'
import { matchingFormats } from '../editor/visual/visualSlash'
import {
  commandTarget,
  dispatchInline,
  runInlineCommand,
  type CommandSession,
} from './inlineCommandActions'

type Menu = {
  view: EditorView
  state: EditorState
  from: number
  query: string
  active: number
  items: VisualAction[]
}

const queryPattern = /^([\p{L}\p{N}][\p{L}\p{N}\p{M} -]{0,23})?$/u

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

  useEffect(() => {
    // Keep the whole query outside the document. No temporary insert/delete
    // transactions can leak into autosave, peer selections or undo history.
    function input(e: InputEvent) {
      if (
        e.defaultPrevented ||
        !e.cancelable ||
        e.isComposing ||
        e.inputType !== 'insertText' ||
        !e.data?.startsWith('/')
      )
        return
      const view = session.current?.commandView()
      if (!view || e.target !== view.dom || !view.hasFocus()) return
      // A touch can move the native caret before selectionchange reaches
      // ProseMirror. Only adopt a collapsed caret in a real empty paragraph.
      // Never intercept text destined for another block or a selection.
      const native = view.dom.ownerDocument.getSelection()
      if (native && !native.isCollapsed) return
      const target = e.getTargetRanges?.()[0]
      if (target && !target.collapsed) return
      const node = target?.startContainer ?? native?.anchorNode
      if (node && node !== view.dom) {
        if (!view.dom.contains(node)) return
        const pos = view.posAtDOM(
          node,
          target?.startOffset ?? native!.anchorOffset,
        )
        if (pos !== view.state.selection.head) {
          if (pos < 0 || pos > view.state.doc.content.size) return
          const $pos = view.state.doc.resolve(pos)
          if (
            $pos.parent.type !== visualSchema.nodes.paragraph ||
            $pos.parent.content.size
          )
            return
          view.dispatch(
            view.state.tr
              .setSelection(new TextSelection($pos))
              .setMeta('addToHistory', false),
          )
          if (view.state.selection.head !== pos) return
        }
      }
      const { state } = view
      const { empty, $from } = state.selection
      const query = e.data.slice(1)
      if (
        !empty ||
        $from.parent.type !== visualSchema.nodes.paragraph ||
        $from.parent.content.size ||
        state.storedMarks?.length ||
        !queryPattern.test(query)
      )
        return
      const items = matchingFormats(state, query, (a) =>
        t(`visual.command.${a}`),
      )
      if (!items.length) return
      e.preventDefault()
      // Move focus before any subsequent keystroke, even during fast typing.
      flushSync(() =>
        setMenu({ view, state, from: $from.pos, query, active: 0, items }),
      )
    }
    document.addEventListener('beforeinput', input, true)
    return () => document.removeEventListener('beforeinput', input, true)
  }, [session, t])

  if (!menu || menu.view.isDestroyed || menu.view.state !== menu.state)
    return null
  const { state, active, items, query } = menu

  function close() {
    setMenu(undefined)
    return commandTarget(session.current, state)
  }

  function keep(text: string) {
    const view = close()
    if (!view) return
    dispatchInline(view, state.tr.insertText('/' + text).scrollIntoView())
    view.focus()
  }

  function update(text: string) {
    const matches = matchingFormats(state, text, (a) =>
      t(`visual.command.${a}`),
    )
    // Continue typing paths and other non-commands as ordinary text.
    if (!queryPattern.test(text) || !matches.length) return keep(text)
    setMenu((m) => m && { ...m, query: text, items: matches, active: 0 })
  }

  function pick(action: VisualAction) {
    const view = close()
    if (!view || !items.includes(action)) return
    if (
      action === 'image' ||
      action === 'attachment' ||
      action === 'link' ||
      action === 'table'
    )
      return open(view, action)
    runInlineCommand(view, action)
    view.focus()
  }

  return (
    <FormatMenu
      id={id}
      menu={menu}
      view={menu.view}
      pick={pick}
      header={
        <div className="inline-slash-query">
          <span aria-hidden="true">/</span>
          <input
            autoFocus
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            role="combobox"
            aria-label={t('visual.formatMenu')}
            aria-expanded="true"
            aria-controls={id}
            aria-activedescendant={id + '-' + items[active]}
            data-testid="live-slash-query"
            placeholder={t('visual.blockFormats')}
            defaultValue={query}
            onBlur={() => setMenu(undefined)}
            onCompositionEnd={(e) => update(e.currentTarget.value)}
            onChange={(e) => {
              if (!(e.nativeEvent as InputEvent).isComposing)
                update(e.currentTarget.value)
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return
              if (e.key === 'Escape' || (e.key === 'Backspace' && !query))
                close()?.focus()
              else if (e.key === 'Enter' && e.shiftKey) keep(query)
              else if (e.key === 'Enter' || e.key === 'Tab') pick(items[active])
              else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                const next =
                  (active + (e.key === 'ArrowUp' ? -1 : 1) + items.length) %
                  items.length
                setMenu({ ...menu, active: next })
              } else return
              e.preventDefault()
              e.stopPropagation()
            }}
          />
          <Button
            type="button"
            variant="ghost"
            size="sm"
            data-testid="live-slash-literal"
            aria-keyshortcuts="Shift+Enter"
            title={t('visual.keepSlash') + ' (Shift+Enter)'}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => keep(query)}
          >
            {t('visual.keepSlash')}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={t('dialog.closeSrOnly', { ns: 'common' })}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => close()?.focus()}
          >
            <X size={16} aria-hidden="true" />
          </Button>
        </div>
      }
    />
  )
}
