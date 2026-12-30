import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog'
import type { Node } from 'prosemirror-model'
import type { EditorState } from 'prosemirror-state'
import type { EditorView } from 'prosemirror-view'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ColumnsBlockDialog } from './ColumnsBlockDialog'
import { MediaBlockDialog } from './MediaBlockDialog'
import type { LayoutValue } from './LayoutBlockSource'
import { applyStructured } from './StructuredBlockCommands'
import type { CommandSession } from './inlineCommandActions'

type Props = {
  pageId: string
  state: EditorState
  view: EditorView
  onClose: () => void
} & (
  | { original: Node; initial: LayoutValue; session?: never; kind?: never }
  | {
      kind: Exclude<LayoutValue['kind'], 'subpages'>
      session: { current: CommandSession | null }
      original?: never
      initial?: never
    }
)

export function LayoutBlockDialog({
  initial,
  kind,
  view,
  state,
  pageId,
  original,
  session,
  onClose,
}: Props) {
  const { t } = useTranslation('editor')
  const [changed, setChanged] = useState(false)
  function active() {
    return (
      !view.isDestroyed &&
      view.editable &&
      !view.composing &&
      !view.dom.closest('[hidden]') &&
      (!session || session.current?.commandView() === view)
    )
  }
  const isCurrent = () => active() && view.state === state
  function onApply(value: LayoutValue | null) {
    return isCurrent() && applyStructured(view, state, value, original)
  }
  function onReturnFocus() {
    if (active()) view.focus()
  }
  const props = { onApply, onClose, onReturnFocus }
  if (initial?.kind === 'columns' || kind === 'columns') {
    return (
      <ColumnsBlockDialog
        {...props}
        initial={initial?.kind === 'columns' ? initial : undefined}
      />
    )
  }
  if (initial?.kind === 'subpages') {
    return (
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open) onClose()
        }}
      >
        <DialogContent
          data-testid="structured-dialog"
          className="max-w-sm"
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            onReturnFocus()
          }}
        >
          <DialogTitle>{t('layoutBlocks.removeList')}</DialogTitle>
          <DialogDescription>{t('layoutBlocks.keepPages')}</DialogDescription>
          {changed && (
            <p role="alert" className="text-destructive text-sm">
              {t('visual.targetChanged')}
            </p>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="outline" onClick={onClose}>
              {t('structured.cancel')}
            </Button>
            <Button
              variant="destructive"
              data-testid="structured-confirm-delete"
              onClick={() => {
                if (onApply(null)) onClose()
                else setChanged(true)
              }}
            >
              {t('structured.confirm')}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    )
  }
  const mediaKind = initial?.kind ?? kind
  if (!mediaKind) return null
  return (
    <MediaBlockDialog
      {...props}
      pageId={pageId}
      kind={mediaKind}
      initial={initial}
      isCurrent={isCurrent}
    />
  )
}
