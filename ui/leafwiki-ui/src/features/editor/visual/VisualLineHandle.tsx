import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { EllipsisVertical, Plus } from 'lucide-react'
import type { ResolvedPos } from 'prosemirror-model'
import { isInTable } from 'prosemirror-tables'
import type { EditorView } from 'prosemirror-view'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { formatIcons, isItemQuote } from './visualCommands'
import { visualSchema } from './model'
import { blockAt } from './visualFormatState'
import {
  findVisualLineTarget,
  isVisualLineInsertion,
  visualLineFormats,
  visualLineInsertions,
  type VisualLineAction,
  type VisualLineTarget,
} from './visualLineCommands'

type Props = {
  view: EditorView
  composing: boolean
  canApply: (target: VisualLineTarget, action: VisualLineAction) => boolean
  apply: (target: VisualLineTarget, action: VisualLineAction) => boolean
}

type HandlePosition = {
  target: VisualLineTarget
  left: number
  top: number
  caretAnchor?: boolean
}

const blockSelector = 'p,h1,h2,h3,h4,h5,h6,pre,hr'
const framedBlockSelector = '.visual-editor__protected'
const handleSize = 22
const textStyles = visualLineFormats.filter(
  (action) => action === 'paragraph' || action.startsWith('heading'),
)
const blockStyles = visualLineFormats.filter(
  (action) => !textStyles.includes(action),
)

function editorBlock(view: EditorView, node: EventTarget | null) {
  if (!(node instanceof Element) || node.closest('.tableWrapper')) return null
  const block =
    node.closest<HTMLElement>(framedBlockSelector) ??
    node.closest<HTMLElement>(blockSelector)
  return block && view.dom.contains(block) ? block : null
}

function positionHandle(
  paper: HTMLElement,
  block: HTMLElement,
  target: VisualLineTarget,
  pointer?: PointerEvent,
): HandlePosition | null {
  const rect = block.getBoundingClientRect()
  const paperRect = paper.getBoundingClientRect()
  const typography = getComputedStyle(block)
  const lineHeight =
    Number.parseFloat(typography.lineHeight) ||
    Number.parseFloat(typography.fontSize) * 1.3 ||
    handleSize
  const padding = Number.parseFloat(typography.paddingTop) || 0
  const lineBottom = Math.min(rect.bottom, rect.top + padding + lineHeight)
  const rtl = typography.direction === 'rtl'
  const start = rtl ? rect.right : rect.left
  // Keep the handle clear of list markers, including multi-level numbers.
  const item = block.closest('li')
  const listNumber = item?.getAttribute('data-ordered-number')
  const numberWidth = listNumber
    ? (Number.parseFloat(typography.fontSize) || 16) *
        0.6 *
        (listNumber.length + 1) +
      5
    : 0
  const clearance = item ? Math.max(22, numberWidth) : 5

  if (pointer) {
    const inset = (pointer.clientX - start) * (rtl ? -1 : 1)
    if (
      inset < -clearance - handleSize - 5 ||
      inset > 26 ||
      pointer.clientY < rect.top - 3 ||
      pointer.clientY > lineBottom + 3
    )
      return null
  }

  const left = rtl ? start + clearance : start - clearance - handleSize
  const center = rect.top + padding + (lineBottom - rect.top - padding) / 2
  return {
    target,
    left: Math.max(
      0,
      Math.min(
        paperRect.width - handleSize - paper.clientLeft * 2,
        left - paperRect.left - paper.clientLeft,
      ),
    ),
    top: Math.max(0, center - paperRect.top - paper.clientTop - handleSize / 2),
  }
}

function targetForBlock(view: EditorView, block: HTMLElement) {
  if (!block.parentNode) return null
  const atom = block.matches('hr,.visual-editor__protected')
  // For atoms the position in the surrounding DOM denotes the block itself.
  const position = atom
    ? view.posAtDOM(
        block.parentNode,
        Array.from(block.parentNode.childNodes).indexOf(block),
      )
    : view.posAtDOM(block, 0)
  return findVisualLineTarget(view, position)
}

