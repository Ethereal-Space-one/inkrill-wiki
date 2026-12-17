import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { GripVertical, Plus } from 'lucide-react'
import { isInTable } from 'prosemirror-tables'
import type { EditorView } from 'prosemirror-view'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { formatIcons } from './visualCommands'
import {
  findVisualLineTarget,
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
}

const blockSelector = 'p,h1,h2,h3,h4,h5,h6,pre,hr'
const framedBlockSelector = '.visual-editor__protected'
const handleSize = 22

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

    function closeMenuOnScroll() {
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
        view.composing ||
        !(
          event.key === 'ContextMenu' ||
          (event.key === 'F10' && event.shiftKey)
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
      setPosition(placed)
      setOpenedTarget(next)
    }

    paper.addEventListener('pointermove', hover)
    paper.addEventListener('pointerup', touch)
    paper.addEventListener('pointerleave', leave)
    if (open)
      scroller?.addEventListener('scroll', closeMenuOnScroll, { passive: true })
    owner.addEventListener('pointerdown', dismissOutside)
    view.dom.addEventListener('keydown', openForCaret)
    return () => {
      paper.removeEventListener('pointermove', hover)
      paper.removeEventListener('pointerup', touch)
      paper.removeEventListener('pointerleave', leave)
      scroller?.removeEventListener('scroll', closeMenuOnScroll)
      owner.removeEventListener('pointerdown', dismissOutside)
      view.dom.removeEventListener('keydown', openForCaret)
    }
  }, [composing, open, paper, view])

  if (!paper || !position || !target || !shown) return null
  const label = t('visual.lineMenu.label')
  const insertions = visualLineInsertions.filter((action) =>
    canApply(target, action),
  )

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
          style={{ left: position.left, top: position.top }}
          aria-label={label}
          title={label}
          data-testid="visual-line-handle"
        >
          <GripVertical size={15} aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        data-testid="visual-line-menu"
        aria-label={label}
        align="start"
        side="left"
        sideOffset={6}
        collisionPadding={8}
        className="min-w-40"
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          if (!handedOffFocus.current && !view.isDestroyed) view.focus()
          handedOffFocus.current = false
        }}
      >
        {visualLineFormats.map((action) => {
          const Icon = formatIcons[action]
          return (
            <DropdownMenuItem
              key={action}
              data-testid={`visual-line-format-${action}`}
              disabled={open && !canApply(target, action)}
              onSelect={() => apply(target, action)}
            >
              <Icon aria-hidden="true" />
              {t(`visual.command.${action}`)}
            </DropdownMenuItem>
          )
        })}
        {insertions.length > 0 && <DropdownMenuSeparator />}
        {insertions.map((action) => {
          const Icon = formatIcons[action]
          return (
            <DropdownMenuItem
              key={action}
              data-testid={`visual-line-insert-${action}`}
              onSelect={() => {
                handedOffFocus.current = true
                if (!apply(target, action)) handedOffFocus.current = false
              }}
            >
              <Icon aria-hidden="true" />
              {t(`visual.command.${action}`)}
            </DropdownMenuItem>
          )
        })}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          data-testid="visual-line-insert-below"
          disabled={open && !canApply(target, 'insertBelow')}
          onSelect={() => apply(target, 'insertBelow')}
        >
          <Plus aria-hidden="true" />
          {t('visual.lineMenu.insertBelow')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>,
    paper,
  )
}
