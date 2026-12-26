import { Button } from '@/components/ui/button'
import i18n from '@/lib/i18n'
import { Link2Off, RemoveFormatting, X } from 'lucide-react'
import { openInlineLink } from './openInlineLink'
import { visualSchema } from '../editor/visual/model'
import { closeHistory } from 'prosemirror-history'
import { TextSelection, type EditorState } from 'prosemirror-state'
import type { EditorView } from 'prosemirror-view'
import type { ReactNode } from 'react'
import { VisualSelectionTools } from '../editor/visual/VisualSelectionTools'
import { trackSelectionPointer } from '../editor/visual/visualSelectionPointer'
import {
  actions,
  formatIcons,
  isVisualActionAvailable,
} from '../editor/visual/visualCommands'
import { visualFormatState } from '../editor/visual/visualFormatState'
import { MarkdownLink } from '../preview/MarkdownLink'
import '../editor/visual/visualEditor.css'

const formats = [
  'bold',
  'italic',
  'strikethrough',
  'inlineCode',
  'link',
] as const
type Format = (typeof formats)[number]

function formatButtons(
  state: EditorState,
  pressed: ReturnType<typeof visualFormatState>['pressed'],
  run: (format: Format) => void,
) {
  return formats.map((format) => {
    const Icon = formatIcons[format]
    const label = i18n.t(`visual.command.${format}`, { ns: 'editor' })
    return (
      <Button
        type="button"
        key={format}
        data-testid={`live-format-${format}`}
        className="live-format-button"
        variant="ghost"
        size="icon"
        aria-label={label}
        title={label}
        aria-pressed={pressed[format]}
        disabled={!isVisualActionAvailable(state, format)}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => run(format)}
      >
        <Icon size={17} aria-hidden="true" />
      </Button>
    )
  })
}

