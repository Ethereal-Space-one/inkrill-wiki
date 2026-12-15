import { baseKeymap, chainCommands, newlineInCode } from 'prosemirror-commands'
import {
  closeHistory,
  history,
  isHistoryTransaction,
  redoDepth,
  undoDepth,
} from 'prosemirror-history'
import { keymap } from 'prosemirror-keymap'
import { DOMParser, type ParseOptions } from 'prosemirror-model'
import {
  EditorState,
  Selection,
  TextSelection,
  type Command,
  type Transaction,
} from 'prosemirror-state'
import {
  deleteCellSelection,
  goToNextCell,
  tableEditing,
} from 'prosemirror-tables'
import { EditorView } from 'prosemirror-view'
import type {
  DocumentEditorHandle,
  DocumentEditorProps,
} from '../documentEditor'
import { historyCursor, type HistoryDirection } from '../documentHistory'
import {
  createVisualDraftWriter,
  readVisualDraft,
  visualSchema,
  writeVisualDraft,
} from './model'
import {
  actions,
  backspaceListItem,
  changeCodeIndent,
  changeListIndent,
  enterListItem,
  exitEmptyQuote,
  isVisualActionAvailable,
  joinParagraphAfterList,
  removeEmptyParagraph,
  retainEditedListOrigin,
  slashFormats,
  type VisualAction,
} from './visualCommands'
import {
  preserveInlineInput,
  sharedInlineMarks,
  finishInlineInput,
} from './visualInlineInput'
import {
  keepVisualUploads,
  markdownSlice,
  safeVisualUrl,
  visualInput,
} from './visualInput'
import {
  isVisualLineInsertion,
  prepareVisualLineAction,
  type VisualLineAction,
  type VisualLineTarget,
} from './visualLineCommands'
import { visualNodeViews, type VisualWidget } from './visualNodeViews'
import { mapEditorSelection } from './visualSourceSelection'
import { visualOrderedListNumbers } from './visualOrderedListNumbers'
import { insertVisualTable } from './visualTableCommands'
import { createVisualTableResizing } from './visualTableResize'
import {
  canApplyVisualTextColor,
  prepareVisualTextColor,
  readVisualTextColor,
} from './visualTextColorCommands'

// In the live DOM, Markdown soft breaks are literal newlines. ProseMirror's
// default reparse converts them into hard_break nodes and can replace the IME
// text node mid-composition. Leave clipboard parsing and code block conversion
// on their original rules.
class VisualDOMParser extends DOMParser {
  override parse(dom: globalThis.Node, options: ParseOptions = {}) {
    return super.parse(
      dom,
      options.topNode?.isTextblock
        ? { ...options, preserveWhitespace: 'full' }
        : options,
    )
  }
}

const domParser = new VisualDOMParser(
  visualSchema,
  DOMParser.fromSchema(visualSchema).rules,
)

type SlashQuery = { from: number; to: number; query: string }
type FormatMenu = SlashQuery & {
  origin: EditorState
  active: number
  items: VisualAction[]
}

export type VisualSessionState = {
  editor: EditorState
  menu: FormatMenu | null
  tablePickerOpen: boolean
  failed: boolean
  composing: boolean
}

type SessionOptions = Pick<
  DocumentEditorProps,
  'onChange' | 'onOpenAssets' | 'onOpenLink' | 'onOpenSource' | 'historyBridge'
> & {
  update: (state: VisualSessionState) => void
  commandLabel: (action: VisualAction) => string
  menuId: string
  label: string
  uploadingLabel: () => string
  upload: (file: File) => Promise<string | undefined>
  uploadFinished: (fileName: string, inserted: boolean) => void
  addWidget: (widget: VisualWidget) => () => void
  onTablePasteError?: Parameters<typeof visualInput>[0]['onTablePasteError']
}

const { marks, nodes } = visualSchema

