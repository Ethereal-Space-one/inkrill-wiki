import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Check, CornerDownLeft, Plus, Type } from 'lucide-react'
import type { ResolvedPos } from 'prosemirror-model'
import { isInTable } from 'prosemirror-tables'
import type { EditorView } from 'prosemirror-view'
import {
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { formatIcons } from './visualCommands'
import { moveAcross } from './menuNavigation'
import { visualSchema } from './model'
import { activeLineFormats } from './visualFormatState'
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
  touched?: (view: EditorView) => boolean
  suppressed?: boolean
  layoutItems?: (target: VisualLineTarget) => ReactNode
  extraItems?: (target: VisualLineTarget) => ReactNode
  onOpenChange?: (open: boolean, target?: VisualLineTarget) => void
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
const framedBlockSelector = '.visual-editor__protected,.live-protected'
const handleSize = 22
const textStyles = visualLineFormats.filter(
  (action) => action === 'paragraph' || action.startsWith('heading'),
)
const blockStyles = visualLineFormats.filter(
  (action) => !textStyles.includes(action),
)
const markers: Partial<Record<VisualLineAction, string>> = {
  bulletList: '−',
  orderedList: '1.',
  taskList: '[ ]',
  quote: '>',
  codeBlock: '```',
}

function editorBlock(view: EditorView, node: EventTarget | null) {
  if (!(node instanceof Element) || node.closest('.tableWrapper')) return null
  // The live code node view wraps the editable pre and copy controls. The
  // keyboard starts at the wrapper, the pointer usually starts at its code.
  const block =
    node.closest<HTMLElement>(framedBlockSelector) ??
    node.closest<HTMLElement>(blockSelector) ??
    (node.matches('.live-code') ? node.querySelector('pre') : null)
  return block && view.dom.contains(block) ? block : null
}

function positionHandle(
  paper: HTMLElement,
  block: HTMLElement,
  target: VisualLineTarget,
  pointer?: PointerEvent,
  caretView?: EditorView,
): HandlePosition | null {
  const rect = block.getBoundingClientRect()
  const paperRect = paper.getBoundingClientRect()
  const typography = getComputedStyle(block)
  const lineHeight =
    Number.parseFloat(typography.lineHeight) ||
    Number.parseFloat(typography.fontSize) * 1.3 ||
    handleSize
  const padding = Number.parseFloat(typography.paddingTop) || 0
  const firstTop = rect.top + padding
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
  const clearance = item
    ? Math.max(26, numberWidth)
    : block.closest('blockquote')
      ? 22
      : 5

  if (pointer) {
    const inset = (pointer.clientX - start) * (rtl ? -1 : 1)
    if (
      inset < -clearance - handleSize - 5 ||
      inset > 58 ||
      pointer.clientY < rect.top - 3 ||
      pointer.clientY > rect.bottom + 3
    )
      return null
  }

  const left = rtl ? start + clearance : start - clearance - handleSize
  // Keep the plus alongside a wrapped line or multiline code, even when the
  // beginning of the block is off screen. The action still owns one block.
  let top = firstTop
  if (
    rect.bottom - firstTop > 1.5 * lineHeight &&
    !block.matches(framedBlockSelector)
  ) {
    const y =
      pointer?.clientY ??
      caretView?.coordsAtPos(caretView.state.selection.head).top
    if (y !== undefined && y > firstTop && y < rect.bottom) {
      top += Math.floor((y - firstTop) / lineHeight) * lineHeight
    }
  }
  const center = (top + Math.min(rect.bottom, top + lineHeight)) / 2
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
  const atom = block.matches('hr,' + framedBlockSelector)
  // For atoms the position in the surrounding DOM denotes the block itself.
  const position = atom
    ? view.posAtDOM(
        block.parentNode,
        Array.from(block.parentNode.childNodes).indexOf(block),
      )
    : view.posAtDOM(
        block.matches('pre') ? (block.querySelector('code') ?? block) : block,
        0,
      )
  return findVisualLineTarget(view, position)
}

function caretHandle(view: EditorView, paper: HTMLElement) {
  if (view.isDestroyed || view.composing || isInTable(view.state)) return null
  const next = findVisualLineTarget(view, view.state.selection.from)
  if (!next) return null
  const anchor = next.doc.resolve(next.position)
  const dom = view.nodeDOM(
    anchor.parent.isTextblock ? anchor.before() : next.position,
  )
  const block = editorBlock(view, dom)
  return block && positionHandle(paper, block, next, undefined, view)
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
      node.attrs.checked === true &&
      position.node(depth - 1).type === visualSchema.nodes.bullet_list
    )
      return (
        <DropdownMenuLabel className="text-muted-foreground text-xs font-normal whitespace-normal">
          {t('visual.lineMenu.checkedHint')}
        </DropdownMenuLabel>
      )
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

export function VisualLineHandle({
  view,
  composing,
  touched,
  suppressed = false,
  extraItems,
  layoutItems,
  onOpenChange,
  canApply,
  apply,
}: Props) {
  const { t } = useTranslation('editor')
  const [position, setPosition] = useState<HandlePosition | null>(null)
  const [openedTarget, setOpenedTarget] = useState<VisualLineTarget | null>(
    null,
  )
  const handedOffFocus = useRef(false)
  const touchMode = useRef(false)
  const paper = view.dom.closest<HTMLElement>(
    '.visual-editor__paper, .inline-document',
  )
  const target = position?.target
  const hidden = composing || suppressed || view.isDestroyed || !view.editable
  const shown = !!target && target.doc === view.state.doc && !hidden
  const open = shown && openedTarget === target
  const notify = useEffectEvent((opened?: VisualLineTarget) =>
    onOpenChange?.(!!opened, opened),
  )
  useLayoutEffect(() => {
    if (!open) return
    notify(target)
    return () => notify()
  }, [open, target])

  // A hardware keyboard can create a new blank line without any pointer
  // event. On touch screens the caret also serves as the hover substitute.
  const selection = view.state.selection
  useLayoutEffect(() => {
    if (!paper || hidden) {
      setPosition(null)
      setOpenedTarget(null)
      return
    }
    if (touched) touchMode.current = touched(view)
    if (open || !selection.empty || !view.hasFocus()) return
    if (touchMode.current || !selection.$from.parent.content.size)
      setPosition(caretHandle(view, paper))
  }, [view, paper, hidden, selection, open, touched])

  useLayoutEffect(() => {
    if (!paper || hidden) return
    const currentPaper = paper
    const owner = currentPaper.ownerDocument
    const scroller = currentPaper.closest(
      '.visual-editor__scroll, #scroll-container',
    )
    let hoverTop: number | undefined

    function hover(event: PointerEvent) {
      if (
        open ||
        event.pointerType === 'touch' ||
        (event.pointerType === 'mouse' && touched?.(view)) ||
        event.buttons ||
        view.composing ||
        view.isDestroyed
      )
        return
      touchMode.current = false
      hoverTop = scroller?.scrollTop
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
          ? positionHandle(currentPaper, block, nextTarget, event)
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

    let frame = 0
    function revealCaret() {
      if (open || frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        if (view.isDestroyed || !view.hasFocus() || !view.state.selection.empty)
          return
        if (
          touchMode.current ||
          !view.state.selection.$from.parent.content.size
        )
          setPosition(caretHandle(view, currentPaper))
      })
    }
    function touch(event: PointerEvent) {
      if (
        event.pointerType === 'touch' &&
        event.target instanceof Node &&
        view.dom.contains(event.target)
      ) {
        touchMode.current = true
        revealCaret()
      }
    }

    function leave(event: PointerEvent) {
      // WebKit can send a synthetic mouse leave after a tap resizes the
      // viewport. A touch handle belongs to the caret until actual hover
      // movement takes over, even if the synthetic pointer leaves the page.
      if (!touchMode.current && event.pointerType !== 'touch' && !open)
        setPosition(null)
    }

    function clearHandle() {
      hoverTop = undefined
      setPosition(null)
      setOpenedTarget(null)
      // A soft keyboard can scroll the paper and resize its viewport after
      // pointerup. Re-anchor at the current caret, not the original tap.
      if (touchMode.current) revealCaret()
    }
    function onScroll() {
      // A pointer move can hit the freshly scrolled line before the browser
      // delivers its pending scroll event. Keep that newly positioned handle.
      if (!open && !touchMode.current && hoverTop === scroller?.scrollTop)
        return
      clearHandle()
    }
    const width = owner.defaultView?.innerWidth
    function resize() {
      // Dismissing the software keyboard can increase the viewport height as
      // focus enters the menu. Radix will remeasure the available space.
      if (open && touchMode.current && owner.defaultView?.innerWidth === width)
        return
      clearHandle()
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
      const placed = caretHandle(view, currentPaper)
      if (!placed) return
      event.preventDefault()
      if (
        currentPaper.classList.contains('inline-document') &&
        owner.defaultView?.matchMedia?.('(width < 48rem)').matches
      ) {
        // Keep keyboard access near the caret even in a long wrapped block.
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
      setOpenedTarget(placed.target)
    }

    paper.addEventListener('pointermove', hover)
    paper.addEventListener('pointerup', touch)
    paper.addEventListener('pointerleave', leave)
    scroller?.addEventListener('scroll', onScroll, { passive: true })
    owner.defaultView?.addEventListener('resize', resize)
    const viewport = owner.defaultView?.visualViewport
    const keyboard = () => {
      if (touchMode.current && !open) revealCaret()
    }
    viewport?.addEventListener('resize', keyboard)
    owner.addEventListener('pointerdown', dismissOutside)
    view.dom.addEventListener('focus', revealCaret)
    view.dom.addEventListener('keydown', openForCaret)
    return () => {
      cancelAnimationFrame(frame)
      paper.removeEventListener('pointermove', hover)
      paper.removeEventListener('pointerup', touch)
      paper.removeEventListener('pointerleave', leave)
      scroller?.removeEventListener('scroll', onScroll)
      viewport?.removeEventListener('resize', keyboard)
      owner.defaultView?.removeEventListener('resize', resize)
      owner.removeEventListener('pointerdown', dismissOutside)
      view.dom.removeEventListener('focus', revealCaret)
      view.dom.removeEventListener('keydown', openForCaret)
    }
  }, [hidden, open, paper, view, touched])

  if (!paper || !position || !target || !shown) return null
  const label = t('visual.lineMenu.label')
  const positionInDoc = target.doc.resolve(target.position)
  const current = open ? activeLineFormats(positionInDoc) : []
  const item = (
    action:
      | (typeof visualLineFormats)[number]
      | (typeof visualLineInsertions)[number],
  ) => {
    const insertion = isVisualLineInsertion(action)
    const available = open && canApply(target, action)
    if (insertion && !available) return null
    const iconOnly = !insertion && textStyles.includes(action)
    const Icon = action === 'paragraph' ? Type : formatIcons[action]
    const active = current.includes(action)
    const format = t(`visual.command.${action}`)
    const title =
      active && available && action !== 'paragraph'
        ? t('visual.lineMenu.remove', { format })
        : format
    return (
      <DropdownMenuItem
        key={action}
        data-testid={`visual-line-${insertion ? 'insert' : 'format'}-${action}`}
        disabled={!available}
        title={
          !available
            ? t('visual.restrictedFormat')
            : iconOnly
              ? title
              : undefined
        }
        textValue={title}
        aria-label={title}
        aria-current={active || undefined}
        className={iconOnly ? 'justify-center px-1' : undefined}
        onSelect={() => {
          handedOffFocus.current = insertion
          if (!apply(target, action)) handedOffFocus.current = false
        }}
      >
        <Icon aria-hidden="true" />
        {!iconOnly && <span>{title}</span>}
        {!insertion && !iconOnly && (
          <span className="visual-editor__line-key" aria-hidden="true">
            {active ? <Check /> : markers[action]}
          </span>
        )}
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
          <Plus size={15} aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        data-testid="visual-line-menu"
        aria-label={label}
        align="start"
        side="bottom"
        sideOffset={6}
        collisionPadding={8}
        className="visual-editor__block-menu visual-editor__line-menu inline-command-menu w-[16.5rem] max-w-[calc(100vw-1rem)] overscroll-contain rounded-xl p-1.5"
        onKeyDown={moveAcross}
        onClickCapture={(event) => {
          if (
            event.target instanceof Element &&
            event.target.closest('[data-line-handoff]')
          )
            handedOffFocus.current = true
        }}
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
        {positionInDoc.parent.isTextblock && (
          <>
            <div role="group" aria-label={t('visual.blockFormats')}>
              <DropdownMenuLabel className="visual-editor__line-label">
                {t('visual.lineMenu.current')}
                <span>
                  {current
                    .map((kind) => t(`visual.command.${kind}`))
                    .join(' · ')}
                </span>
              </DropdownMenuLabel>
              <div className="grid grid-cols-7">{textStyles.map(item)}</div>
              <ListFormatHint position={positionInDoc} />
              <div
                className={
                  layoutItems
                    ? 'inline-block-formats grid grid-cols-2'
                    : undefined
                }
              >
                {blockStyles.map(item)}
              </div>
            </div>
            <DropdownMenuSeparator />
          </>
        )}
        {open && layoutItems?.(target)}
        <DropdownMenuLabel className="visual-editor__line-label">
          {t('visual.lineMenu.add')}
        </DropdownMenuLabel>
        <div className="grid grid-cols-2">
          {visualLineInsertions.map(item)}
          <DropdownMenuItem
            className="odd:col-span-2"
            data-testid="visual-line-insert-below"
            disabled={open && !canApply(target, 'insertBelow')}
            onSelect={() => apply(target, 'insertBelow')}
          >
            <CornerDownLeft aria-hidden="true" />
            {t('visual.lineMenu.insertBelow')}
          </DropdownMenuItem>
        </div>
        {open && extraItems?.(target)}
      </DropdownMenuContent>
    </DropdownMenu>,
    paper,
  )
}
