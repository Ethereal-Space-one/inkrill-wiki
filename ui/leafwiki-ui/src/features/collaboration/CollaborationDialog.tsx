import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog'

import { useDocumentSession, type LivePage } from './useDocumentSession'
import { ManualSave } from './ManualSave'
import { memberGroups } from './memberGroups'
import { RecoveryActions, RecoveryPanel } from './RecoveryPanel'

function DocumentBody({
  dirty,
  close,
  ...props
}: LivePage & { dirty: { current: boolean }; close: () => void }) {
  const { t } = useTranslation('viewer', { keyPrefix: 'collaboration' })
  const connection = useDocumentSession(props, false, dirty)
  const { state, host } = connection
  const groups = memberGroups(state)
  return (
    <>
      <div className="border-b px-5 py-4 pr-12">
        <DialogTitle className="truncate">
          {state.title || props.title}
        </DialogTitle>
        <DialogDescription asChild>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
            <span
              role="status"
              data-testid="live-status"
              data-status={state.status}
              className={
                state.status === 'saved'
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : state.status === 'conflict' ||
                      state.status === 'historyFailed' ||
                      state.storageFailed
                    ? 'text-destructive'
                    : ''
              }
            >
              {state.manualSave && state.status === 'pending'
                ? t('localOnly')
                : t(state.status)}
              {state.storageFailed && ' · ' + t('noStorage')}
            </span>
            {groups.map(([m, ...others]) => (
              <span
                key={m.userId}
                className="inline-flex max-w-52 items-center gap-1.5 rounded-full bg-slate-100 px-2 py-1 text-xs text-slate-800 dark:bg-slate-800 dark:text-slate-100"
                data-testid="live-member"
              >
                <span
                  aria-hidden
                  className="size-2 shrink-0 rounded-full"
                  style={{ backgroundColor: m.color }}
                />
                <span className="truncate">{m.username}</span>
                {!m.canEdit && t('readOnly')}
                {others.length > 0 && (
                  <span className="shrink-0">
                    {t('connections', { count: others.length + 1 })}
                  </span>
                )}
              </span>
            ))}
          </div>
        </DialogDescription>
      </div>
      <div className="min-h-0 overflow-auto overscroll-contain">
        <RecoveryPanel connection={connection} />
        {connection.pasteDialog}
        <div
          ref={host}
          onKeyDownCapture={(event) => {
            if (
              (event.metaKey || event.ctrlKey) &&
              !event.altKey &&
              !event.shiftKey &&
              event.key.toLowerCase() === 's'
            ) {
              event.preventDefault()
              if (!event.nativeEvent.isComposing)
                void connection.session.current?.saveNow()
            }
          }}
          className="mx-auto max-w-3xl px-6 py-10 sm:px-10"
        />
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2 border-t px-5 py-3">
        <RecoveryActions connection={connection} />
        <ManualSave
          state={state}
          onSave={() => void connection.session.current?.saveNow()}
        />
        <Button
          size="sm"
          variant="outline"
          data-testid="live-close"
          onClick={close}
        >
          {t('close')}
        </Button>
      </div>
    </>
  )
}
export default function CollaborationDialog({
  onClose,
  ...props
}: LivePage & { onClose: () => void }) {
  const { t } = useTranslation('viewer', { keyPrefix: 'collaboration' })
  const dirty = useRef(false)
  const close = () => {
    if (dirty.current && !window.confirm(t('leave'))) return
    onClose()
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close()
      }}
    >
      <DialogContent
        onInteractOutside={(e) => e.preventDefault()}
        className="h-[min(94dvh,960px)] w-[min(96vw,1050px)] max-w-none grid-rows-[auto_minmax(0,1fr)_auto] gap-0 overflow-hidden p-0"
        data-testid="live-dialog"
      >
        <DocumentBody {...props} dirty={dirty} close={close} />{' '}
      </DialogContent>
    </Dialog>
  )
}
