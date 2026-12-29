import type { AssetPickerMode } from '../assets/AssetManager'
import {
  ListFormatHint,
  VisualLineHandle,
} from '../editor/visual/VisualLineHandle'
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
  ChevronsRight,
  RemoveFormatting,
  Unlink,
} from 'lucide-react'
import { TextSelection, type EditorState } from 'prosemirror-state'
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
  isItemQuote,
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
import {
  groups,
  menuPlacement,
  toolbarKeys,
  useInlineToolbar,
  type Tool,
} from './inlineToolbar'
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
  const { bar, visible, menu, setMenu } = useInlineToolbar()
  const [editor, setEditor] = useState<EditorView>()
  const [live, setLive] = useState<EditorState>()
  const [placed, setPlaced] = useState(false)
  const [saved, setSaved] = useState<EditorState>()
  const [dialog, setDialog] = useState<'table' | 'deleteTable' | 'color'>()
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
  const keyboard = useRef(false)
  const state = menu || dialog ? saved : live
  const label = t('visual.inlineCommands')
  const rejected = t('visual.targetChanged')
  const focus = () => session.current?.commandView()?.focus()
  const more = useRef<HTMLButtonElement>(null)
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
      detach = subscribeInlineTarget(view, refresh)
      refresh()
    }
    frame = requestAnimationFrame(connect)
    return () => {
      cancelAnimationFrame(frame)
      detach?.()
      dismissPrompt()
    }
  }, [session, composing])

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
      if (
        event.altKey &&
        event.key === 'F10' &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.shiftKey
      ) {
        if (
          document.querySelector(
            '[data-testid="live-link-tools"]:not([hidden])',
          )
        )
          return
        if (bar.current) bar.current.dataset.keyboard = ''
        event.preventDefault()
        const bold = bar.current?.querySelector<HTMLButtonElement>(
          '[data-testid="live-command-bold"]',
        )
        if (!bold) {
          keyboard.current = true
          more.current?.dispatchEvent(
            new KeyboardEvent('keydown', {
              key: 'Enter',
              bubbles: true,
              cancelable: true,
            }),
          )
        } else
          (bold.disabled ? more.current : bold)?.focus({ preventScroll: true })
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
  }, [session, rejected, t, composing, bar])

  function insert(view: EditorView, action: VisualAction) {
    if (action === 'link')
      openInlineLink(() => session.current?.commandView(), view.state, rejected)
    if (action === 'image' || action === 'attachment') picker?.(action)
    if (action === 'table') {
      setSaved(view.state)
      setDialog('table')
    }
  }

  function execute(
    action: Exclude<Tool, 'block'> | 'applyColor' | 'unlink',
    snapshot?: EditorState,
  ) {
    if (composing) return
    const view = target(snapshot)
    if (!view) return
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
  const block = format?.block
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
    const title =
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
    return {
      title,
      checked,
      disabled,
      current: block === action,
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
    action: Exclude<Tool, 'block'> | 'applyColor',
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
        tabIndex={action === 'bold' ? 0 : -1}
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
  const headings = [
    'paragraph',
    'heading1',
    'heading2',
    'heading3',
    'heading4',
    'heading5',
    'heading6',
  ] as const
  function extra(tool: Tool) {
    if (tool === 'block')
      return items(...headings.filter((action) => !visible.has(action)))
    if (tool === 'color' || tool === 'clear') {
      const isColor = tool === 'color'
      const Icon = isColor ? Baseline : RemoveFormatting
      return (
        <DropdownMenuItem
          key={tool}
          data-testid={'live-command-' + tool}
          disabled={isColor ? colorDisabled : clearDisabled}
          onSelect={() => execute(tool, saved)}
        >
          <Icon aria-hidden />
          <span>
            {t(isColor ? 'visual.textColor.label' : 'visual.clearStyles')}
          </span>
        </DropdownMenuItem>
      )
    }
    if (tool === 'table' && inTable) return null
    return item(tool)
  }
  function overflow() {
    return (
      <>
        {inTable && !visible.has('table') && tableTools}
        {groups.map((group) => {
          const hidden = group.filter(
            (tool) =>
              !visible.has(tool) &&
              !tool.startsWith('heading') &&
              !(inTable && (tool === 'block' || tool === 'table')),
          )
          if (!hidden.length) return null
          return (
            <div
              key={group[0]}
              className="inline-command-extra grid grid-cols-2"
            >
              {hidden.map((tool) =>
                tool === 'block' ? (
                  <div key={tool} className="col-span-2 grid grid-cols-2">
                    {extra(tool)}
                  </div>
                ) : (
                  extra(tool)
                ),
              )}
            </div>
          )
        })}
        <div className="inline-command-extra grid grid-cols-2">
          {!inTable && item('codeBlock')}
          {picker && (
            <DropdownMenuItem
              data-testid="live-command-files"
              onSelect={() => picker('files')}
            >
              <FolderOpen aria-hidden="true" />
              <span>{t('dialog.title', { ns: 'assets' })}</span>
            </DropdownMenuItem>
          )}
          {format?.pressed.link && state && !state.selection.empty && (
            <DropdownMenuItem
              data-testid="live-command-unlink"
              disabled={!isVisualActionAvailable(state, 'link')}
              onSelect={() => execute('unlink', saved)}
            >
              <Unlink aria-hidden />
              <span>{t('visual.unlink')}</span>
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            data-testid="live-command-pastePlain"
            role="menuitemcheckbox"
            aria-checked={plainPastePending}
            className="odd:col-span-2"
            onSelect={() => {
              if (!target(saved)) return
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

  function dropdown(kind: 'block' | 'table' | 'more') {
    const isBlock = kind === 'block'
    const isMore = kind === 'more'
    const title = isBlock
      ? t('visual.blockFormats') + ' · ' + blockLabel
      : isMore
        ? t('visual.moreCommands')
        : t('visual.command.table')
    const testId = isMore ? 'live-commands' : 'live-command-' + kind
    return (
      <DropdownMenu
        key={kind}
        modal={false}
        open={menu === kind}
        onOpenChange={(open) => {
          if (!open) {
            setMenu((current) => (current === kind ? undefined : current))
            return
          }
          const view = session.current?.commandView()
          const trigger = bar.current?.querySelector<HTMLElement>(
            '[data-testid="' + testId + '"]',
          )
          returnFocus.current = false
          setSaved(view?.state)
          setSpace(
            view && trigger && inlineTargetStatus(view) === 'ready'
              ? menuPlacement(view, trigger, isBlock ? 192 : 320)
              : undefined,
          )
          setMenu(kind)
        }}
      >
        <DropdownMenuTrigger
          asChild
          disabled={composing || (isBlock && inTable)}
        >
          <button
            type="button"
            data-tool={kind}
            title={isBlock && inTable ? t('visual.restrictedFormat') : title}
            aria-label={title}
            data-testid={testId}
            ref={isMore ? more : undefined}
            tabIndex={
              isMore && (!visible.has('bold') || info('bold').disabled) ? 0 : -1
            }
            aria-current={kind === 'table' || undefined}
          >
            {isBlock ? (
              <>
                <span className="truncate">{blockLabel}</span>
                <ChevronDown aria-hidden />
              </>
            ) : isMore ? (
              <ChevronsRight aria-hidden />
            ) : (
              <formatIcons.table aria-hidden />
            )}
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          sideOffset={6}
          collisionPadding={8}
          data-testid={isMore ? 'live-command-menu' : 'live-' + kind + '-menu'}
          aria-label={title}
          className={menuClass + (isBlock ? ' inline-block-choices' : '')}
          onKeyDown={moveAcross}
          {...space}
          onEscapeKeyDown={() => {
            if (
              saved &&
              (!saved.selection.empty || keyboard.current) &&
              commandTarget(session.current, saved)
            )
              returnFocus.current = true
          }}
          onCloseAutoFocus={(event) => {
            keyboard.current = false
            restoreFocus(event)
          }}
          onFocusCapture={(event) => {
            if (
              isMore &&
              keyboard.current &&
              event.target === event.currentTarget
            ) {
              const node = event.currentTarget
              requestAnimationFrame(() =>
                node
                  .querySelector<HTMLElement>(
                    '[data-testid="live-command-bold"]:not([data-disabled])',
                  )
                  ?.focus(),
              )
            }
          }}
        >
          {!inTable &&
            placed &&
            state &&
            state.selection.$from.sameParent(state.selection.$to) && (
              <ListFormatHint position={state.selection.$from} />
            )}
          {isBlock
            ? items(...headings.filter((action) => !visible.has(action)))
            : isMore
              ? overflow()
              : tableTools}
        </DropdownMenuContent>
      </DropdownMenu>
    )
  }

  function direct(tool: Tool) {
    if (tool === 'block' || (tool === 'table' && inTable)) return dropdown(tool)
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
          canApply={(target, action) =>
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
              insert(editor, action)
              return true
            }
            return dispatchInline(editor, tr.scrollIntoView())
          }}
        />
      )}
      <InlineSlashMenu session={session} open={insert} />
      <div
        ref={bar}
        role="toolbar"
        aria-label={label}
        aria-keyshortcuts="Alt+F10"
        className="inline-toolbar"
        data-testid="live-toolbar"
        onKeyDown={(event) => toolbarKeys(event, focus)}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget))
            delete event.currentTarget.dataset.keyboard
        }}
      >
        {groups.map((group) => {
          const shown = group.filter((tool) => visible.has(tool))
          return shown.length ? (
            <div className="inline-tool-group" key={group[0]}>
              {shown.map(direct)}
            </div>
          ) : null
        })}
        {dropdown('more')}
      </div>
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
