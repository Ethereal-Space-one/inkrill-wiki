import type { AssetPickerMode } from '../assets/AssetManager'
import {
  ListFormatHint,
  VisualLineHandle,
} from '../editor/visual/VisualLineHandle'
import {
  isVisualLineInsertion,
  prepareVisualLineAction,
  type VisualLineTarget,
} from '../editor/visual/visualLineCommands'
import { InlineSlashMenu } from './InlineSlashMenu'
import { AdditionItems, AlignmentItems } from './InlineAdditions'
import {
  alignIcons,
  isAddition,
  available,
  type Addition,
  type Alignment,
} from './inlineAdditionCommands'
import { InlineTokenDialog, useInlineTokenClick } from './InlineTokens'
import { EquationDialog } from './EquationDialog'
import { DiagramDialog } from './DiagramDialog'
import type { SheetTarget } from '../smartsheet/SheetDialog'
import { isDiagramKind } from './DiagramSource'
import { StructuredBlockDialog } from './StructuredBlock'
import { LayoutBlockDialog } from './LayoutBlockDialog'
import { applyStructured, insertDividerBelow } from './StructuredBlockCommands'
import {
  alignParagraphs,
  canAlign,
  readAlignment,
} from '../editor/visual/paragraphAlignment'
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
  Ellipsis,
  RemoveFormatting,
  Unlink,
  MessageSquarePlus,
} from 'lucide-react'
import { TextSelection, type EditorState } from 'prosemirror-state'
import { CellSelection, isInTable, selectedRect } from 'prosemirror-tables'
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
  isItemQuote,
  type VisualAction,
} from '../editor/visual/visualCommands'
import {
  activeLineFormats,
  visualFormatState,
} from '../editor/visual/visualFormatState'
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
  canClearInlineStyles,
  clearInlineStyles,
  commandTarget,
  dispatchInline,
  runInlineCommand,
  type CommandSession,
} from './inlineCommandActions'
import {
  inlineTargetPlaced,
  inlineTargetStatus,
  revealInlineTarget,
  subscribeInlineTarget,
} from './inlineCommandTarget'
import { menuPlacement } from './inlineToolbar'
import { InlineSelectionBar } from './InlineSelectionBar'
import { moveAcross } from '../editor/visual/menuNavigation'
import { trackSelectionPointer } from '../editor/visual/visualSelectionPointer'
type Tool = VisualAction | 'color' | 'clear'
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

const menuClass =
  'visual-editor__block-menu inline-command-menu page-operation-list w-80 max-w-[calc(100vw-1rem)]'

function indices(first: number, end: number) {
  return first + 1 === end ? String(end) : first + 1 + '–' + end
}

type SessionRef = { current: CommandSession | null }

