import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button, buttonVariants } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { GripHorizontal, GripVertical, Plus } from 'lucide-react'
import {
  TextSelection,
  type EditorState,
  type Selection,
} from 'prosemirror-state'
import { CellSelection, cellAround, isInTable } from 'prosemirror-tables'
import type { EditorView } from 'prosemirror-view'
import { useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import {
  formatIcons,
  isVisualActionAvailable,
  type VisualAction,
} from './visualCommands'
import {
  findVisualLineTarget,
  visualLineInsertions,
} from './visualLineCommands'
import type { openVisualSession } from './visualSession'
import {
  insertedCellSelection,
  type TablePlacement,
} from './visualTableCommands'

type Session = ReturnType<typeof openVisualSession>
const sizeChoices = Array.from({ length: 8 }, (_, index) => index + 1)
const sizeKeys = {
  ArrowUp: [-1, 0],
  ArrowDown: [1, 0],
  ArrowLeft: [0, -1],
  ArrowRight: [0, 1],
} as const

export function VisualTableSizePicker({
  session,
  replaceEmpty = false,
}: {
  replaceEmpty?: boolean
  session: Pick<Session, 'createTable' | 'closeTablePicker'> & {
    handle: Pick<Session['handle'], 'focus'>
  }
}) {
  const { t } = useTranslation('editor')
  const placementGroup = useId()
  const [placement, setPlacement] = useState<TablePlacement>('below')
  const [size, setSize] = useState({ rows: 2, columns: 3 })
  const [hover, setHover] = useState<typeof size | null>(null)
  const grid = useRef<HTMLDivElement>(null)
  const preview = hover ?? size
  const label = (rows: number, columns: number) =>
    t('visual.table.dimensions', { rows, columns })

  const focusSize = (rows: number, columns: number) => {
    grid.current
      ?.querySelector<HTMLButtonElement>(`[data-size="${rows}-${columns}"]`)
      ?.focus()
  }

  return (
    <Dialog open onOpenChange={(open) => !open && session.closeTablePicker()}>
      <DialogContent
        className="visual-editor__table-size"
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          focusSize(size.rows, size.columns)
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          session.handle.focus()
        }}
      >
        <DialogTitle>{t('visual.table.size')}</DialogTitle>
        <DialogDescription>{t('visual.table.headerHint')}</DialogDescription>
        {replaceEmpty ? (
          <p className="text-sm">{t('visual.table.replaceEmpty')}</p>
        ) : (
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
            {(['below', 'above'] as const).map((side) => (
              <label
                className="inline-flex min-h-8 cursor-pointer items-center gap-1.5"
                key={side}
              >
                <input
                  type="radio"
                  className="accent-primary"
                  name={placementGroup}
                  value={side}
                  checked={placement === side}
                  onChange={() => setPlacement(side)}
                />
                {t(`visual.table.${side}Paragraph`)}
              </label>
            ))}
          </div>
        )}
        <div
          className="visual-editor__table-grid"
          ref={grid}
          onPointerLeave={() => setHover(null)}
        >
          {sizeChoices.flatMap((rows) =>
            sizeChoices.map((columns) => {
              const active = rows === size.rows && columns === size.columns
              return (
                <button
                  key={`${rows}-${columns}`}
                  type="button"
                  data-size={`${rows}-${columns}`}
                  data-highlighted={
                    rows <= preview.rows && columns <= preview.columns
                  }
                  tabIndex={active ? 0 : -1}
                  aria-label={label(rows, columns)}
                  title={label(rows, columns)}
                  onFocus={() => setSize({ rows, columns })}
                  onPointerEnter={() => setHover({ rows, columns })}
                  onKeyDown={(event) => {
                    const delta = sizeKeys[event.key as keyof typeof sizeKeys]
                    if (!delta) return
                    event.preventDefault()
                    setHover(null)
                    const limit = sizeChoices.length
                    focusSize(
                      Math.max(1, Math.min(limit, rows + delta[0])),
                      Math.max(1, Math.min(limit, columns + delta[1])),
                    )
                  }}
                  onClick={() => session.createTable(rows, columns, placement)}
                />
              )
            }),
          )}
        </div>
        <output>{label(preview.rows, preview.columns)}</output>
      </DialogContent>
    </Dialog>
  )
}

const quickActions = ['addRow', 'addColumn'] as const

export function VisualTableQuickActions({
  session,
  editor,
  composing,
}: {
  session: Session
  editor: EditorState
  composing: boolean
}) {
  const { t } = useTranslation('editor')
  if (!isInTable(editor)) return null

  function insert(action: (typeof quickActions)[number]) {
    const { view } = session
    const before = view.state
    session.run(action)
    const next = insertedCellSelection(before, view.state, action)
    if (next) view.dispatch(view.state.tr.setSelection(next).scrollIntoView())
  }

  return (
    <>
      <span className="visual-editor__divider" />
      {quickActions.map((action) => {
        const Icon = formatIcons[action]
        const label = t(`visual.command.${action}`)
        return (
          <Button
            key={action}
            type="button"
            variant="ghost"
            size="sm"
            className="gap-1.5 px-2"
            title={label}
            aria-label={label}
            disabled={composing || !isVisualActionAvailable(editor, action)}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => insert(action)}
          >
            <Icon aria-hidden="true" />
            <span className="hidden md:inline">{label}</span>
          </Button>
        )
      })}
      <span className="visual-editor__divider" />
    </>
  )
}

