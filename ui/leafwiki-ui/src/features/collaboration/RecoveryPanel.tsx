import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { ConflictReview } from './ConflictReview'
import type { useDocumentSession } from './useDocumentSession'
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

type Connection = ReturnType<typeof useDocumentSession>
export function RecoveryPanel({
  connection: { state, session },
}: {
  connection: Connection
}) {
  const { t } = useTranslation('viewer', { keyPrefix: 'collaboration' })
  return (
    <>
      {state.drafts.map((d) => (
        <div
          key={d.key}
          className="flex flex-wrap items-center gap-2 border-b bg-slate-50 px-5 py-2 text-sm dark:bg-slate-900"
        >
          <div className="min-w-0 basis-full">
            <span className="break-words">
              {t(d.manualSave ? 'draftManual' : 'draft')} ·{' '}
              {new Date(d.savedAt).toLocaleString()}
            </span>
            {d.inMemory && <p role="alert">{t('noStorage')}</p>}
            {state.snapshot &&
              d.content !== state.snapshot.content &&
              d.original !== state.snapshot.content && (
                <p
                  data-testid="live-draft-changed"
                  className="text-muted-foreground text-xs"
                >
                  {t('draftNewer')}
                </p>
              )}
            <details data-testid="live-draft-preview" className="mt-1">
              <summary className="text-brand w-fit cursor-pointer">
                {t('draftPreview')}
              </summary>
              <div className="grid gap-2 py-2 sm:grid-cols-2">
                <div className="min-w-0">
                  <p>{t('draft')}</p>
                  <pre className="max-h-44 overflow-auto px-2 py-1 text-xs break-all whitespace-pre-wrap">
                    {d.content}
                  </pre>
                </div>
                {state.snapshot && (
                  <div className="min-w-0">
                    <p>{t('draftCurrent')}</p>
                    <pre className="max-h-44 overflow-auto px-2 py-1 text-xs break-all whitespace-pre-wrap">
                      {state.snapshot.content}
                    </pre>
                  </div>
                )}
              </div>
            </details>
          </div>
          <Button
            size="sm"
            data-testid="live-resume"
            disabled={state.dirty || !state.connected}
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
      {state.review && state.conflict !== undefined && (
        <ConflictReview
          key={state.review.version}
          review={state.review}
          remote={state.conflict}
          online={state.connected}
          onResolve={(choices) =>
            session.current?.resolve(state.review!.version, choices)
          }
          onAdopt={() => session.current?.adopt(state.review!.version)}
        />
      )}
    </>
  )
}
export function RecoveryActions({
  connection: { state, session, denied },
}: {
  connection: Connection
}) {
  const { t } = useTranslation('viewer', { keyPrefix: 'collaboration' })
  return (
    <>
      {state.dirty && !denied && (
        <Button
          size="sm"
          variant="outline"
          onClick={() => download(session.current?.text() ?? '')}
        >
          {t('download')}
        </Button>
      )}
      {(state.status === 'failed' ||
        state.status === 'offline' ||
        (state.review && !state.connected)) && (
        <Button
          size="sm"
          variant="secondary"
          onClick={() => session.current?.retry()}
        >
          {t('retry')}
        </Button>
      )}
    </>
  )
}
