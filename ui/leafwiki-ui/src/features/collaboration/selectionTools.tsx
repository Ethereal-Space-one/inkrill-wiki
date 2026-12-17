import { Button } from '@/components/ui/button'
import i18n from '@/lib/i18n'
import { closeHistory } from 'prosemirror-history'
import { TextSelection, type EditorState } from 'prosemirror-state'
import type { EditorView } from 'prosemirror-view'
import type { ReactNode } from 'react'
import { VisualSelectionTools } from '../editor/visual/VisualSelectionTools'
import {
  actions,
  formatIcons,
  isVisualActionAvailable,
} from '../editor/visual/visualCommands'
import { visualFormatState } from '../editor/visual/visualFormatState'
import '../editor/visual/visualEditor.css'

const formats = ['bold', 'italic', 'strikethrough', 'inlineCode'] as const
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
) {
  let current: EditorState | null = null
  let dismiss: (() => boolean) | undefined
  const session = {
    view,
    handle: { focus: () => view.focus() },
    onSelectionEscape(handler?: () => boolean) {
      dismiss = handler
    },
  }

  function hide() {
    if (!current) return
    current = null
    render(null)
  }

  return {
    hide,
    escape: () => dismiss?.() ?? false,
    update() {
      const state = view.state
      const { selection } = state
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
      function run(format: Format) {
        // A remote update, IME start or permission change may have
        // invalidated the selection between pointer-down and click.
        if (
          view.isDestroyed ||
          !view.editable ||
          view.composing ||
          current !== state ||
          view.state !== state
        )
          return
        actions[format]?.(state, (tr) => view.dispatch(closeHistory(tr)))
        view.focus()
      }
      render(
        <VisualSelectionTools
          session={session}
          selection={selection}
          testId="live-selection-tools"
        >
          {formatButtons(state, pressed, run)}
        </VisualSelectionTools>,
      )
    },
  }
}