const menus = {
  row: {
    icon: GripVertical,
    label: 'rowActions',
    actions: [
      'selectTableRow',
      'addRowBefore',
      'addRow',
      'moveRowUp',
      'moveRowDown',
      'deleteRow',
    ],
  },
  column: {
    icon: GripHorizontal,
    label: 'columnActions',
    actions: [
      'selectTableColumn',
      'addColumnBefore',
      'addColumn',
      'moveColumnLeft',
      'moveColumnRight',
      'alignColumnLeft',
      'alignColumnCenter',
      'alignColumnRight',
      'resetTableWidths',
      'deleteColumn',
    ],
  },
} as const satisfies Record<
  string,
  { icon: typeof GripVertical; label: string; actions: readonly VisualAction[] }
>

type TableAxis = keyof typeof menus
const cellInsertions = visualLineInsertions.filter(
  (action) => action !== 'table',
)

function selectionForMenu(selection: Selection, axis: TableAxis): Selection {
  if (!(selection instanceof CellSelection)) return selection
  const rows = selection.isRowSelection()
  const columns = selection.isColSelection()
  // Opposite-axis handles apply to the last cell. Keep a whole-table selection
  // intact so neither menu can turn it into an implicit single-band deletion.
  if (rows !== columns && (axis === 'row' ? columns : rows)) {
    return TextSelection.create(
      selection.$headCell.doc,
      selection.$headCell.pos + 2,
    )
  }
  return selection
}