export function openVisualSession(
  host: HTMLElement,
  initialValue: string,
  options: SessionOptions,
) {
  const draft = readVisualDraft(initialValue)
  const write = createVisualDraftWriter(draft)
  const tableResize = createVisualTableResizing()
  let markdown = initialValue
  let failed = false
  let menu: FormatMenu | null = null
  let tablePicker: { query: FormatMenu | null } | null = null
  let dismissSelection: (() => boolean) | undefined
  let composingFrom: EditorState | null = null
  let compositionTimer: ReturnType<typeof setTimeout> | undefined

  function update() {
    const active = menu?.items[menu.active]
    if (menu) view.dom.setAttribute('aria-controls', options.menuId)
    else view.dom.removeAttribute('aria-controls')
    if (active)
      view.dom.setAttribute(
        'aria-activedescendant',
        `${options.menuId}-${active}`,
      )
    else view.dom.removeAttribute('aria-activedescendant')
    options.update({
      editor: view.state,
      failed,
      menu,
      tablePickerOpen: tablePicker !== null,
      composing: composingFrom !== null,
    })
  }

  function reject(previous: EditorState) {
    failed = true
    menu = null
    view.updateState(previous)
    update()
    return false
  }

  function commit(
    previous: EditorState,
    next: EditorState,
    uiEvent?: string,
    fromHistory = false,
  ) {
    if (!previous.doc.eq(next.doc)) {
      let updated: string
      try {
        updated = write(next.doc)
      } catch {
        return reject(previous)
      }
      view.updateState(next)
      failed = false
      if (!fromHistory) options.historyBridge?.clearRedo()
      if (updated !== markdown) {
        markdown = updated
        options.onChange(updated)
      }
    } else {
      view.updateState(next)
    }
    const query = readSlash(next)
    if (
      query &&
      !uiEvent &&
      previous.doc !== next.doc &&
      previous.selection.$from.parentOffset === 0 &&
      previous.selection.empty &&
      !readSlash(previous)
    ) {
      menu = {
        ...query,
        origin: previous,
        active: 0,
        items: matchingFormats(next, query.query, options.commandLabel),
      }
    } else if (
      query &&
      menu &&
      query.from === menu.from &&
      (query.to === menu.to || previous.doc !== next.doc)
    ) {
      const items = matchingFormats(next, query.query, options.commandLabel)
      menu = {
        ...query,
        origin: menu.origin,
        active:
          query.query === menu.query
            ? Math.min(menu.active, Math.max(0, items.length - 1))
            : 0,
        items,
      }
    } else {
      menu = null
    }
    update()
    return true
  }

  function applyTransaction(
    state: EditorState,
    tr: Transaction,
    isolate: boolean,
  ) {
    const next = state.applyTransaction(isolate ? closeHistory(tr) : tr).state
    return isolate && tr.docChanged ? next.apply(closeHistory(next.tr)) : next
  }

  function dispatch(transaction: Transaction, isolate = false) {
    const { tr, resized } = tableResize.prepare(view, transaction)
    const previous = view.state
    let next: EditorState
    try {
      if (!isolate && !resized && !composingFrom)
        preserveInlineInput(previous, tr)
      next = applyTransaction(previous, tr, isolate || resized)
    } catch {
      return reject(previous)
    }
    retainEditedListOrigin(tr)
    if (composingFrom) {
      // ProseMirror may flush the final selection change after compositionstart.
      if (previous.doc === composingFrom.doc) composingFrom = previous
      view.updateState(next)
      return true
    }
    return commit(
      previous,
      next,
      tr.getMeta('uiEvent'),
      isHistoryTransaction(tr),
    )
  }

  function dispatchFormat(tr: Transaction) {
    return dispatch(tr, true)
  }

  const asFormat =
    (command: Command): Command =>
    (state, dispatch, view) =>
      command(state, dispatch && dispatchFormat, view)

  function canEditTextColor() {
    return (
      !view.isDestroyed && view.editable && !composingFrom && !view.composing
    )
  }

  function canSetTextColor() {
    return canEditTextColor() && canApplyVisualTextColor(view.state)
  }

  function getTextColor() {
    return canEditTextColor() ? readVisualTextColor(view.state) : null
  }

  function setTextColor(color: string | null) {
    if (!canEditTextColor()) return false
    const tr = prepareVisualTextColor(view.state, color)
    if (!tr) return false
    menu = null
    return dispatchFormat(tr)
  }

  function canMoveHistory(direction: HistoryDirection) {
    const depth = direction === 'undo' ? undoDepth : redoDepth
    return (
      depth(view.state) > 0 ||
      (options.historyBridge?.canRestore(direction) ?? false)
    )
  }

  function moveHistory(direction: HistoryDirection): boolean {
    if (composingFrom || view.composing) return false
    const moved =
      (actions[direction]?.(view.state, dispatch, view) ?? false) ||
      (options.historyBridge?.restore(direction) ?? false)
    if (!moved) update()
    return moved
  }

  function captureHistory() {
    const capture = (direction: HistoryDirection, depth: typeof undoDepth) =>
      historyCursor(
        view.state,
        depth,
        (state) => {
          let next: EditorState | undefined
          actions[direction]?.(state, (tr) => {
            next = state.apply(tr)
          })
          return next
        },
        (state) => writeVisualDraft(draft, state.doc),
      )
    return {
      undo: capture('undo', undoDepth),
      redo: capture('redo', redoDepth),
    }
  }

  function finishComposition(cancelled: boolean) {
    if (!composingFrom || view.isDestroyed || view.composing) return
    const previous = composingFrom
    composingFrom = null
    // Chrome can end a cancelled candidate by deleting the original selection.
    // Restore the selection and its undo stack only for that exact deletion.
    if (
      cancelled &&
      previous.selection instanceof TextSelection &&
      !previous.selection.empty &&
      previous.tr.deleteSelection().doc.eq(view.state.doc)
    ) {
      view.updateState(previous)
      update()
      return
    }
    commit(previous, finishInlineInput(previous, view.state))
  }

  function dismissEscape() {
    if (composingFrom || view.composing) return true
    if (!menu) return dismissSelection?.() ?? false
    menu = null
    update()
    return true
  }

  function openDialog(action: VisualAction) {
    if (action === 'link') options.onOpenLink()
    if (action === 'image' || action === 'attachment')
      options.onOpenAssets(action)
  }

  function run(action: VisualAction) {
    if (composingFrom) return
    if (action === 'undo' || action === 'redo') {
      moveHistory(action)
      view.focus()
      return
    }
    if (!isVisualActionAvailable(view.state, action)) return
    if (action === 'table') return openTablePicker(null)
    menu = null
    const command = actions[action]
    if (command) {
      command(view.state, dispatchFormat, view)
      view.focus()
    } else {
      update()
      openDialog(action)
    }
  }

  function lineTransaction(target: VisualLineTarget, action: VisualLineAction) {
    if (!view.editable || view.isDestroyed || composingFrom || view.composing)
      return null
    return prepareVisualLineAction(view.state, target, action)
  }

  function canApplyLine(target: VisualLineTarget, action: VisualLineAction) {
    return lineTransaction(target, action) !== null
  }

  function applyLine(target: VisualLineTarget, action: VisualLineAction) {
    const tr = lineTransaction(target, action)
    if (!tr) return false
    menu = null
    if (isVisualLineInsertion(action)) {
      if (tr.selectionSet && !dispatch(tr)) return false
      if (action === 'table') openTablePicker(null)
      else openDialog(action)
      return true
    }
    const applied = dispatchFormat(tr)
    if (applied) view.focus()
    return applied
  }

  function openTablePicker(query: FormatMenu | null) {
    menu = null
    tablePicker = { query }
    update()
  }

  function closeTablePicker() {
    if (!tablePicker) return
    tablePicker = null
    update()
  }

  function createTable(rows: number, columns: number) {
    if (!tablePicker || composingFrom || view.composing) return
    const { query } = tablePicker
    closeTablePicker()
    const command = insertVisualTable(rows, columns)
    if (query) {
      const slash = readSlash(view.state)
      if (
        slash?.from === query.from &&
        slash.to === query.to &&
        slash.query === query.query
      ) {
        applyMenuAction(query, 'table', command)
      }
      return
    }
    command(view.state, dispatchFormat, view)
  }

  function pick(action: VisualAction) {
    if (!menu?.items.includes(action) || composingFrom) return
    if (action === 'table') return openTablePicker(menu)
    const chosenMenu = menu
    menu = null
    applyMenuAction(chosenMenu, action, actions[action])
  }

  function applyMenuAction(
    chosenMenu: FormatMenu,
    action: VisualAction,
    command?: Command,
  ) {
    const { from, to, origin } = chosenMenu
    const current = view.state
    const removed = current.tr.delete(from, to)

    if (removed.doc.eq(origin.doc)) {
      // An accepted query is part of the command, not separately undoable text.
      let next = origin.apply(
        origin.tr.setSelection(
          Selection.fromJSON(origin.doc, removed.selection.toJSON()),
        ),
      )
      if (command)
        command(
          next,
          (tr) => {
            removed.mapping.appendMapping(tr.mapping)
            next = applyTransaction(next, tr, true)
          },
          view,
        )
      next = next.apply(keepVisualUploads(current, removed.mapping, next.tr))
      if (!commit(current, next, 'format')) return
    } else {
      // Keep independent document changes (for example a finished upload).
      const afterQuery = EditorState.create({
        doc: removed.doc,
        selection: removed.selection,
      })
      command?.(
        afterQuery,
        (edit) => {
          for (const step of edit.steps) removed.step(step)
          if (edit.selectionSet)
            removed.setSelection(
              Selection.fromJSON(removed.doc, edit.selection.toJSON()),
            )
          if (edit.storedMarksSet) removed.setStoredMarks(edit.storedMarks)
        },
        view,
      )
      if (!dispatchFormat(removed.scrollIntoView())) return
    }

    if (command) view.focus()
    else openDialog(action)
  }

  function menuKey(event: KeyboardEvent) {
    if (
      !menu ||
      composingFrom ||
      view.composing ||
      event.isComposing ||
      event.keyCode === 229
    )
      return false
    if (event.key === 'Escape') return dismissEscape()
    if (event.key === 'Enter') {
      const current = menu.items[menu.active]
      if (!current) {
        dismissEscape()
        return false
      }
      pick(current)
      return true
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const { length } = menu.items
      if (!length) return false
      menu = {
        ...menu,
        active:
          (menu.active + (event.key === 'ArrowDown' ? 1 : length - 1)) % length,
      }
      update()
      return true
    }
    return false
  }

  const input = visualInput({
    upload: options.upload,
    finished: options.uploadFinished,
    label: options.uploadingLabel,
    dispatch: dispatchFormat,
    onTablePasteError: options.onTablePasteError,
  })
  const view: EditorView = new EditorView(host, {
    state: EditorState.create({
      doc: draft.doc,
      plugins: [
        history(),
        input.plugin,
        keymap({
          'Mod-z': () => moveHistory('undo'),
          'Shift-Mod-z': () => moveHistory('redo'),
          'Mod-y': () => moveHistory('redo'),
          Backspace: asFormat(
            chainCommands(
              deleteCellSelection,
              backspaceListItem,
              removeEmptyParagraph,
              joinParagraphAfterList,
            ),
          ),
          Delete: asFormat(deleteCellSelection),
          Tab: asFormat(
            chainCommands(
              goToNextCell(1),
              changeCodeIndent(false),
              changeListIndent(false),
            ),
          ),
          'Shift-Tab': asFormat(
            chainCommands(
              goToNextCell(-1),
              changeCodeIndent(true),
              changeListIndent(true),
            ),
          ),
          Enter: asFormat(
            chainCommands(
              insertDivider,
              exitEmptyQuote,
              enterListItem,
              goToNextCell(1),
            ),
          ),
          'Shift-Enter': chainCommands(newlineInCode, insertHardBreak),
        }),
        keymap(baseKeymap),
        tableResize.plugin,
        tableEditing(),
        visualOrderedListNumbers,
      ],
    }),
    domParser,
    dispatchTransaction: dispatch,
    attributes: {
      role: 'textbox',
      'aria-multiline': 'true',
      'aria-label': options.label,
    },
    handleKeyDown: (_view, event) => menuKey(event),
    handleDOMEvents: {
      ...input.handleDOMEvents,
      beforeinput(_view, event) {
        const direction =
          event.inputType === 'historyUndo'
            ? 'undo'
            : event.inputType === 'historyRedo'
              ? 'redo'
              : undefined
        if (!direction) return false
        event.preventDefault()
        moveHistory(direction)
        return true
      },
      compositionstart() {
        clearTimeout(compositionTimer)
        composingFrom ??= view.state
        update()
        return false
      },
      compositionend(_view, event) {
        // The editor reads the final native composition mutation after this event.
        compositionTimer = setTimeout(finishComposition, 0, event.data === '')
        return false
      },
      blur() {
        if (menu) {
          menu = null
          update()
        }
        return false
      },
    },
    transformPastedHTML: input.transformPastedHTML,
    transformPasted: input.transformPasted,
    clipboardSerializer: input.clipboardSerializer,
    handlePaste: input.handlePaste,
    nodeViews: visualNodeViews(
      draft,
      options.addWidget,
      options.onOpenSource,
      () => reject(view.state),
      dispatchFormat,
    ),
  })

  const handle: DocumentEditorHandle = {
    captureHistory,
    moveHistory,
    getSourceSelection() {
      const { doc, selection } = view.state
      if (!(selection instanceof TextSelection)) return
      return mapEditorSelection(
        markdown,
        doc,
        selection.anchor,
        selection.head,
        'source',
      )
    },
    selectSourceRange(from, to) {
      // A user may already have clicked or selected text in the new editor
      // before the mode switch's scheduled focus restoration runs.
      if (view.hasFocus() || view.composing) return
      view.focus()
      const { doc, tr } = view.state
      const mapped = mapEditorSelection(markdown, doc, from, to, 'visual')
      if (mapped) {
        const selection = TextSelection.create(doc, mapped.from, mapped.to)
        view.dispatch(tr.setSelection(selection).scrollIntoView())
      }
    },
    getSelectedText() {
      const { from, to } = view.state.selection
      return view.state.doc.textBetween(from, to, '\n')
    },
    getSelectedLinkHref() {
      const { from, to } = view.state.selection
      return marks.link.isInSet(sharedInlineMarks(view.state.doc, from, to))
        ?.attrs.href
    },
    insertMarkdown(fragment) {
      if (composingFrom) return false
      try {
        const slice = markdownSlice(fragment)
        if (!slice.size) return false
        const tr = view.state.tr.replaceSelection(slice)
        return tr.docChanged && dispatchFormat(tr.scrollIntoView())
      } catch {
        return reject(view.state)
      }
    },
    insertLink(text, href) {
      if (
        composingFrom ||
        !isVisualActionAvailable(view.state, 'link') ||
        !text.trim() ||
        !safeVisualUrl(href, ['http:', 'https:', 'mailto:'])
      )
        return false
      const { from, to } = view.state.selection
      const commonMarks = sharedInlineMarks(view.state.doc, from, to)
      const previousLink = marks.link.isInSet(commonMarks)
      const mark =
        previousLink?.attrs.href === href.trim()
          ? previousLink
          : marks.link.create({
              href: href.trim(),
              title: previousLink?.attrs.title,
            })
      const tr = view.state.tr
      if (from !== to && handle.getSelectedText() === text) {
        tr.removeMark(from, to, marks.link).addMark(from, to, mark)
      } else {
        const styles = commonMarks.filter((style) => style.type !== marks.link)
        tr.replaceSelectionWith(
          visualSchema.text(text, [...styles, mark]),
          false,
        )
      }
      return dispatchFormat(tr.scrollIntoView())
    },
    formatInline: run,
    insertHeading: (level) => run(`heading${level}`),
    isFocused: () => view.hasFocus() || host.contains(document.activeElement),
    dismissEscape,
    focus: () => {
      if (!view.isDestroyed) view.focus()
    },
    isComposing: () => composingFrom !== null || view.composing,
  }

  update()
  return {
    view,
    handle,
    onSelectionEscape(dismiss: typeof dismissSelection) {
      dismissSelection = dismiss
    },
    unlink() {
      const { selection, tr } = view.state
      if (
        composingFrom ||
        view.composing ||
        !isVisualActionAvailable(view.state, 'link') ||
        selection.empty
      )
        return
      tr.removeMark(selection.from, selection.to, marks.link)
      if (tr.docChanged) dispatchFormat(tr.scrollIntoView())
      view.focus()
    },
    run,
    pick,
    createTable,
    closeTablePicker,
    canMoveHistory,
    canSetTextColor,
    getTextColor,
    setTextColor,
    canApplyLine,
    applyLine,
    destroy() {
      clearTimeout(compositionTimer)
      tableResize.destroy()
      view.destroy()
    },
  }
}

