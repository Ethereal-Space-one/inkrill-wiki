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
          <span>
            {t('draft')} · {new Date(d.savedAt).toLocaleString()}
          </span>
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