export function VisualTableConfirmation({
  title,
  description,
  confirmLabel,
  onPasteText,
  testIdPrefix,
  onConfirm,
  onClose,
  onFocusEditor,
}: {
  title: string
  description: string
  confirmLabel: string
  onPasteText?: () => void
  testIdPrefix?: string
  onConfirm: () => void
  onClose: () => void
  onFocusEditor: () => void
}) {
  const { t } = useTranslation('common')
  const { t: editor } = useTranslation('editor')
  return (
    <AlertDialog open onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent
        data-testid={testIdPrefix && `${testIdPrefix}-paste`}
        className="max-h-[90dvh] w-[calc(100%-2rem)] overflow-y-auto rounded-lg"
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          onFocusEditor()
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className="gap-2 sm:flex-wrap sm:space-x-0">
          <AlertDialogCancel className="mt-0">
            {t('unsavedChangesDialog.cancelButton')}
          </AlertDialogCancel>
          {onPasteText && (
            <AlertDialogAction
              data-testid={testIdPrefix && `${testIdPrefix}-plain`}
              className={buttonVariants({ variant: 'secondary' })}
              onClick={onPasteText}
            >
              {editor('visual.table.pasteText')}
            </AlertDialogAction>
          )}
          <AlertDialogAction
            data-testid={testIdPrefix && `${testIdPrefix}-values`}
            onClick={onConfirm}
          >
            {confirmLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

const halfHandle = 11

function handlePoints(
  view: EditorView,
  editor: EditorState,
  paper: HTMLElement,
) {
  const selection = editor.selection
  const cell =
    selection instanceof CellSelection
      ? selection.$headCell
      : cellAround(selection.$head)
  const cellElement = cell && view.nodeDOM(cell.pos)
  if (!(cellElement instanceof HTMLTableCellElement)) return null
  const table = cellElement.closest('table')
  const columnHeader = table?.rows[0]?.cells[cellElement.cellIndex]
  const wrapper = table?.closest('.tableWrapper')
  if (!table || !columnHeader || !wrapper) return null

  const visible = wrapper.getBoundingClientRect()
  const origin = paper.getBoundingClientRect()
  const row = cellElement.getBoundingClientRect()
  const column = columnHeader.getBoundingClientRect()
  const left = visible.left - origin.left - paper.clientLeft
  const top = visible.top - origin.top - paper.clientTop
  const centerX = (column.left + column.right) / 2
  return {
    row: {
      left: Math.max(0, left - 24),
      top:
        (row.top + row.bottom) / 2 - origin.top - paper.clientTop - halfHandle,
    },
    column:
      centerX >= visible.left && centerX <= visible.right
        ? {
            left: centerX - origin.left - paper.clientLeft - halfHandle,
            top: Math.max(0, top - 24),
          }
        : null,
  }
}

export function VisualTableHandles({
  session,
  editor,
}: {
  session: Session
  editor: EditorState
}) {
  const { t } = useTranslation('editor')
  const view = session.view
  const paper = view.dom.closest<HTMLElement>('.visual-editor__paper')
  const [points, setPoints] = useState<ReturnType<typeof handlePoints>>(null)
  const [open, setOpen] = useState<TableAxis | null>(null)
  const openMenu = useRef<TableAxis | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<Selection | null>(null)
  const handingOff = useRef(false)

  useLayoutEffect(() => {
    function openForCaret(event: KeyboardEvent) {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        view.composing ||
        !(
          event.key === 'ContextMenu' ||
          (event.shiftKey && event.key === 'F10')
        )
      )
        return
      event.preventDefault()
      openMenu.current = 'row'
      setOpen('row')
    }
    view.dom.addEventListener('keydown', openForCaret)
    return () => view.dom.removeEventListener('keydown', openForCaret)
  }, [view])

  useLayoutEffect(() => {
    if (!paper) return
    const update = () => setPoints(handlePoints(view, editor, paper))
    const owner = paper.ownerDocument.defaultView
    update()
    owner?.addEventListener('scroll', update, true)
    owner?.addEventListener('resize', update)
    const observer =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update)
    observer?.observe(paper)
    return () => {
      owner?.removeEventListener('scroll', update, true)
      owner?.removeEventListener('resize', update)
      observer?.disconnect()
    }
  }, [editor, paper, view])

  function run(axis: TableAxis, action: VisualAction) {
    const state = view.state
    const selection = selectionForMenu(state.selection, axis)
    if (!selection.eq(state.selection))
      view.dispatch(state.tr.setSelection(selection))
    session.run(action)
  }

  if (!paper || !points) return null
  const table = findVisualLineTarget(view, editor.selection.$head.pos)
  const deleteLabel = t('visual.command.deleteTable')
  const DeleteIcon = formatIcons.deleteTable
  return createPortal(
    <>
      {(['row', 'column'] as const).map((axis) => {
        const point = points[axis]
        if (!point) return null
        const { icon: Icon, label, actions } = menus[axis]
        const selection = selectionForMenu(editor.selection, axis)
        const scoped = selection.eq(editor.selection)
          ? editor
          : editor.apply(editor.tr.setSelection(selection))
        return (
          <DropdownMenu
            key={axis}
            modal={false}
            open={open === axis}
            onOpenChange={(nextOpen) => {
              if (!nextOpen && openMenu.current !== axis) return
              const nextMenu = nextOpen ? axis : null
              openMenu.current = nextMenu
              setOpen(nextMenu)
            }}
          >
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                className="visual-editor__table-handle"
                size="icon"
                variant="outline"
                style={point}
                title={t(`visual.table.${label}`)}
                aria-label={t(`visual.table.${label}`)}
                data-table-menu-trigger={axis}
              >
                <Icon aria-hidden="true" size={15} />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              className="visual-editor__block-menu"
              align="start"
              side={axis === 'row' ? 'right' : 'bottom'}
              onPointerDownOutside={(event) => {
                const target = event.detail.originalEvent.target
                if (
                  target instanceof Element &&
                  target.closest(`[data-table-menu-trigger="${axis}"]`)
                ) {
                  event.preventDefault()
                }
              }}
              onCloseAutoFocus={(event) => {
                event.preventDefault()
                if (!openMenu.current && !handingOff.current)
                  session.handle.focus()
                handingOff.current = false
              }}
            >
              {actions.map((action) => {
                const ActionIcon = formatIcons[action]
                return (
                  <DropdownMenuItem
                    key={action}
                    disabled={!isVisualActionAvailable(scoped, action)}
                    onSelect={() => run(axis, action)}
                  >
                    <ActionIcon aria-hidden="true" />
                    {t(`visual.command.${action}`)}
                  </DropdownMenuItem>
                )
              })}
              {axis === 'row' && (
                <>
                  <DropdownMenuSeparator />
                  {cellInsertions.map((action) => {
                    const ActionIcon = formatIcons[action]
                    return (
                      <DropdownMenuItem
                        key={action}
                        disabled={!isVisualActionAvailable(editor, action)}
                        onSelect={() => {
                          handingOff.current = true
                          session.run(action)
                        }}
                      >
                        <ActionIcon aria-hidden="true" />
                        {t(`visual.command.${action}`)}
                      </DropdownMenuItem>
                    )
                  })}
                </>
              )}
              <DropdownMenuSeparator />
              {axis === 'row' && table && (
                <DropdownMenuItem
                  disabled={!session.canApplyLine(table, 'insertBelow')}
                  onSelect={() => session.applyLine(table, 'insertBelow')}
                >
                  <Plus aria-hidden="true" />
                  {t('visual.lineMenu.insertBelow')}
                </DropdownMenuItem>
              )}
              <DropdownMenuItem
                disabled={!isVisualActionAvailable(scoped, 'deleteTable')}
                onSelect={() => {
                  handingOff.current = true
                  setDeleteTarget(view.state.selection)
                }}
              >
                <DeleteIcon aria-hidden="true" />
                {deleteLabel}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )
      })}
      {deleteTarget && (
        <VisualTableConfirmation
          title={deleteLabel}
          description={t('visual.table.deleteHint')}
          confirmLabel={deleteLabel}
          onConfirm={() => {
            if (
              view.state.doc === deleteTarget.$head.doc &&
              view.state.selection.eq(deleteTarget)
            ) {
              session.run('deleteTable')
            }
          }}
          onClose={() => setDeleteTarget(null)}
          onFocusEditor={session.handle.focus}
        />
      )}
    </>,
    paper,
  )
}
