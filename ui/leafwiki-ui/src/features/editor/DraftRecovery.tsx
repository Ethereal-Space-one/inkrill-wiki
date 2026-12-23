import { Button } from '@/components/ui/button'
import type { Page } from '@/lib/api/pages'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  discardDraft,
  findDrafts,
  restoreDraft,
  trackDraft,
} from './localDraft'
import { isDirtyState, usePageEditorStore } from './pageEditorStore'

export function DraftRecovery({
  userId,
  visit,
  onRestore,
}: {
  userId: string
  visit: Page
  onRestore: () => void
}) {
  const { t } = useTranslation('editor')
  const [drafts, setDrafts] = useState<ReturnType<typeof findDrafts>>([])
  const [failed, setFailed] = useState(false)
  const tracker = useRef<ReturnType<typeof trackDraft> | null>(null)
  const dirty = usePageEditorStore(isDirtyState)
  const review = usePageEditorStore((state) => state.review)
  useEffect(() => {
    if (usePageEditorStore.getState().initialPage !== visit) return
    try {
      setDrafts(findDrafts(userId, visit))
    } catch {
      setFailed(true)
    }
    const session = trackDraft(userId, visit, () => setFailed(true))
    tracker.current = session
    return () => session.stop()
  }, [userId, visit])

  const discard = (index: number) => {
    try {
      discardDraft(drafts[index])
      setDrafts((records) => records.filter((_, i) => i !== index))
    } catch {
      setFailed(true)
    }
  }
  const restore = (index: number) => {
    const state = usePageEditorStore.getState()
    if (state.initialPage !== visit || !state.page || isDirtyState(state))
      return
    restoreDraft(state.page, drafts[index].draft)
    if (tracker.current?.flush()) discard(index)
    onRestore()
  }
  return (
    <>
      {failed && (
        <p className="text-destructive px-4 py-2 text-sm" role="alert">
          {t('draft.unavailable')}
        </p>
      )}
      {dirty && review === 'restored' && (
        <p className="bg-muted px-4 py-2 text-sm" role="status">
          {t('draft.paused')}
        </p>
      )}
      {!dirty && drafts.length > 0 && (
        <div className="max-h-36 shrink-0 overflow-auto">
          {drafts.map(({ key, draft }, index) => (
            <div
              key={key}
              className="bg-muted flex flex-wrap items-center gap-2 px-4 py-2 text-sm"
              data-testid="local-draft"
            >
              <p className="mr-auto">
                {t('draft.found', {
                  time: new Date(draft.savedAt).toLocaleString(),
                })}{' '}
                {visit.version !== draft.version && t('draft.changed')}
              </p>
              <Button size="sm" variant="ghost" onClick={() => discard(index)}>
                {t('draft.discard')}
              </Button>
              <Button
                size="sm"
                onClick={() => restore(index)}
                data-testid="restore-local-draft"
              >
                {t('draft.restore')}
              </Button>
            </div>
          ))}
        </div>
      )}
    </>
  )
}
