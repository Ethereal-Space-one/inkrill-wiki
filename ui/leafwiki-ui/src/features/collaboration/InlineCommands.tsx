import type { AssetPickerMode } from '../assets/AssetManager'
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
import { openInlineLink } from './openInlineLink'
import {
  getShortcutDefinition,
  getShortcutDisplayLabel,
  type ShortcutId,
} from '@/lib/shortcuts/shortcutCatalog'
import { preserveDocumentFocus } from '../toolbar/returnToPageActions'
import { useDialogsStore } from '@/stores/dialogs'
import { useLayoutPortalsStore } from '@/stores/layoutPortals'
import {
  Baseline,
  ChevronDown,
  ClipboardType,
  FolderOpen,
  Plus,
  Paperclip,
  Table2,
  Type,
  Unlink,
} from 'lucide-react'
import type { EditorState } from 'prosemirror-state'
import { isInTable, selectedRect } from 'prosemirror-tables'
import type { EditorView } from 'prosemirror-view'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { visualSchema } from '../editor/visual/model'
import {
  formatIcons,
  formatMarks,
  isVisualActionAvailable,
  type VisualAction,
} from '../editor/visual/visualCommands'
import { visualFormatState } from '../editor/visual/visualFormatState'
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

const bindings = [
  ['heading1', 'editor.heading.one'],
  ['heading2', 'editor.heading.two'],
  ['heading3', 'editor.heading.three'],
  ['inlineCode', 'editor.format.inlineCode'],
  ['link', 'editor.link.insert'],
] as const
const shortcuts = new Map<string, VisualAction>(
  bindings.map(([action, id]) => [getShortcutDefinition(id).keyCombo, action]),
)
// Bold and italic are already handled by the editor's own keymap.
const hints = new Map<VisualAction, ShortcutId>([
  ...bindings,
  ['bold', 'editor.format.bold'],
  ['italic', 'editor.format.italic'],
])