export function ListFormatHint({ position }: { position: ResolvedPos }) {
  const { t } = useTranslation('editor')
  const item = visualSchema.nodes.list_item
  for (let depth = position.depth; depth > 0; depth--) {
    const node = position.node(depth)
    if (node.type !== item) continue
    const continuation = position.index(depth) !== 0
    if (
      !continuation &&
      (node.childCount === 1 || position.node(depth - 2).type === item)
    )
      return null
    return (
      <DropdownMenuLabel className="text-muted-foreground text-xs font-normal whitespace-normal">
        {t(continuation ? 'visual.listContinuation' : 'visual.listParent')}
      </DropdownMenuLabel>
    )
  }
  return null
}

export function VisualLineHandle({ view, composing, canApply, apply }: Props) {
  const { t } = useTranslation('editor')
  const [position, setPosition] = useState<HandlePosition | null>(null)
  const [openedTarget, setOpenedTarget] = useState<VisualLineTarget | null>(
    null,
  )
  const handedOffFocus = useRef(false)
  const paper = view.dom.closest<HTMLElement>(
    '.visual-editor__paper, .inline-document',
  )
  const target = position?.target
  const shown = !!target && target.doc === view.state.doc && !composing
  const open = shown && openedTarget === target

  useEffect(() => {
    if (!paper || composing) return
    const currentPaper = paper
    const owner = currentPaper.ownerDocument
    const scroller = currentPaper.closest(
      '.visual-editor__scroll, #scroll-container',
    )

    function reveal(event: PointerEvent) {
      if (open || view.composing) return
      const node = event.target
      if (
        node instanceof Element &&
        node.closest('.visual-editor__line-handle')
      )
        return
      const block =
        editorBlock(view, node) ??
        editorBlock(
          view,
          owner.elementFromPoint?.(
            view.dom.getBoundingClientRect().right -
              (parseFloat(getComputedStyle(view.dom).paddingRight) || 0) -
              2,
            event.clientY,
          ) ?? null,
        )
      const nextTarget = block ? targetForBlock(view, block) : null
      const next =
        block && nextTarget
          ? positionHandle(
              currentPaper,
              block,
              nextTarget,
              event.pointerType === 'touch' ? undefined : event,
            )
          : null
      setPosition((current) =>
        current &&
        next &&
        current.target.doc === next.target.doc &&
        current.target.position === next.target.position &&
        current.left === next.left &&
        current.top === next.top
          ? current
          : next,
      )
    }

    function hover(event: PointerEvent) {
      if (event.pointerType !== 'touch') reveal(event)
    }

    function touch(event: PointerEvent) {
      if (
        event.pointerType === 'touch' &&
        !currentPaper.classList.contains('inline-document')
      )
        reveal(event)
    }

    function leave(event: PointerEvent) {
      if (event.pointerType !== 'touch' && !open) setPosition(null)
    }

    function clearHandle() {
      setPosition(null)
      setOpenedTarget(null)
    }

    function dismissOutside(event: PointerEvent) {
      if (
        !open &&
        event.target instanceof Node &&
        !currentPaper.contains(event.target)
      )
        setPosition(null)
    }

    function openForCaret(event: KeyboardEvent) {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.keyCode === 229 ||
        view.composing ||
        !(
          event.key === 'ContextMenu' ||
          (event.key === 'F10' && event.shiftKey && !event.altKey)
        )
      )
        return
      if (isInTable(view.state)) return
      const next = findVisualLineTarget(view, view.state.selection.from)
      if (!next) return
      const anchor = view.state.doc.resolve(next.position)
      const dom = anchor.parent.isTextblock
        ? view.nodeDOM(anchor.before())
        : view.nodeDOM(next.position)
      const block = editorBlock(view, dom)
      const placed = block ? positionHandle(currentPaper, block, next) : null
      if (!placed) return
      event.preventDefault()
      if (
        currentPaper.classList.contains('inline-document') &&
        owner.defaultView?.matchMedia?.('(width < 48rem)').matches
      ) {
        // The narrow layout hides the gutter. Give the menu a measurable
        // anchor at the caret, even on a wrapped line with a hardware keyboard.
        const caret = view.coordsAtPos(view.state.selection.from)
        const bounds = currentPaper.getBoundingClientRect()
        placed.left = Math.max(
          0,
          Math.min(caret.left - bounds.left, bounds.width - handleSize),
        )
        placed.top = (caret.top + caret.bottom - handleSize) / 2 - bounds.top
        placed.caretAnchor = true
      }
      setPosition(placed)
      setOpenedTarget(next)
    }

    paper.addEventListener('pointermove', hover)
    paper.addEventListener('pointerup', touch)
    paper.addEventListener('pointerleave', leave)
    scroller?.addEventListener('scroll', clearHandle, { passive: true })
    owner.defaultView?.addEventListener('resize', clearHandle)
    owner.addEventListener('pointerdown', dismissOutside)
    view.dom.addEventListener('keydown', openForCaret)
    return () => {
      paper.removeEventListener('pointermove', hover)
      paper.removeEventListener('pointerup', touch)
      paper.removeEventListener('pointerleave', leave)
      scroller?.removeEventListener('scroll', clearHandle)
      owner.defaultView?.removeEventListener('resize', clearHandle)
      owner.removeEventListener('pointerdown', dismissOutside)
      view.dom.removeEventListener('keydown', openForCaret)
    }
  }, [composing, open, paper, view])

  if (!paper || !position || !target || !shown) return null
  const label = t('visual.lineMenu.label')
  const positionInDoc = target.doc.resolve(target.position)
  const current = open ? blockAt(positionInDoc) : null
  const item = (
    action:
      | (typeof visualLineFormats)[number]
      | (typeof visualLineInsertions)[number],
  ) => {
    const insertion = isVisualLineInsertion(action)
    const available = open && canApply(target, action)
    if (insertion && !available) return null
    const iconOnly = !insertion && textStyles.includes(action)
    const Icon = formatIcons[action]
    const title =
      action === 'quote' && available && isItemQuote(positionInDoc)
        ? t('visual.unquote')
        : t(`visual.command.${action}`)
    return (
      <DropdownMenuItem
        key={action}
        data-testid={`visual-line-${insertion ? 'insert' : 'format'}-${action}`}
        disabled={!available}
        title={iconOnly ? title : undefined}
        textValue={title}
        aria-label={title}
        aria-current={current === action || undefined}
        className={iconOnly ? 'justify-center px-1' : undefined}
        onSelect={() => {
          handedOffFocus.current = insertion
          if (!apply(target, action)) handedOffFocus.current = false
        }}
      >
        <Icon aria-hidden="true" />
        {!iconOnly && <span>{title}</span>}
      </DropdownMenuItem>
    )
  }

  return createPortal(
    <DropdownMenu
      modal={false}
      open={open}
      onOpenChange={(next) => setOpenedTarget(next ? target : null)}
    >
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="visual-editor__line-handle"
          style={{
            left: position.left,
            top: position.top,
            ...(position.caretAnchor && {
              display: 'grid',
              visibility: 'hidden',
            }),
          }}
          aria-label={label}
          aria-keyshortcuts="Shift+F10 ContextMenu"
          title={label}
          data-testid="visual-line-handle"
        >
          <EllipsisVertical size={15} aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        data-testid="visual-line-menu"
        aria-label={label}
        align="start"
        side="bottom"
        sideOffset={6}
        collisionPadding={8}
        className="visual-editor__block-menu inline-command-menu w-80 max-w-[calc(100vw-1rem)] overscroll-contain rounded-xl p-1.5"
        onInteractOutside={(event) => {
          // Dismissing the menu by moving to another control must not pull
          // focus back to the editor after the exit animation.
          handedOffFocus.current = !(
            event.target instanceof Element &&
            event.target.closest('.visual-editor__line-handle')
          )
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          if (!handedOffFocus.current && !view.isDestroyed) view.focus()
          handedOffFocus.current = false
        }}
      >
        <div role="group" aria-label={t('visual.blockFormats')}>
          <ListFormatHint position={positionInDoc} />
          <div className="grid grid-cols-7">{textStyles.map(item)}</div>
          <DropdownMenuSeparator />
          <div className="grid grid-cols-2">
            {blockStyles.map(item)}
            {item('table')}
          </div>
        </div>
        <DropdownMenuSeparator />
        <div className="grid grid-cols-2">
          {visualLineInsertions
            .filter((action) => action !== 'table')
            .map(item)}
          <DropdownMenuItem
            className="odd:col-span-2"
            data-testid="visual-line-insert-below"
            disabled={open && !canApply(target, 'insertBelow')}
            onSelect={() => apply(target, 'insertBelow')}
          >
            <Plus aria-hidden="true" />
            {t('visual.lineMenu.insertBelow')}
          </DropdownMenuItem>
        </div>
      </DropdownMenuContent>
    </DropdownMenu>,
    paper,
  )
}
