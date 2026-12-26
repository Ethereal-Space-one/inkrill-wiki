import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { fetchTrash, type TrashItem, type TrashList } from '@/lib/api/trash'
import { createNavigationVisitState } from '@/lib/navigationVisit'
import { useDateTimeFormat } from '@/lib/useDateTimeFormat'
import { RefreshCw, Search, Trash2, Undo2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { useSetTitle } from '../viewer/setTitle'
import TrashActionDialog, { type TrashAction } from './TrashActionDialog'

function DeletingAccount({ item }: { item: TrashItem }) {
  const { t } = useTranslation('trash')
  const {
    deletedBy: id,
    deletedByName: original,
    deletedByCurrentName: current,
    deletedByMissing: missing,
  } = item
  if (!id) return null

  // A name restored from an old record may have been reused. Always
  // keep the immutable ID accessible, even when two accounts look alike.
  const label = (
    <>
      {t('deletedBy', { user: original || current || id })}
      {missing
        ? ' · ' + t('accountMissing')
        : original && current && current !== original
          ? ' · ' + t('renamed', { user: current })
          : null}
    </>
  )
  if (!original && !current) return <span>{label}</span>
  return (
    <details className="min-w-0" data-testid="trash-actor">
      <summary className="text-foreground cursor-pointer rounded-sm hover:underline">
        {label}
        <span className="sr-only"> {t('accountId')}</span>
      </summary>
      <div className="mt-1">
        {t('accountId')} <code className="select-all">{id}</code>
      </div>
    </details>
  )
}

export default function TrashSettings() {
  const { t } = useTranslation('trash')
  const { formatDateTime } = useDateTimeFormat()
  useSetTitle({ title: t('title') })
  const [query, setQuery] = useState('')
  const [revision, refresh] = useState(0)
  const [list, setList] = useState<TrashList | null>(null)
  const [failed, setFailed] = useState(false)
  const [selection, select] = useState<{
    item: TrashItem
    action: TrashAction
  } | null>(null)
  const [result, setResult] = useState<{ title: string; path?: string } | null>(
    null,
  )

  useEffect(() => {
    const controller = new AbortController()
    setFailed(false)
    setList(null)
    fetchTrash(controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setList(data)
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true)
      })
    return () => controller.abort()
  }, [revision])

  const search = query.trim().toLowerCase()
  const items = list?.items.filter((item) =>
    [
      item.title,
      '/' + item.path,
      item.deletedBy,
      item.deletedByName,
      item.deletedByCurrentName,
    ].some((text) => text?.toLowerCase().includes(search)),
  )

  return (
    <div className="settings" data-testid="trash-settings">
      <h1 className="settings__title">{t('title')}</h1>
      {list && (
        <p className="settings__section-description">
          {list.retentionDays > 0
            ? t('retention', { days: list.retentionDays })
            : t('manualRetention')}
        </p>
      )}
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="relative min-w-44 flex-1">
          <Search
            aria-hidden
            className="text-muted pointer-events-none absolute top-2.5 left-3 size-4"
          />
          <Input
            type="search"
            className="pl-9"
            aria-label={t('search')}
            placeholder={t('search')}
            data-testid="trash-search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
        <Button
          variant="outline"
          data-testid="trash-refresh"
          disabled={!list && !failed}
          onClick={() => refresh((n) => n + 1)}
        >
          <RefreshCw aria-hidden />
          {t('refresh')}
        </Button>
      </div>

      {result && (
        <p
          role="status"
          className="bg-surface-alt mb-4 rounded-md p-3 text-sm wrap-anywhere"
        >
          {t(result.path ? 'restored' : 'purged', { name: result.title })}{' '}
          {result.path && (
            <Link
              className="text-primary font-medium underline"
              data-testid="trash-open-restored"
              to={`/${result.path.replace(/^\/+/, '')}`}
              state={createNavigationVisitState()}
            >
              {t('open')}
            </Link>
          )}
        </p>
      )}
      {failed ? (
        <p role="alert" className="text-error text-sm">
          {t('loadFailed')}
        </p>
      ) : !items ? (
        <p role="status" className="text-muted text-sm">
          {t('loading')}
        </p>
      ) : items.length === 0 ? (
        <p
          className="border-surface-border text-muted rounded-lg border border-dashed p-10 text-center text-sm"
          data-testid="trash-empty"
        >
          {list?.items.length ? t('noResults') : t('empty')}
        </p>
      ) : (
        <ul className="divide-surface-border border-surface-border divide-y rounded-lg border">
          {items.map((item) => (
            <li
              key={item.id}
              data-testid={`trash-item-${item.id}`}
              className="flex flex-wrap items-center justify-between gap-3 p-4"
            >
              <div className="min-w-0 grow space-y-1 text-sm wrap-anywhere">
                <h2 className="font-medium">{item.title}</h2>
                <p className="text-muted font-mono text-xs">/{item.path}</p>
                <div className="text-muted flex flex-wrap gap-x-3 text-xs">
                  <time dateTime={item.deletedAt}>
                    {formatDateTime(item.deletedAt)}
                  </time>
                  <DeletingAccount item={item} />
                  <span>
                    {t('scope', { pages: item.pages, assets: item.assets })}
                  </span>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  data-testid={`trash-restore-${item.id}`}
                  onClick={() => select({ item, action: 'restore' })}
                >
                  <Undo2 aria-hidden />
                  {t('restore')}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-error hover:text-error"
                  data-testid={`trash-purge-${item.id}`}
                  onClick={() => select({ item, action: 'purge' })}
                >
                  <Trash2 aria-hidden />
                  {t('purge')}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {selection && (
        <TrashActionDialog
          {...selection}
          onCancel={() => select(null)}
          onSuccess={(path) => {
            const { id, title } = selection.item
            setList(
              (current) =>
                current && {
                  ...current,
                  items: current.items.filter((entry) => entry.id !== id),
                },
            )
            setResult({ title, path })
            select(null)
          }}
        />
      )}
    </div>
  )
}
