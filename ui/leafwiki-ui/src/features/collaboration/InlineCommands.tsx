import { VisualLineHandle } from '../editor/visual/VisualLineHandle'
import {
  isVisualLineInsertion,
  prepareVisualLineAction,
} from '../editor/visual/visualLineCommands'
import { InlineSlashMenu } from './InlineSlashMenu'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { getHotkeyComboFromEvent } from '@/lib/hotkeys'
import { DIALOG_LINK_INSERT } from '@/lib/registries'
import { getShortcutDefinition } from '@/lib/shortcuts/shortcutCatalog'
import { useDialogsStore } from '@/stores/dialogs'
import { Baseline, ClipboardType, Plus, Unlink } from 'lucide-react'
import type { EditorState } from 'prosemirror-state'
import { isInTable } from 'prosemirror-tables'
import type { EditorView } from 'prosemirror-view'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { visualSchema } from '../editor/visual/model'
import {
  formatIcons,
  isVisualActionAvailable,
  type VisualAction,
} from '../editor/visual/visualCommands'
import { visualFormatState } from '../editor/visual/visualFormatState'
import { selectedLinkHref, visualLink } from '../editor/visual/visualLink'
import {
  VisualTableConfirmation,
  VisualTableSizePicker,
} from '../editor/visual/VisualTableControls'
import { insertVisualTable } from '../editor/visual/visualTableCommands'
import { VisualTextColor } from '../editor/visual/VisualTextColor'
import {
  canApplyVisualTextColor,
  prepareVisualTextColor,
  readVisualTextColor,
} from '../editor/visual/visualTextColorCommands'
import {
  commandTarget,
  dispatchInline,
  runInlineCommand,
  type CommandSession,
} from './inlineCommandActions'
import './inlineCommands.css'

const shortcuts = new Map<string, VisualAction>([
  [getShortcutDefinition('editor.heading.one').keyCombo, 'heading1'],
  [getShortcutDefinition('editor.heading.two').keyCombo, 'heading2'],
  [getShortcutDefinition('editor.heading.three').keyCombo, 'heading3'],
  [getShortcutDefinition('editor.format.inlineCode').keyCombo, 'inlineCode'],
  [getShortcutDefinition('editor.link.insert').keyCombo, 'link'],
])

type SessionRef = { current: CommandSession | null }

function insertLink(session: SessionRef, state: EditorState, rejected: string) {
  const { from, to } = state.selection
  useDialogsStore.getState().openDialog(DIALOG_LINK_INSERT, {
    selectedText: state.doc.textBetween(from, to, '\n'),
    selectedHref: selectedLinkHref(state),
    onInsertLink(text: string, href: string) {
      const view = commandTarget(session.current, state)
      const tr = view && visualLink(state, text, href)
      if (view && tr) dispatchInline(view, tr)
      else toast.error(rejected)
    },
    onCloseFocus: () => session.current?.commandView()?.focus(),
  })
}