// Radix handles up/down, typeahead and Escape. Also allow horizontal travel
// through the icon strips and pairs without registering global shortcuts.
function moveAcross(event: React.KeyboardEvent<HTMLDivElement>) {
  if (
    event.defaultPrevented ||
    event.nativeEvent.isComposing ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey ||
    (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')
  )
    return
  const enabled = Array.from(
    event.currentTarget.querySelectorAll<HTMLElement>(
      '[role^="menuitem"]:not([data-disabled])',
    ),
  )
  const index = enabled.findIndex((item) => item === event.target)
  if (index < 0) return
  event.preventDefault()
  enabled[index + (event.key === 'ArrowRight' ? 1 : -1)]?.focus()
}

const menuClass =
  'visual-editor__block-menu inline-command-menu page-operation-list w-80 max-w-[calc(100vw-1rem)]'

type CommandPanel = 'format' | 'insert' | 'table'

// Place the menu on the roomier side of the current line. A header and
// a keyboard dock have opposite anchors. Keep the document itself still.
function commandSpace(view: EditorView, trigger: HTMLElement) {
  const bounds = trigger.getBoundingClientRect()
  const viewport = window.visualViewport
  const top = viewport?.offsetTop ?? 0
  const bottom = top + (viewport?.height ?? window.innerHeight)
  const docked = bounds.top > (top + bottom) / 2
  const start = docked ? top + 8 : bounds.bottom + 4
  const end = docked ? bounds.top - 4 : bottom - 8
  const { head, anchor } = view.state.selection
  const cursor = view.coordsAtPos(head)
  if (cursor.bottom <= start || cursor.top >= end) return
  const other = head === anchor ? cursor : view.coordsAtPos(anchor)
  const gap = 12
  const before = Math.min(cursor.top, other.top) - gap - start
  const after = end - Math.max(cursor.bottom, other.bottom) - gap
  // A long selection can fill the viewport. Protect its active end first.
  const [above, below] =
    Math.max(before, after) >= 100
      ? [before, after]
      : [cursor.top - gap - start, end - cursor.bottom - gap]
  const room = Math.floor(Math.max(above, below))
  if (room < 90) return
  const acrossLine = docked ? above > below : below >= above
  return {
    side: docked ? ('top' as const) : ('bottom' as const),
    sideOffset: 4 + (acrossLine ? Math.ceil(end - start - room) : 0),
    style: {
      maxHeight: `min(${room}px, var(--radix-dropdown-menu-content-available-height))`,
    },
  }
}

function indices(first: number, end: number) {
  return first + 1 === end ? String(end) : first + 1 + '–' + end
}

type SessionRef = { current: CommandSession | null }

export function InlineCommands({
  session,
  picker,
  composing = false,
  plainPastePending = false,
}: {
  session: SessionRef
  composing?: boolean
  plainPastePending?: boolean
  picker?: (kind: AssetPickerMode) => void
}) {
  const { t } = useTranslation('editor')
  const findRoot = useLayoutPortalsStore((s) => s.findRoot)
  const [editor, setEditor] = useState<EditorView>()
  useEffect(() => {
    const frame = requestAnimationFrame(() =>
      setEditor(session.current?.commandView()),
    )
    return () => cancelAnimationFrame(frame)
  }, [session, composing])
  const formatButton = useRef<HTMLButtonElement>(null)
  const insertButton = useRef<HTMLButtonElement>(null)
  const [space, setSpace] = useState<ReturnType<typeof commandSpace>>()
  const [panel, setPanel] = useState<CommandPanel>('format')
  const [expanded, setExpanded] = useState(false)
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
      if (action === 'link')
        openInlineLink(
          () => session.current?.commandView(),
          view.state,
          rejected,
        )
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
  const rect = state && inTable && selectedRect(state)
  const color = state && readVisualTextColor(state)
  const isMac = /Mac|iPhone|iPad|iPod/.test(navigator.platform)
  function item(action: VisualAction, iconOnly = false) {
    const Icon = formatIcons[action]
    const title = t(`visual.command.${action}`)
    const shortcut = hints.get(action)
    const needsPicker = action === 'image' || action === 'attachment'
    const mark = action in formatMarks
    const current =
      format?.block === action ||
      (action === 'link' && format?.pressed.link === true)
    return (
      <DropdownMenuItem
        key={action}
        data-testid={`live-command-${action}`}
        title={
          shortcut
            ? `${title} (${getShortcutDisplayLabel(shortcut, isMac)})`
            : title
        }
        textValue={title}
        aria-label={title}
        role={mark ? 'menuitemcheckbox' : 'menuitem'}
        aria-checked={
          mark
            ? (format?.pressed[action as keyof typeof formatMarks] ?? false)
            : undefined
        }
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
    if (action === 'link')
      openInlineLink(() => session.current?.commandView(), view.state, rejected)
    if (action === 'image' || action === 'attachment') picker?.(action)
    if (action === 'table') {
      setState(view.state)
      setDialog('table')
    }
  }

  function snapshot(open: boolean, trigger: HTMLButtonElement | null) {
    if (!open) return
    const view = session.current?.commandView()
    returnFocus.current = false
    setExpanded(false)
    setPanel('format')
    setState(view?.state)
    setSpace(view && trigger ? commandSpace(view, trigger) : undefined)
  }

  function escape() {
    // A keyboard user who tabbed to the trigger should remain there.
    if (
      state &&
      !state.selection.empty &&
      commandTarget(session.current, state)
    ) {
      returnFocus.current = true
    }
  }

  function section(name: CommandPanel, title: string, Icon: typeof Type) {
    return (
      <DropdownMenuItem
        role="menuitemradio"
        aria-checked={panel === name}
        textValue={title}
        data-testid={`live-panel-${name}`}
        className="justify-center gap-1 px-1"
        onSelect={(event) => {
          event.preventDefault()
          setPanel(name)
        }}
      >
        <Icon aria-hidden />
        <span>{title}</span>
      </DropdownMenuItem>
    )
  }

  function restoreFocus(event: Event) {
    if (preserveDocumentFocus(event)) return
    if (returnFocus.current) {
      event.preventDefault()
      focus()
    } else if (dialog || useDialogsStore.getState().isAnyDialogOpen())
      event.preventDefault()
  }

  const block = format?.block
  const BlockIcon =
    block && block !== 'mixed' ? formatIcons[block] : formatIcons.paragraph
  const blockLabel =
    block && block !== 'mixed'
      ? t(`visual.command.${block}`)
      : t(block === 'mixed' ? 'visual.mixedFormats' : 'visual.blockFormats')
  const insertions = (quick: boolean) => (
    <div
      role="group"
      aria-label={t('linkInsertDialog.insertButton')}
      className="grid grid-cols-2"
    >
      {items('image', 'attachment')}
      {quick && !inTable && items('bulletList', 'orderedList')}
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
      {picker && (
        <DropdownMenuItem
          data-testid="live-command-files"
          disabled={!state}
          onSelect={() => {
            if (target()) picker('files')
          }}
        >
          <FolderOpen aria-hidden="true" />
          <span>{t('dialog.title', { ns: 'assets' })}</span>
        </DropdownMenuItem>
      )}
      {quick && !inTable && item('taskList')}
      {!inTable && item('table')}
      <DropdownMenuItem
        data-testid="live-command-pastePlain"
        role="menuitemcheckbox"
        aria-checked={plainPastePending}
        className="odd:col-span-2"
        disabled={!state}
        onSelect={() => {
          if (!target()) return
          returnFocus.current = true
          session.current?.pastePlainOnce(!plainPastePending)
        }}
      >
        <ClipboardType aria-hidden="true" />
        <span>{t('visual.pastePlainOnce')}</span>
      </DropdownMenuItem>
    </div>
  )

  return (
    <>
      {plainPastePending &&
        findRoot &&
        createPortal(
          <div
            data-testid="live-plain-paste"
            className="bg-surface-alt text-interface-text flex items-center justify-center gap-2 px-2 text-sm print:hidden"
          >
            <ClipboardType className="size-4 shrink-0" aria-hidden />
            <span role="status" title={t('visual.pastePlainHint')}>
              {t('visual.pastePlainOnce')}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="text-brand h-9 shrink-0 gap-1.5 px-2"
              data-testid="live-cancel-plain-paste"
              disabled={composing}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => session.current?.pastePlainOnce(false)}
              onKeyDown={(event) => {
                if (event.key !== 'Escape' || event.nativeEvent.isComposing)
                  return
                event.preventDefault()
                event.stopPropagation()
                session.current?.pastePlainOnce(false)
              }}
            >
              {t('unsavedChangesDialog.cancelButton', { ns: 'common' })}
              <kbd
                className="text-muted-foreground hidden text-xs sm:inline"
                aria-hidden
              >
                Esc
              </kbd>
            </Button>
          </div>,
          findRoot,
        )}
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
        onOpenChange={(open) => snapshot(open, formatButton.current)}
      >
        <DropdownMenuTrigger asChild disabled={composing}>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="inline-command-trigger data-[state=open]:bg-brand/10 data-[state=open]:text-brand gap-1 px-2"
            aria-label={label}
            title={label}
            ref={formatButton}
            data-testid="live-commands"
          >
            <b aria-hidden="true">Aa</b>
            <span className="hidden">{t('visual.inlineLabel')}</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          collisionPadding={8}
          data-testid="live-command-menu"
          aria-label={label}
          className={menuClass}
          onKeyDown={moveAcross}
          {...space}
          onEscapeKeyDown={escape}
          onCloseAutoFocus={restoreFocus}
        >
          <div
            role="group"
            aria-label={label}
            className="inline-command-menu__sections"
          >
            {section('format', t('visual.inlineLabel'), Type)}
            {section('insert', t('linkInsertDialog.insertButton'), Paperclip)}
            {inTable && section('table', t('visual.command.table'), Table2)}
          </div>
          {panel === 'format' && (
            <>
              <div className="grid grid-cols-7">
                {icons('undo', 'redo')}
                <div
                  role="group"
                  aria-label={t('visual.selectionFormats')}
                  className="inline-command-menu__marks col-span-5 grid grid-cols-5"
                >
                  {icons('bold', 'italic', 'strikethrough', 'inlineCode')}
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
              </div>
              {!inTable && (
                <>
                  <DropdownMenuSeparator />
                  <div role="group" aria-label={t('visual.blockFormats')}>
                    <div className="inline-block-choices grid grid-cols-7">
                      <DropdownMenuItem
                        data-testid="live-command-block"
                        aria-expanded={expanded}
                        textValue={blockLabel}
                        title={blockLabel}
                        className="col-span-4"
                        onSelect={(event) => {
                          event.preventDefault()
                          setExpanded((previous) => !previous)
                        }}
                      >
                        <BlockIcon aria-hidden="true" />
                        <span className="truncate">{blockLabel}</span>
                        <ChevronDown className="ml-auto" aria-hidden="true" />
                      </DropdownMenuItem>
                      {icons('heading1', 'heading2', 'heading3')}
                    </div>
                    {expanded && (
                      <div className="grid grid-cols-2">
                        {items('paragraph', 'heading4', 'heading5', 'heading6')}
                      </div>
                    )}
                    <DropdownMenuSeparator />
                    <div className="grid grid-cols-2">
                      {items(
                        'bulletList',
                        'orderedList',
                        'taskList',
                        'quote',
                        'codeBlock',
                      )}
                    </div>
                  </div>
                </>
              )}
            </>
          )}
          {panel === 'insert' && insertions(false)}
          {panel === 'table' && rect && (
            <>
              <div
                data-testid="live-table-target"
                className="inline-command-menu__target"
              >
                {t('visual.table.target', {
                  row: indices(rect.top, rect.bottom),
                  column: indices(rect.left, rect.right),
                })}
              </div>
              <div role="group" aria-label={t('visual.command.table')}>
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
              <DropdownMenuSeparator />
              <div className="inline-command-menu__delete grid grid-cols-2">
                {items('deleteRow', 'deleteColumn', 'deleteTable')}
              </div>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <DropdownMenu
        modal={false}
        onOpenChange={(open) => snapshot(open, insertButton.current)}
      >
        <DropdownMenuTrigger asChild disabled={composing}>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="inline-insert-trigger data-[state=open]:bg-brand/10 data-[state=open]:text-brand gap-1 px-2"
            aria-label={t('linkInsertDialog.insertButton')}
            ref={insertButton}
            title={t('linkInsertDialog.insertButton')}
            data-testid="live-insert"
          >
            <Plus aria-hidden="true" />
            <span>{t('linkInsertDialog.insertButton')}</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          collisionPadding={8}
          data-testid="live-insert-menu"
          aria-label={t('linkInsertDialog.insertButton')}
          className={menuClass}
          onKeyDown={moveAcross}
          {...space}
          onEscapeKeyDown={escape}
          onCloseAutoFocus={restoreFocus}
        >
          {insertions(true)}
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