const insertDivider: Command = (state, dispatch) => {
  const { $from, empty } = state.selection
  if (
    !empty ||
    $from.depth !== 1 ||
    $from.parent.type !== nodes.paragraph ||
    $from.parentOffset !== 3 ||
    $from.parent.childCount !== 1 ||
    $from.parent.firstChild?.marks.length ||
    $from.parent.textContent !== '---'
  )
    return false
  if (dispatch) {
    const start = $from.before()
    const tr = state.tr.replaceWith(start, $from.after(), [
      nodes.horizontal_rule.create(),
      nodes.paragraph.create(),
    ])
    dispatch(
      tr.setSelection(TextSelection.create(tr.doc, start + 2)).scrollIntoView(),
    )
  }
  return true
}

const insertHardBreak: Command = (state, dispatch) => {
  if (
    state.selection.$from.parent.type !== nodes.paragraph ||
    !(state.selection instanceof TextSelection) ||
    !state.selection.$from.sameParent(state.selection.$to)
  )
    return false
  dispatch?.(
    state.tr.replaceSelectionWith(nodes.hard_break.create()).scrollIntoView(),
  )
  return true
}

function readSlash(state: EditorState): SlashQuery | null {
  const selection = state.selection
  if (!(selection instanceof TextSelection) || !selection.empty) return null
  const { $from } = selection
  if (
    $from.parent.type !== nodes.paragraph ||
    $from
      .marks()
      .some((mark) => mark.type === marks.code || mark.type === marks.link)
  )
    return null
  const match = /^\/([\p{L}\p{N}][\p{L}\p{N}\p{M} -]{0,23})?$/u.exec(
    $from.parent.textBetween(0, $from.parentOffset, '', '\ufffc'),
  )
  return match
    ? { from: $from.start(), to: $from.pos, query: match[1] ?? '' }
    : null
}

function matchingFormats(
  state: EditorState,
  query: string,
  label: SessionOptions['commandLabel'],
) {
  const fold = (value: string) =>
    value
      .toLowerCase()
      .normalize('NFD')
      .replace(/\p{Diacritic}/gu, '')
  const term = fold(query.trim())
  return slashFormats.filter(
    (action) =>
      (action === 'paragraph' || isVisualActionAvailable(state, action)) &&
      [label(action), action, action.replace(/^heading/, 'h')].some((text) =>
        fold(text).includes(term),
      ),
  )
}