export function InlineCommands({
  session,
  picker,
  composing = false,
}: {
  session: SessionRef
  composing?: boolean
  picker?: (kind: 'image' | 'attachment') => void
}) {
  const { t } = useTranslation('editor')
  const [editor, setEditor] = useState<EditorView>()
  useEffect(() => {
    const frame = requestAnimationFrame(() =>
      setEditor(session.current?.commandView()),
    )
    return () => cancelAnimationFrame(frame)
  }, [session, composing])
  const [state, setState] = useState<EditorState>()
  const [dialog, setDialog] = useState<'table' | 'deleteTable' | 'color'>()
  const returnFocus = useRef(false)
  const label = t('visual.inlineCommands')
  const rejected = t('visual.changeRejected')
  const focus = () => session.current?.commandView()?.focus()

  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        !(event.ctrlKey || event.metaKey)
      )
        return
      const action = shortcuts.get(getHotkeyComboFromEvent(event))
      if (!action) return
      const view = session.current?.commandView()
      if (!view?.hasFocus() || event.target !== view.dom) return
      event.preventDefault()
      if (!isVisualActionAvailable(view.state, action)) return
      if (action === 'link') insertLink(session, view.state, rejected)
      else runInlineCommand(view, action)
    }
    document.addEventListener('keydown', shortcut)
    return () => document.removeEventListener('keydown', shortcut)
  }, [session, rejected])

  function target(): EditorView | undefined {
    const view = state && commandTarget(session.current, state)
    if (!view) toast.error(rejected)
    return view
  }

  function run(action: VisualAction) {
    const view = target()
    if (!view) return
    if (isVisualLineInsertion(action)) return insert(view, action)
    if (action === 'deleteTable') return setDialog(action)
    returnFocus.current = true
    runInlineCommand(view, action)
  }

  const format = state && visualFormatState(state)
  const inTable = state && isInTable(state)
  const color = state && readVisualTextColor(state)
  function item(action: VisualAction, iconOnly = false) {
    const Icon = formatIcons[action]
    const title = t(`visual.command.${action}`)
    const needsPicker = action === 'image' || action === 'attachment'
    const current =
      format &&
      (format.block === action ||
        (action in format.pressed &&
          format.pressed[action as keyof typeof format.pressed] === true))
    return (
      <DropdownMenuItem
        key={action}
        data-testid={`live-command-${action}`}
        title={title}
        textValue={title}
        aria-label={title}
        aria-current={current || undefined}
        disabled={
          !state ||
          (needsPicker && !picker) ||
          !isVisualActionAvailable(state, action)
        }
        className={iconOnly ? 'justify-center px-1' : undefined}
        onSelect={() => run(action)}
      >
        <Icon aria-hidden="true" />
        {!iconOnly && <span>{title}</span>}
      </DropdownMenuItem>
    )
  }
  const icons = (...actions: VisualAction[]) =>
    actions.map((action) => item(action, true))
  const items = (...actions: VisualAction[]) =>
    actions.map((action) => item(action))

  function insert(view: EditorView, action: VisualAction) {
    if (action === 'link') insertLink(session, view.state, rejected)
    if (action === 'image' || action === 'attachment') picker?.(action)
    if (action === 'table') {
      setState(view.state)
      setDialog('table')
    }
  }

  return (
    <>
      {editor && !editor.isDestroyed && (
        <VisualLineHandle
          view={editor}
          composing={composing}
          canApply={(target, action) =>
            !!prepareVisualLineAction(editor.state, target, action)
          }
          apply={(target, action) => {
            if (session.current?.commandView() !== editor) return false
            const tr = prepareVisualLineAction(editor.state, target, action)
            if (!tr) return false
            if (isVisualLineInsertion(action)) {
              if (tr.selectionSet && !dispatchInline(editor, tr)) return false
              insert(editor, action)
              return true
            }
            return dispatchInline(editor, tr.scrollIntoView())
          }}
        />
      )}
      <InlineSlashMenu session={session} open={insert} />
      <DropdownMenu
        modal={false}
        onOpenChange={(open) => {
          if (!open) return
          returnFocus.current = false
          setState(session.current?.commandView()?.state)
        }}
      >
        <DropdownMenuTrigger asChild disabled={composing}>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="inline-command-trigger data-[state=open]:bg-brand/10 data-[state=open]:text-brand gap-1 px-2"
            aria-label={label}
            title={label}
            data-testid="live-commands"
          >
            <Plus aria-hidden="true" />
            <span className="hidden sm:inline">{t('visual.inlineLabel')}</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          collisionPadding={8}
          data-testid="live-command-menu"
          aria-label={label}
          className="visual-editor__block-menu inline-command-menu w-80 max-w-[calc(100vw-1rem)] overscroll-contain rounded-xl p-1.5"
          onCloseAutoFocus={(event) => {
            if (returnFocus.current) {
              event.preventDefault()
              focus()
            } else if (dialog || useDialogsStore.getState().isAnyDialogOpen())
              event.preventDefault()
          }}
        >
          <div
            role="group"
            aria-label={t('visual.selectionFormats')}
            className="grid grid-cols-7"
          >
            {icons(
              'undo',
              'redo',
              'bold',
              'italic',
              'strikethrough',
              'inlineCode',
            )}
            <DropdownMenuItem
              data-testid="live-command-color"
              aria-label={t('visual.textColor.label')}
              title={t('visual.textColor.label')}
              textValue={t('visual.textColor.label')}
              aria-current={color ? true : undefined}
              className="justify-center px-1"
              disabled={!state || !canApplyVisualTextColor(state)}
              onSelect={() => {
                if (target()) setDialog('color')
              }}
            >
              <Baseline aria-hidden="true" />
              {color && (
                <span
                  aria-hidden="true"
                  className="absolute bottom-1 h-0.5 w-4 rounded-full"
                  style={{ backgroundColor: color }}
                />
              )}
            </DropdownMenuItem>
          </div>
          {inTable ? (
            <div role="group" aria-label={t('visual.command.table')}>
              <DropdownMenuSeparator />
              <div className="grid grid-cols-2">
                {items(
                  'addRow',
                  'addColumn',
                  'addRowBefore',
                  'addColumnBefore',
                  'selectTableRow',
                  'selectTableColumn',
                  'moveRowUp',
                  'moveColumnLeft',
                  'moveRowDown',
                  'moveColumnRight',
                )}
              </div>
              <div className="inline-command-menu__alignment grid grid-cols-6">
                {icons(
                  'alignColumnLeft',
                  'alignColumnCenter',
                  'alignColumnRight',
                )}
                {item('resetTableWidths')}
              </div>
            </div>
          ) : (
            <div role="group" aria-label={t('visual.blockFormats')}>
              <div className="grid grid-cols-7">
                {icons(
                  'paragraph',
                  'heading1',
                  'heading2',
                  'heading3',
                  'heading4',
                  'heading5',
                  'heading6',
                )}
              </div>
              <DropdownMenuSeparator />
              <div className="grid grid-cols-2">
                {items(
                  'bulletList',
                  'orderedList',
                  'taskList',
                  'quote',
                  'codeBlock',
                  'table',
                )}
              </div>
            </div>
          )}
          <DropdownMenuSeparator />
          <div
            role="group"
            aria-label={t('linkInsertDialog.insertButton')}
            className="grid grid-cols-2"
          >
            {item('link')}
            {state && format?.pressed.link && !state.selection.empty && (
              <DropdownMenuItem
                data-testid="live-command-unlink"
                disabled={!isVisualActionAvailable(state, 'link')}
                onSelect={() => {
                  const view = target()
                  if (!view) return
                  returnFocus.current = true
                  const { from, to } = state.selection
                  dispatchInline(
                    view,
                    state.tr.removeMark(from, to, visualSchema.marks.link),
                  )
                }}
              >
                <Unlink aria-hidden="true" />
                <span>{t('visual.unlink')}</span>
              </DropdownMenuItem>
            )}
            {items('image', 'attachment')}
            <DropdownMenuItem
              data-testid="live-command-pastePlain"
              className="odd:col-span-2"
              disabled={!state}
              onSelect={() => {
                if (!target()) return
                returnFocus.current = true
                session.current?.pastePlainOnce()
                toast.info(t('visual.pastePlainHint'))
              }}
            >
              <ClipboardType aria-hidden="true" />
              <span>{t('visual.pastePlainOnce')}</span>
            </DropdownMenuItem>
          </div>
          {inTable && (
            <>
              <DropdownMenuSeparator />
              <div className="inline-command-menu__delete grid grid-cols-2">
                {items('deleteRow', 'deleteColumn', 'deleteTable')}
              </div>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {dialog === 'table' && (
        <VisualTableSizePicker
          session={{
            handle: { focus },
            closeTablePicker: () => setDialog(undefined),
            createTable(rows, columns) {
              setDialog(undefined)
              const view = target()
              if (view)
                runInlineCommand(
                  view,
                  'table',
                  insertVisualTable(rows, columns),
                )
            },
          }}
        />
      )}
      {dialog === 'deleteTable' && (
        <VisualTableConfirmation
          title={t('visual.command.deleteTable')}
          description={t('visual.table.deleteHint')}
          confirmLabel={t('visual.command.deleteTable')}
          onConfirm={() => {
            const view = target()
            if (view) runInlineCommand(view, 'deleteTable')
          }}
          onClose={() => setDialog(undefined)}
          onFocusEditor={focus}
        />
      )}
      {dialog === 'color' && state && (
        <VisualTextColor
          composing={false}
          onClose={() => setDialog(undefined)}
          session={{
            handle: { focus },
            getTextColor: () => readVisualTextColor(state),
            canSetTextColor: () => canApplyVisualTextColor(state),
            setTextColor(color) {
              const view = target()
              const tr = view && prepareVisualTextColor(state, color)
              return !!(view && tr && dispatchInline(view, tr))
            },
          }}
        />
      )}
    </>
  )
}
