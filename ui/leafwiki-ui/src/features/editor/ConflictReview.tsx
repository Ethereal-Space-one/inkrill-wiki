import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { buildLineDiff } from '@/features/history/lineDiff'
import { asApiLocalizedError, mapApiError } from '@/lib/api/errors'
import { getPageById, type Page } from '@/lib/api/pages'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { usePageEditorStore, type PageEditorState } from './pageEditorStore'
import { toEditorPropertyFields } from './typedFrontmatter'

function comparable({
  title,
  slug,
  tags,
  content,
  frontmatterFields,
}: Pick<
  PageEditorState,
  'title' | 'slug' | 'tags' | 'content' | 'frontmatterFields'
>) {
  return [
    '# ' + title,
    '/' + slug,
    'tags ' + JSON.stringify(tags),
    ...frontmatterFields.map(
      (field) => field.key + ' (' + field.type + ') ' + field.value,
    ),
    '',
    content,
  ].join('\n')
}

function Changes({ server }: { server: Page }) {
  const { t } = useTranslation('editor')
  const diff = useMemo(() => {
    const remote = comparable({
      ...server,
      tags: server.tags ?? [],
      frontmatterFields: toEditorPropertyFields(server.frontmatterFields ?? []),
    })
    const local = comparable(usePageEditorStore.getState())
    const result = buildLineDiff(remote, local)
    return { remote, local, ...result }
  }, [server])

  return (
    <div
      className="min-h-0 overflow-auto rounded-md border text-sm"
      data-testid="conflict-diff"
    >
      <p className="bg-background sticky top-0 flex flex-wrap gap-4 border-b px-3 py-2">
        <span>
          − {t('draft.server')} ({diff.summary.removedLines})
        </span>
        <span>
          + {t('draft.local')} ({diff.summary.addedLines})
        </span>
      </p>
      {diff.tooLarge || diff.lines.length > 4000 ? (
        <div className="grid gap-2 p-3 sm:grid-cols-2">
          <pre className="break-all whitespace-pre-wrap">{diff.remote}</pre>
          <pre className="break-all whitespace-pre-wrap">{diff.local}</pre>
        </div>
      ) : (
        <pre className="break-all whitespace-pre-wrap">
          {diff.lines.map((line, i) => (
            <span
              key={i}
              className={
                line.kind === 'added'
                  ? 'block bg-emerald-500/15 px-3'
                  : line.kind === 'removed'
                    ? 'block bg-red-500/15 px-3'
                    : 'text-muted-foreground block px-3'
              }
            >
              {line.kind === 'added'
                ? '+ '
                : line.kind === 'removed'
                  ? '− '
                  : '  '}
              {line.value}
            </span>
          ))}
        </pre>
      )}
    </div>
  )
}

export function ConflictReview({
  visit,
  close,
  onSaved,
}: {
  visit: Page
  close: () => void
  onSaved: (page: Page, copy: boolean) => void
}) {
  const { t } = useTranslation('editor')
  const [server, setServer] = useState<Page>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const title = usePageEditorStore((state) => state.title)

  useEffect(() => {
    const controller = new AbortController()
    getPageById(visit.id, controller.signal)
      .then((fresh) => {
        if (controller.signal.aborted) return
        if (fresh.id !== visit.id)
          throw new Error(t('pageEditor.conflictAgainMessage'))
        setServer(fresh)
      })
      .catch((err) => {
        if (!controller.signal.aborted)
          setError(
            mapApiError(err, t('pageEditor.unknownErrorFallback')).message,
          )
      })
    return () => controller.abort()
  }, [attempt, visit, t])

  const save = async (copy: boolean) => {
    const state = usePageEditorStore.getState()
    if (busy || !server || state.initialPage !== visit) return
    setBusy(true)
    setError('')
    try {
      const page = copy
        ? await state.saveCopy(server, t('draft.copyTitle', { title }))
        : await state.savePage({ reviewed: server })
      if (page && usePageEditorStore.getState().initialPage === visit)
        onSaved(page, copy)
    } catch (err) {
      if (asApiLocalizedError(err)?.code === 'page_version_conflict') {
        setServer(undefined)
        setAttempt((i) => i + 1)
        setError(t('draft.changed'))
      } else {
        setError(mapApiError(err, t('pageEditor.saveErrorFallback')).message)
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close()
      }}
    >
      <DialogContent
        className="max-h-[90dvh] max-w-3xl grid-rows-[auto_minmax(0,1fr)_auto]"
        data-testid="page-save-version-conflict-toast"
      >
        <DialogHeader>
          <DialogTitle>{t('draft.changed')}</DialogTitle>
          <DialogDescription>{t('draft.explain')}</DialogDescription>
        </DialogHeader>
        {server ? (
          <Changes server={server} />
        ) : (
          <p role="status">{error ? '' : t('mode.loading')}</p>
        )}
        <div className="space-y-3">
          {error && (
            <p role="alert" className="text-destructive text-sm">
              {error}
            </p>
          )}
          <DialogFooter className="gap-2 sm:flex-wrap">
            <Button variant="ghost" disabled={busy} onClick={close}>
              {t('draft.edit')}
            </Button>
            {server ? (
              <>
                <Button
                  variant="outline"
                  className="text-destructive"
                  disabled={busy}
                  data-testid="page-save-version-conflict-action"
                  onClick={() => save(false)}
                >
                  {t('draft.overwrite')}
                </Button>
                <Button
                  disabled={busy}
                  onClick={() => save(true)}
                  data-testid="save-draft-copy"
                >
                  {t('draft.copy')}
                </Button>
              </>
            ) : (
              error && (
                <Button
                  onClick={() => {
                    setError('')
                    setAttempt((i) => i + 1)
                  }}
                >
                  {t('draft.retry')}
                </Button>
              )
            )}
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  )
}