export function InlineCommands({
  pageId,
  session,
  picker,
  onComment,
  onSheet,
  composing = false,
  linkPreview = false,
  plainPastePending = false,
}: {
  session: SessionRef
  pageId?: string
  composing?: boolean
  linkPreview?: boolean
  plainPastePending?: boolean
  onSheet?: (target: SheetTarget) => void
  onComment?: (view: EditorView) => void
  picker?: (kind: AssetPickerMode, below?: boolean) => void
}) {
  const { t } = useTranslation('editor')
  const findRoot = useLayoutPortalsStore((s) => s.findRoot)
  const [menu, setMenu] = useState<'more' | 'table' | 'align'>()
  const align = useRef<HTMLButtonElement>(null)
  const [anchor, setAnchor] = useState<{ left: number; top: number }>()
  const [lineState, setLineState] = useState<EditorState>()
  const more = useRef<HTMLButtonElement>(null)
  const table = useRef<HTMLButtonElement>(null)
  const [pointer, setPointer] =
    useState<ReturnType<typeof trackSelectionPointer>>()
  const [editor, setEditor] = useState<EditorView>()
  const [live, setLive] = useState<EditorState>()
  const [placed, setPlaced] = useState(false)
  const [saved, setSaved] = useState<EditorState>()
  const [dialog, setDialog] = useState<
    | 'table'
    | 'deleteTable'
    | 'color'
    | Exclude<Addition, 'divider' | 'subpages'>
  >()
  useInlineTokenClick(editor, session, (view, kind) => {
    setSaved(view.state)
    setDialog(kind)
  })
  const [space, setSpace] = useState<ReturnType<typeof menuPlacement>>()
  const [paint, setPaint] = useState<string | null>('#c03737')
  const pressed = useRef<
    { button: HTMLElement; state?: EditorState } | undefined
  >(undefined)
  function remember(button: HTMLElement) {
    pressed.current = { button, state: session.current?.commandView()?.state }
  }
  const prompt = useRef<string | number | undefined>(undefined)
  function dismissPrompt() {
    if (prompt.current !== undefined) toast.dismiss(prompt.current)
    prompt.current = undefined
  }
  const returnFocus = useRef(false)
  const state = menu || dialog ? saved : live
  const rejected = t('visual.targetChanged')
  const focus = () => session.current?.commandView()?.focus()
  useEffect(() => {
    let detach: (() => void) | undefined
    let frame: number
    const connect = () => {
      const view = session.current?.commandView()
      if (!view) return
      setEditor(view)
      const refresh = () => {
        if (view.isDestroyed) {
          detach?.()
          frame = requestAnimationFrame(connect)
          return
        }
        setLive(
          session.current?.commandView() === view ? view.state : undefined,
        )
        const active = inlineTargetPlaced(view)
        if (active) dismissPrompt()
        setPlaced(active)
      }
      const pointer = trackSelectionPointer(view.dom)
      setPointer(pointer)
      const unsubscribe = subscribeInlineTarget(view, refresh)
      detach = () => {
        pointer.destroy()
        unsubscribe()
      }
      refresh()
    }
    frame = requestAnimationFrame(connect)
    return () => {
      cancelAnimationFrame(frame)
      detach?.()
      dismissPrompt()
    }
  }, [session, composing])

  useEffect(() => {
    if (!menu) return
    const width = window.innerWidth
    function dismiss(event: Event) {
      if (
        event.type === 'resize' &&
        width === window.innerWidth &&
        navigator.maxTouchPoints
      )
        return
      setMenu(undefined)
      setAnchor(undefined)
      returnFocus.current = false
    }
    // A resize or page scroll invalidates the anchor. Never let a detached
    // submenu float above a different line or a replacement selection.
    const scroller = editor?.dom.closest('#scroll-container')
    window.addEventListener('resize', dismiss)
    scroller?.addEventListener('scroll', dismiss)
    return () => {
      window.removeEventListener('resize', dismiss)
      scroller?.removeEventListener('scroll', dismiss)
    }
  }, [menu, editor])

  function target(snapshot?: EditorState): EditorView | undefined {
    const view = session.current?.commandView()
    const status = inlineTargetStatus(view, snapshot)
    dismissPrompt()
    if (view && status === 'ready') return view
    if (view && status === 'offscreen' && revealInlineTarget(view, snapshot))
      toast.info(t('visual.revealTarget'), { id: 'inline-return-to-selection' })
    else if (status === 'unplaced')
      prompt.current = toast.info(t('visual.placeCaret'))
    else toast.error(rejected)
  }

  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || composing) return
      const view = session.current?.commandView()
      if (!view?.hasFocus() || event.target !== view.dom) return
      const altMenu = event.key === 'F10' && event.altKey && !event.shiftKey
      const selectionMenu =
        !view.state.selection.empty &&
        (event.key === 'ContextMenu' ||
          (event.key === 'F10' && event.shiftKey && !event.altKey))
      if ((altMenu || selectionMenu) && !event.ctrlKey && !event.metaKey) {
        if (
          document.querySelector(
            '[data-testid="live-link-tools"]:not([hidden])',
          )
        )
          return
        event.preventDefault()
        if (inlineTargetStatus(view) !== 'ready') {
          if (revealInlineTarget(view)) toast.info(t('visual.revealTarget'))
          return
        }
        // The visible selection toolbar handles Alt+F10 itself. Use a
        // temporary caret anchor for a collapsed or dismissed selection.
        if (more.current && !more.current.closest('[hidden]')) {
          if (selectionMenu)
            more.current.dispatchEvent(
              new KeyboardEvent('keydown', {
                key: 'Enter',
                bubbles: true,
                cancelable: true,
              }),
            )
          else more.current.focus({ preventScroll: true })
          return
        }
        const { left, bottom } = view.coordsAtPos(view.state.selection.head)
        returnFocus.current = false
        setPlaced(true)
        setLive(view.state)
        setAnchor({ left, top: bottom })
        setSaved(view.state)
        setSpace(undefined)
        setMenu('more')
        return
      }
      if (!(event.ctrlKey || event.metaKey)) return
      const action = shortcuts.get(getHotkeyComboFromEvent(event))
      if (!action) return
      event.preventDefault()
      const status = inlineTargetStatus(view)
      if (status !== 'ready') {
        if (status === 'offscreen' && revealInlineTarget(view))
          toast.info(t('visual.revealTarget'))
        return
      }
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
  }, [session, rejected, t, composing])

  function add(view: EditorView, kind: Addition) {
    if (!available(view.state, kind)) return
    if (kind === 'smartsheet') {
      onSheet?.({ view, state: view.state })
      return
    }
    if (kind === 'divider' || kind === 'subpages') {
      const ok =
        kind === 'divider'
          ? insertDividerBelow(view)
          : applyStructured(view, view.state, { kind })
      if (!ok) toast.error(rejected)
      returnFocus.current = true
      view.focus()
      return
    }
    setSaved(view.state)
    setDialog(kind)
  }

  function applyAlignment(view: EditorView, direction: Alignment) {
    if (!canAlign(view.state)) return
    alignParagraphs(direction)(
      view.state,
      (tr) => dispatchInline(view, tr),
      view,
    )
    returnFocus.current = true
    view.focus()
  }

  function insert(
    view: EditorView,
    action: VisualAction | Addition,
    below = false,
  ) {
    if (isAddition(action)) return add(view, action)
    if (action === 'link')
      openInlineLink(() => session.current?.commandView(), view.state, rejected)
    if (action === 'image' || action === 'attachment') picker?.(action, below)
    if (action === 'table') {
      setSaved(view.state)
      setDialog('table')
    }
  }

  function execute(
    action: Tool | 'applyColor' | 'unlink' | 'comment',
    snapshot?: EditorState,
  ) {
    if (composing) return
    const view = target(snapshot)
    if (!view) return
    if (action === 'comment') return onComment?.(view)
    if (action === 'color' || action === 'deleteTable') {
      setSaved(view.state)
      setDialog(action)
      return
    }
    if (action === 'applyColor') {
      const tr = prepareVisualTextColor(view.state, paint)
      if (tr) dispatchInline(view, tr)
    } else if (action === 'clear') clearInlineStyles(view)
    else if (action === 'unlink') {
      const { from, to } = view.state.selection
      dispatchInline(
        view,
        view.state.tr.removeMark(from, to, visualSchema.marks.link),
      )
    } else if (isVisualLineInsertion(action)) return insert(view, action)
    else runInlineCommand(view, action)
    returnFocus.current = true
    view.focus()
  }

  const format = placed && state ? visualFormatState(state) : undefined
  const inTable = !!(placed && state && isInTable(state))
  const rect = state && inTable && selectedRect(state)
  const color = placed && state && readVisualTextColor(state)
  const selected = !!(state && placed && !state.selection.empty)
  const showStyles =
    selected &&
    (format?.hasSelection || state?.selection instanceof CellSelection)
  const block = format?.block
  const activeBlocks =
    state &&
    block !== 'mixed' &&
    state.selection.$from.sameParent(state.selection.$to)
      ? activeLineFormats(state.selection.$from)
      : []
  const blockLabel =
    block && block !== 'mixed'
      ? t(`visual.command.${block}`)
      : t(
          block === 'mixed'
            ? 'visual.mixedFormats'
            : 'visual.command.paragraph',
        )
  const isMac = /Mac|iPhone|iPad|iPod/.test(navigator.platform)

  function info(action: VisualAction) {
    const name =
      action === 'quote' &&
      placed &&
      state &&
      isItemQuote(state.selection.$from)
        ? t('visual.unquote')
        : t(`visual.command.${action}`)
    const shortcut = hints.get(action)
    const needsPicker = action === 'image' || action === 'attachment'
    const mark = action in formatMarks || action === 'link'
    const checked = mark
      ? (format?.pressed[action as keyof typeof formatMarks] ?? false)
      : undefined
    const disabled =
      composing ||
      (needsPicker && !picker) ||
      ((placed || action === 'undo' || action === 'redo') &&
        (!state || !isVisualActionAvailable(state, action)))
    const title =
      !disabled &&
      activeBlocks.includes(action) &&
      action !== 'paragraph' &&
      action !== 'table' &&
      !(action === 'quote' && state && isItemQuote(state.selection.$from))
        ? t('visual.lineMenu.remove', { format: name })
        : name
    return {
      title,
      checked,
      disabled,
      current: block === action || activeBlocks.includes(action),
      hint: shortcut
        ? `${title} (${getShortcutDisplayLabel(shortcut, isMac)})`
        : title,
    }
  }

  function item(action: VisualAction, iconOnly = false) {
    const Icon = formatIcons[action]
    const { title, checked, disabled, current, hint } = info(action)
    return (
      <DropdownMenuItem
        key={action}
        data-testid={`live-command-${action}`}
        title={disabled ? hint + ' · ' + t('visual.restrictedFormat') : hint}
        textValue={title}
        aria-label={title}
        role={checked !== undefined ? 'menuitemcheckbox' : 'menuitem'}
        aria-checked={checked}
        aria-current={current || undefined}
        disabled={disabled}
        className={iconOnly ? 'justify-center px-1' : undefined}
        onSelect={() => execute(action, saved)}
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

  function restoreFocus(event: Event) {
    if (preserveDocumentFocus(event)) return
    if (returnFocus.current) {
      event.preventDefault()
      focus()
    } else if (dialog || useDialogsStore.getState().isAnyDialogOpen())
      event.preventDefault()
  }

  const colorDisabled =
    composing || (placed && (!state || !canApplyVisualTextColor(state)))
  const clearDisabled =
    composing || !state || !placed || !canClearInlineStyles(state)
  function button(
    action: Tool | 'applyColor' | 'comment',
    title: string,
    icon: React.ReactNode,
    disabled: boolean,
    hint = title,
    checked?: boolean | 'mixed',
    current = false,
  ) {
    return (
      <button
        key={action}
        data-tool={action === 'applyColor' ? 'color' : action}
        type="button"
        data-testid={'live-command-' + action}
        aria-label={title}
        title={
          disabled && placed
            ? hint + ' · ' + t('visual.restrictedFormat')
            : hint
        }
        aria-pressed={checked}
        data-local-escape=""
        aria-current={current || undefined}
        disabled={disabled}
        tabIndex={-1}
        onMouseDown={(e) => e.preventDefault()}
        onPointerDown={(event) => remember(event.currentTarget)}
        onPointerCancel={() => {
          pressed.current = undefined
        }}
        onKeyDown={(event) => {
          if (!event.repeat && (event.key === ' ' || event.key === 'Enter'))
            remember(event.currentTarget)
        }}
        onClick={(event) => {
          const held = pressed.current
          pressed.current = undefined
          if (held?.button === event.currentTarget && !held.state) return
          execute(
            action,
            held?.button === event.currentTarget ? held.state : undefined,
          )
        }}
      >
        {icon}
      </button>
    )
  }
  const tableTools = rect && (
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
          {icons('alignColumnLeft', 'alignColumnCenter', 'alignColumnRight')}
          {item('resetTableWidths')}
        </div>
      </div>
      <DropdownMenuSeparator />
      <div className="inline-command-menu__delete grid grid-cols-2">
        {items('deleteRow', 'deleteColumn', 'deleteTable')}
      </div>
    </>
  )
  function utilities(
    snapshot?: EditorState,
    line?: VisualLineTarget,
    layout = false,
  ) {
    const position = line?.doc.resolve(line.position)
    const canType =
      position?.parent.isTextblock && !position.parent.type.spec.code
    function place() {
      if (!line) return target(snapshot)
      const view = snapshot && commandTarget(session.current, snapshot)
      if (!view || line.doc !== view.state.doc) {
        toast.error(rejected)
        return
      }
      if (!position?.parent.isTextblock) return
      if (
        !inlineTargetPlaced(view) ||
        !position.sameParent(view.state.selection.$from)
      ) {
        const tr = view.state.tr.setSelection(
          TextSelection.create(line.doc, position.end()),
        )
        if (!dispatchInline(view, tr)) return
      }
      return target(view.state)
    }
    if (layout) {
      if (!snapshot || (line && (!canType || line.doc !== snapshot.doc)))
        return null
      const preview =
        position && !position.sameParent(snapshot.selection.$from)
          ? snapshot.apply(
              snapshot.tr.setSelection(
                TextSelection.create(snapshot.doc, position.end()),
              ),
            )
          : snapshot
      return (
        <AdditionItems
          state={preview}
          showAlign={!!line || !!anchor}
          choose={(kind) => {
            const view = place()
            if (view) add(view, kind)
          }}
          align={(direction) => {
            const view = place()
            if (view) applyAlignment(view, direction)
          }}
        />
      )
    }
    return (
      <>
        {line && canType && (
          <div
            className="inline-command-extra grid grid-cols-7"
            role="group"
            aria-label={t('visual.lineMenu.typing')}
          >
            {(
              [
                'bold',
                'italic',
                'underline',
                'strikethrough',
                'inlineCode',
                'applyColor',
                'color',
              ] as const
            ).map((action) => {
              const Icon =
                action === 'color'
                  ? ChevronDown
                  : action === 'applyColor'
                    ? Baseline
                    : formatIcons[action]
              const title =
                action === 'color'
                  ? t('visual.textColor.label')
                  : action === 'applyColor'
                    ? t('visual.applyColor')
                    : t('visual.command.' + action)
              const same =
                !!snapshot &&
                placed &&
                snapshot.selection.$from.sameParent(position)
              return (
                <DropdownMenuItem
                  key={action}
                  data-testid={'live-command-' + action}
                  title={title}
                  textValue={title}
                  aria-label={title}
                  className="justify-center px-0"
                  data-line-handoff={action === 'color' ? '' : undefined}
                  aria-current={
                    (same &&
                      action !== 'color' &&
                      action !== 'applyColor' &&
                      format?.pressed[action] === true) ||
                    undefined
                  }
                  onSelect={() => {
                    const view = place()
                    if (view) execute(action, view.state)
                  }}
                >
                  <Icon
                    aria-hidden
                    style={
                      action === 'applyColor'
                        ? { color: paint ?? 'currentColor' }
                        : undefined
                    }
                  />
                </DropdownMenuItem>
              )
            })}
          </div>
        )}
        <div className="inline-command-extra grid grid-cols-2">
          {(['undo', 'redo'] as const).map((action) => {
            const Icon = formatIcons[action]
            return (
              <DropdownMenuItem
                key={action}
                data-testid={'live-command-' + action}
                disabled={
                  !snapshot || !isVisualActionAvailable(snapshot, action)
                }
                onSelect={() => {
                  const view =
                    snapshot && commandTarget(session.current, snapshot)
                  if (!view) {
                    toast.error(rejected)
                    return
                  }
                  runInlineCommand(view, action)
                  returnFocus.current = true
                  view.focus()
                }}
              >
                <Icon aria-hidden />
                {t('visual.command.' + action)}
              </DropdownMenuItem>
            )
          })}
          {picker && (!line || canType) && (
            <DropdownMenuItem
              data-testid="live-command-files"
              data-line-handoff=""
              onSelect={() => {
                if (line) {
                  if (place()) picker('files', true)
                } else if (
                  snapshot &&
                  commandTarget(session.current, snapshot)
                ) {
                  picker('files')
                } else toast.error(rejected)
              }}
            >
              <FolderOpen aria-hidden />
              <span>{t('dialog.title', { ns: 'assets' })}</span>
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            data-testid="live-command-pastePlain"
            role="menuitemcheckbox"
            aria-checked={plainPastePending}
            className="odd:col-span-2"
            disabled={!!line && !position?.parent.isTextblock}
            onSelect={() => {
              if (!place()) return
              returnFocus.current = true
              session.current?.pastePlainOnce(!plainPastePending)
            }}
          >
            <ClipboardType aria-hidden />
            <span>{t('visual.pastePlainOnce')}</span>
          </DropdownMenuItem>
        </div>
      </>
    )
  }

  function overflow() {
    return (
      <>
        {inTable && anchor && tableTools}
        {!inTable && (
          <>
            <div className="inline-command-menu__target">{blockLabel}</div>
            {state && state.selection.$from.sameParent(state.selection.$to) && (
              <ListFormatHint position={state.selection.$from} />
            )}
            {state &&
              !state.selection.$from.sameParent(state.selection.$to) &&
              !isVisualActionAvailable(state, 'codeBlock') && (
                <div className="text-muted-foreground px-2 py-1 text-xs">
                  {t('visual.lineMenu.mixedHint')}
                </div>
              )}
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
            <div className="inline-command-extra grid grid-cols-2">
              {items(
                'bulletList',
                'orderedList',
                'taskList',
                'quote',
                'codeBlock',
                'table',
              )}
            </div>
          </>
        )}
        {utilities(saved, undefined, true)}
        {(!showStyles || anchor) && (
          <div className="inline-command-extra grid grid-cols-2">
            {items(
              'bold',
              'italic',
              'underline',
              'strikethrough',
              'inlineCode',
              'link',
            )}
            <DropdownMenuItem
              data-testid="live-command-applyColor"
              disabled={colorDisabled}
              onSelect={() => execute('applyColor', saved)}
            >
              <Baseline
                aria-hidden
                style={{ color: paint ?? 'currentColor' }}
              />
              {t('visual.applyColor')}
            </DropdownMenuItem>
            <DropdownMenuItem
              data-testid="live-command-color"
              disabled={colorDisabled}
              onSelect={() => execute('color', saved)}
            >
              <Baseline aria-hidden />
              {t('visual.textColor.label')}
            </DropdownMenuItem>
            <DropdownMenuItem
              data-testid="live-command-clear"
              disabled={clearDisabled}
              onSelect={() => execute('clear', saved)}
            >
              <RemoveFormatting aria-hidden />
              {t('visual.clearStyles')}
            </DropdownMenuItem>
          </div>
        )}
        <div className="inline-command-extra grid grid-cols-2">
          {items('image', 'attachment')}
          {selected && format?.pressed.link && (
            <DropdownMenuItem
              data-testid="live-command-unlink"
              disabled={!state || !isVisualActionAvailable(state, 'link')}
              onSelect={() => execute('unlink', saved)}
            >
              <Unlink aria-hidden />
              {t('visual.unlink')}
            </DropdownMenuItem>
          )}
        </div>
        {utilities(saved)}
      </>
    )
  }

  function dropdown(kind: 'table' | 'more' | 'align') {
    const isMore = kind === 'more'
    const isAlign = kind === 'align'
    const title = t(
      isAlign
        ? 'alignment.label'
        : isMore
          ? 'visual.moreCommands'
          : 'visual.command.table',
    )
    const trigger = isAlign ? align : isMore ? more : table
    const AlignmentIcon =
      alignIcons[isAlign && state ? (readAlignment(state) ?? 'left') : 'left']
    return (
      <DropdownMenu
        key={kind}
        modal={false}
        open={menu === kind}
        onOpenChange={(open) => {
          if (!open) {
            setMenu((current) => (current === kind ? undefined : current))
            if (anchor) setAnchor(undefined)
            return
          }
          const view = session.current?.commandView()
          if (!view || !trigger.current || !target(view.state)) return
          returnFocus.current = false
          setSaved(view.state)
          setSpace(menuPlacement(view, trigger.current, isAlign ? 240 : 320))
          setMenu(kind)
        }}
      >
        <DropdownMenuTrigger asChild disabled={composing}>
          <button
            ref={trigger}
            type="button"
            data-tool={kind}
            title={title}
            aria-label={title}
            data-testid={
              isAlign
                ? 'live-command-align'
                : isMore
                  ? 'live-commands'
                  : 'live-command-table'
            }
            tabIndex={-1}
            className={anchor ? 'inline-key-anchor' : undefined}
            style={anchor}
          >
            {isAlign ? (
              <AlignmentIcon aria-hidden />
            ) : isMore ? (
              <Ellipsis aria-hidden />
            ) : (
              <formatIcons.table aria-hidden />
            )}
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align={anchor ? 'start' : 'end'}
          sideOffset={6}
          collisionPadding={8}
          data-testid={
            isAlign
              ? 'live-align-menu'
              : isMore
                ? 'live-command-menu'
                : 'live-table-menu'
          }
          aria-label={title}
          className={isAlign ? menuClass + ' inline-align-menu' : menuClass}
          onKeyDown={moveAcross}
          {...space}
          onEscapeKeyDown={() => {
            if (saved && commandTarget(session.current, saved))
              returnFocus.current = true
          }}
          onCloseAutoFocus={restoreFocus}
        >
          {isAlign && saved ? (
            <AlignmentItems
              state={saved}
              choose={(direction) => {
                const view = target(saved)
                if (view) applyAlignment(view, direction)
              }}
            />
          ) : isMore ? (
            overflow()
          ) : (
            tableTools
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    )
  }

  function direct(tool: Tool) {
    if (tool === 'color')
      return (
        <span key={tool} className="inline-paint">
          {button(
            'applyColor',
            t('visual.applyColor'),
            <span aria-hidden style={{ borderColor: paint ?? 'currentColor' }}>
              A
            </span>,
            colorDisabled,
            t('visual.applyColor') +
              ' · ' +
              (paint ?? t('visual.textColor.default')),
            !!color,
          )}
          {button(
            'color',
            t('visual.textColor.label'),
            <ChevronDown aria-hidden />,
            colorDisabled,
          )}
        </span>
      )
    if (tool === 'clear')
      return button(
        tool,
        t('visual.clearStyles'),
        <RemoveFormatting aria-hidden />,
        clearDisabled,
      )
    const Icon = formatIcons[tool]
    const { title, hint, disabled, checked, current } = info(tool)
    return button(
      tool,
      title,
      <Icon aria-hidden />,
      disabled,
      hint,
      checked,
      current,
    )
  }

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
          suppressed={selected || !!dialog || !!menu || !live}
          onOpenChange={(open) => setLineState(open ? editor.state : undefined)}
          layoutItems={(line) => utilities(lineState, line, true)}
          extraItems={(line) => utilities(lineState, line)}
          canApply={(target, action) =>
            (!!picker || (action !== 'image' && action !== 'attachment')) &&
            !!prepareVisualLineAction(editor.state, target, action)
          }
          apply={(line, action) => {
            if (session.current?.commandView() !== editor) return false
            const tr = prepareVisualLineAction(editor.state, line, action)
            if (!tr) return false
            if (isVisualLineInsertion(action)) {
              // A hover menu explicitly targets a line. The editor's implicit
              // first position is not a caret placed by the user.
              if (!tr.selectionSet && !inlineTargetPlaced(editor)) {
                tr.setSelection(
                  TextSelection.create(
                    tr.doc,
                    tr.doc.resolve(line.position).end(),
                  ),
                )
              }
              if (tr.selectionSet && !dispatchInline(editor, tr)) return false
              if (!target(editor.state)) return false
              insert(editor, action, true)
              return true
            }
            return dispatchInline(editor, tr.scrollIntoView())
          }}
        />
      )}
      <InlineSlashMenu session={session} open={insert} />
      {anchor
        ? createPortal(dropdown('more'), document.body)
        : editor &&
          !editor.isDestroyed &&
          live &&
          !linkPreview &&
          !composing &&
          !dialog &&
          !lineState &&
          (selected || inTable) && (
            <InlineSelectionBar
              selectionPointer={pointer}
              view={editor}
              selection={live.selection}
              menuOpen={!!menu}
            >
              {inTable && dropdown('table')}
              {showStyles && (
                <>
                  {(
                    [
                      'bold',
                      'italic',
                      'underline',
                      'strikethrough',
                      'inlineCode',
                    ] as const
                  ).map(direct)}
                  <span className="inline-divider" aria-hidden />
                  {direct('link')}
                  {direct('color')}
                  {state && canAlign(state) && dropdown('align')}
                  {direct('clear')}
                </>
              )}
              {selected &&
                onComment &&
                button(
                  'comment',
                  t('discussion.add'),
                  <MessageSquarePlus />,
                  composing,
                )}
              {dropdown('more')}
            </InlineSelectionBar>
          )}
      {editor &&
        !editor.isDestroyed &&
        saved &&
        (dialog === 'date' || dialog === 'emoji' || dialog === 'status') && (
          <InlineTokenDialog
            kind={dialog}
            view={editor}
            state={saved}
            session={session}
            onClose={() => setDialog(undefined)}
          />
        )}
      {editor &&
        !editor.isDestroyed &&
        saved &&
        (dialog === 'callout' || dialog === 'toggle') && (
          <StructuredBlockDialog
            kind={dialog}
            view={editor}
            state={saved}
            session={session}
            onClose={() => setDialog(undefined)}
          />
        )}
      {editor &&
        !editor.isDestroyed &&
        saved &&
        pageId &&
        (dialog === 'columns' ||
          dialog === 'video' ||
          dialog === 'carousel') && (
          <LayoutBlockDialog
            kind={dialog}
            pageId={pageId}
            view={editor}
            state={saved}
            session={session}
            onClose={() => setDialog(undefined)}
          />
        )}
      {editor && !editor.isDestroyed && saved && dialog === 'equation' && (
        <EquationDialog
          view={editor}
          state={saved}
          session={session}
          onClose={() => setDialog(undefined)}
        />
      )}
      {editor && !editor.isDestroyed && saved && isDiagramKind(dialog) && (
        <DiagramDialog
          kind={dialog}
          view={editor}
          state={saved}
          session={session}
          onClose={() => setDialog(undefined)}
        />
      )}
      {dialog === 'table' && (
        <VisualTableSizePicker
          replaceEmpty={saved?.selection.$from.parent.content.size === 0}
          session={{
            handle: { focus },
            closeTablePicker: () => setDialog(undefined),
            createTable(rows, columns, placement) {
              setDialog(undefined)
              const view = target(saved)
              if (view)
                runInlineCommand(
                  view,
                  'table',
                  insertVisualTable(rows, columns, placement),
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
            const view = target(saved)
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
              const view = target(saved)
              const tr = view && prepareVisualTextColor(state, color)
              if (!view) return false
              if (color) setPaint(color)
              return !!tr && dispatchInline(view, tr)
            },
          }}
        />
      )}
    </>
  )
}
