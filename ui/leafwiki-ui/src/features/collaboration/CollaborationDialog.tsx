import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog'
import { joinDocument, type LiveState } from './session'

function download(content: string) {
  const url = URL.createObjectURL(
    new Blob([content], { type: 'text/markdown;charset=utf-8' }),
  )
  const link = document.createElement('a')
  link.href = url
  link.download = 'inkrill-draft.md'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function DocumentBody({
  id,
  userId,
  title,
  onClose,
  dirty,
}: Props & { dirty: { current: boolean } }) {
  const { t } = useTranslation('viewer', { keyPrefix: 'collaboration' })
  const label = t('body')
  const rejected = t('rejected')
  const host = useRef<HTMLDivElement>(null)
  const session = useRef<ReturnType<typeof joinDocument> | null>(null)
  const [state, setState] = useState<LiveState>({
    title,
    status: 'connecting',
    members: [],
    dirty: false,
    storageFailed: false,
    drafts: [],
  })
  useEffect(() => {
    const connection = joinDocument(
      host.current!,
      id,
      userId,
      label,
      (s) => {
        dirty.current = s.dirty
        setState(s)
      },
      () => toast.error(rejected),
    )
    session.current = connection
    return () => connection.destroy()
  }, [id, userId, label, rejected, dirty])
  const denied = state.status === 'denied' || state.status === 'unavailable'
  return (
    <>
      <div className="border-b px-5 py-4 pr-12">
        <DialogTitle className="truncate">{state.title || title}</DialogTitle>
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
              {t(state.status)}
              {state.storageFailed && ' · ' + t('noStorage')}
            </span>
            {state.members.map((m) => (
              <span
                key={m.clientId}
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
              </span>
            ))}
          </div>
        </DialogDescription>
      </div>
      <div className="min-h-0 overflow-auto overscroll-contain">
        {state.drafts.map((d) => (
          <div
            key={d.key}
            className="flex flex-wrap items-center gap-2 border-b bg-slate-50 px-5 py-2 text-sm dark:bg-slate-900"
          >
            <span>
              {t('draft')} · {new Date(d.savedAt).toLocaleString()}
            </span>
            <Button
              size="sm"
              data-testid="live-resume"
              disabled={state.dirty}
              onClick={() => session.current?.restore(d)}
            >
              {t('resume')}
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => download(d.content)}
            >
              {t('download')}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                if (window.confirm(t('discardConfirm')))
                  session.current?.forget(d)
              }}
            >
              {t('discard')}
            </Button>
          </div>
        ))}
        {state.conflict !== undefined && (
          <div className="space-y-2 border-b bg-slate-50 px-5 py-4 text-sm dark:bg-slate-900">
            <p>{t('compare')}</p>
            <pre
              className="bg-background max-h-48 overflow-auto rounded-md border p-3 whitespace-pre-wrap"
              data-testid="live-remote"
            >
              {state.conflict}
            </pre>
            <Button
              size="sm"
              onClick={() => {
                if (window.confirm(t('discardConfirm')))
                  session.current?.adopt()
              }}
              data-testid="live-adopt"
            >
              {t('adopt')}
            </Button>
          </div>
        )}
        <div ref={host} className="mx-auto max-w-3xl px-6 py-10 sm:px-10" />
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2 border-t px-5 py-3">
        {state.dirty && !denied && (
          <Button
            size="sm"
            variant="outline"
            onClick={() => download(session.current?.text() ?? '')}
          >
            {t('download')}
          </Button>
        )}
        {(state.status === 'failed' || state.status === 'offline') && (
          <Button
            size="sm"
            variant="secondary"
            onClick={() => session.current?.retry()}
          >
            {t('retry')}
          </Button>
        )}
        <Button
          size="sm"
          variant="outline"
          data-testid="live-close"
          onClick={onClose}
        >
          {t('close')}
        </Button>
      </div>
    </>
  )
}

type Props = { id: string; userId: string; title: string; onClose: () => void }
export default function CollaborationDialog(props: Props) {
  const { t } = useTranslation('viewer', { keyPrefix: 'collaboration' })
  const dirty = useRef(false)
  const close = () => {
    if (dirty.current && !window.confirm(t('leave'))) return
    props.onClose()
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
        <DocumentBody {...props} dirty={dirty} onClose={close} />
      </DialogContent>
    </Dialog>
  )
}
