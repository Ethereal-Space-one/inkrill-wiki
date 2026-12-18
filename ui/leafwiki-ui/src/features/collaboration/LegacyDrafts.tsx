import { memo, useEffect, useReducer, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { isCurrentSession } from '@/lib/api/browserSession'
import type { Page } from '@/lib/api/pages'
import { useSessionStore } from '@/stores/session'
import { DraftChanges } from '../editor/ConflictReview'
import { sessionMatches } from '../editor/editorSession'
import { findDrafts, type Draft } from '../editor/localDraft'

// Old drafts belong to a browser, account and page, not to the shared room.
// Never import them into the live document, or consume the original record.
function available(userId: string, page: Page) {
  if (!isCurrentSession() || !sessionMatches(userId)) return []
  try {
    return findDrafts(userId, page)
  } catch {
    // Storage can be disabled independently of live editing.
    return []
  }
}

function download(draft: Draft, format: 'md' | 'json') {
  const content =
    format === 'md' ? draft.content : JSON.stringify(draft, null, 2)
  const type =
    format === 'md' ? 'text/markdown;charset=utf-8' : 'application/json'
  const url = URL.createObjectURL(new Blob([content], { type }))
  const link = document.createElement('a')
  link.href = url
  link.download = 'inkrill-draft-' + draft.savedAt + '.' + format
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export const LegacyDrafts = memo(function LegacyDrafts({
  page,
  userId,
}: {
  page: Page
  userId: string
}) {
  const { t } = useTranslation(['editor', 'viewer'])
  const user = useSessionStore((state) => state.user)
  const [expanded, setExpanded] = useState<string>()
  const [, refresh] = useReducer((n: number) => n + 1, 0)
  useEffect(() => {
    const update = () => refresh()
    window.addEventListener('storage', update)
    return () => window.removeEventListener('storage', update)
  }, [])
  if (user && (user.id !== userId || user.role === 'viewer')) return null
  const drafts = available(userId, page)
  if (!drafts.length) return null

  return (
    <div className="max-h-[45dvh] shrink-0 overflow-auto border-b text-sm">
      {drafts.map(({ key, draft }) => {
        // A different tab may have switched accounts or replaced this draft
        // after render, before the storage event arrives.
        function save(format: 'md' | 'json') {
          const current = available(userId, page).find(
            (record) => record.key === key,
          )
          if (current?.draft.savedAt === draft.savedAt)
            download(current.draft, format)
          else refresh()
        }

        const comparing = expanded === key
        return (
          <div className="bg-muted px-4 py-2" key={key}>
            <div className="flex flex-wrap items-center gap-2">
              <span className="mr-auto">
                {t('draft.found', {
                  time: new Date(draft.savedAt).toLocaleString(),
                })}{' '}
                {draft.version !== page.version && t('draft.changed')}
              </span>
              <Button
                size="sm"
                variant="ghost"
                aria-expanded={comparing}
                onClick={() => setExpanded(comparing ? undefined : key)}
              >
                {t('draft.compare')}
              </Button>
              <Button size="sm" variant="outline" onClick={() => save('md')}>
                {t('viewer:collaboration.download')} · Markdown
              </Button>
              <Button size="sm" variant="outline" onClick={() => save('json')}>
                {t('viewer:collaboration.download')} · JSON
              </Button>
            </div>
            {comparing && <DraftChanges server={page} draft={draft} />}
          </div>
        )
      })}
    </div>
  )
})