// Render through the page's existing React tree. The editor owns the
// selection and commands, and the shared floating panel owns positioning.
export function createSelectionTools(
  view: EditorView,
  render: (tools: ReactNode) => void,
  commandView: () => EditorView | undefined,
) {
  let current: EditorState | null = null
  let link:
    { href: string; from: number; to: number; anchor: HTMLElement } | undefined
  let dismiss: (() => boolean) | undefined
  const session = {
    view,
    selectionPointer: trackSelectionPointer(view.dom),
    handle: { focus: () => view.focus() },
    onSelectionEscape(handler?: () => boolean) {
      dismiss = handler
    },
  }

  function hide() {
    link = undefined
    if (!current) return
    current = null
    render(null)
  }

  function repairLink() {
    if (!link || current !== view.state || commandView() !== view) return
    const { doc, tr } = view.state
    let { from, to } = link
    const raw = link.anchor.dataset.inlineLink
    const mark = visualSchema.marks.link.isInSet(
      doc.resolve(from).nodeAfter?.marks ?? [],
    )
    if (mark && mark.attrs.href === raw) {
      // Style runs and peer selections can split a single Markdown caption.
      while (from > 0) {
        const before = doc.resolve(from).nodeBefore
        if (!before?.isText || !mark.isInSet(before.marks)) break
        from -= before.nodeSize
      }
      while (to < doc.content.size) {
        const after = doc.resolve(to).nodeAfter
        if (!after?.isText || !mark.isInSet(after.marks)) break
        to += after.nodeSize
      }
    } else if (raw?.startsWith('[[') && doc.textBetween(from, to) === raw) {
      // Preserve wiki syntax and aliases. Only select the editable target.
      from += 2
      to = from + raw.slice(2, -2).split('|')[0].length
    } else return
    hide()
    view.dispatch(tr.setSelection(TextSelection.create(doc, from, to)))
    if (mark)
      openInlineLink(
        commandView,
        view.state,
        i18n.t('visual.changeRejected', { ns: 'editor' }),
      )
    else view.focus()
  }

  function renderLink(href: string) {
    const { selection } = view.state
    if (!selection.empty && selection instanceof TextSelection) return
    current = view.state
    const missing = link?.anchor.dataset.brokenLink
    const label = missing?.replace(/^wikilink:/, '')
    render(
      <VisualSelectionTools
        session={session}
        selection={selection}
        testId="live-link-tools"
        onOutsidePointerDown={hide}
      >
        {missing && (
          <Link2Off
            size={15}
            aria-label={i18n.t('summaryCard.broken', { ns: 'brokenLinks' })}
            className="text-error ml-1 shrink-0"
          />
        )}
        <span
          title={label}
          className={
            missing
              ? 'live-link-target max-w-[min(18rem,48vw)] min-w-0 truncate px-1'
              : 'max-w-[min(16rem,65vw)] truncate px-2 py-1'
          }
          onMouseDown={(event) => event.preventDefault()}
        >
          <MarkdownLink href={href}>
            {label ||
              (href.startsWith('wikilink-')
                ? i18n.t('visual.command.link', { ns: 'editor' })
                : href)}
          </MarkdownLink>
        </span>
        {missing && (
          <Button
            type="button"
            data-testid="live-link-repair"
            variant="ghost"
            size="sm"
            className="live-link-repair text-brand shrink-0 px-2"
            onMouseDown={(event) => event.preventDefault()}
            onClick={repairLink}
          >
            {i18n.t('repair', { ns: 'brokenLinks' })}
          </Button>
        )}
        <Button
          type="button"
          data-testid="live-link-close"
          variant="ghost"
          size="icon"
          className="live-format-button shrink-0"
          aria-label={i18n.t('dialog.closeSrOnly', { ns: 'common' })}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            hide()
            view.focus()
          }}
        >
          <X aria-hidden="true" size={16} />
        </Button>
      </VisualSelectionTools>,
    )
  }

  return {
    hide,
    destroy() {
      session.selectionPointer.destroy()
      hide()
    },
    escape() {
      link = undefined
      return dismiss?.() ?? false
    },
    showLink(href: string, anchor: HTMLElement) {
      // Touch browsers can publish the new caret after click. Only keep
      // the panel for that same link in the same document.
      link = {
        anchor,
        href,
        from: view.posAtDOM(anchor, 0),
        to: view.posAtDOM(anchor, anchor.childNodes.length),
      }
      renderLink(href)
    },
    update() {
      const state = view.state
      const { selection } = state
      if (
        link &&
        view.editable &&
        !view.composing &&
        state.doc === current?.doc &&
        selection.empty &&
        selection.head >= link.from &&
        selection.head <= link.to
      )
        return renderLink(link.href)
      link = undefined
      if (
        !view.editable ||
        view.composing ||
        selection.empty ||
        !(selection instanceof TextSelection)
      )
        return hide()
      const { pressed, hasSelection } = visualFormatState(state)
      if (
        !hasSelection ||
        !formats.some((format) => isVisualActionAvailable(state, format))
      )
        return hide()
      current = state
      const { from, to } = selection
      // Keep link destinations, block structure and embedded content intact.
      const { strong, em, strike, code, highlight, text_color } =
        visualSchema.marks
      const styles = [strong, em, strike, code, highlight, text_color]
      const clearLabel = i18n.t('visual.clearStyles', { ns: 'editor' })
      function run(format: Format | 'clear') {
        // A remote update, IME start or permission change may have
        // invalidated the selection between pointer-down and click.
        if (commandView() !== view || current !== state || view.state !== state)
          return
        if (format === 'link') {
          return openInlineLink(
            commandView,
            state,
            i18n.t('visual.changeRejected', { ns: 'editor' }),
          )
        }
        if (format === 'clear') {
          const tr = state.tr
          for (const mark of styles) tr.removeMark(from, to, mark)
          if (tr.docChanged) view.dispatch(closeHistory(tr))
        } else actions[format]?.(state, (tr) => view.dispatch(closeHistory(tr)))
        view.focus()
      }
      render(
        <VisualSelectionTools
          session={session}
          selection={selection}
          testId="live-selection-tools"
          avoidContext
        >
          {formatButtons(state, pressed, run)}
          {styles.some((mark) => state.doc.rangeHasMark(from, to, mark)) && (
            <Button
              type="button"
              className="live-format-button"
              variant="ghost"
              size="icon"
              data-testid="live-format-clear"
              aria-label={clearLabel}
              title={clearLabel}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => run('clear')}
            >
              <RemoveFormatting size={17} aria-hidden />
            </Button>
          )}
        </VisualSelectionTools>,
      )
    },
  }
}
