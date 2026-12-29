import { Button } from '@/components/ui/button'
import { SettingsSearchInput } from './ManagementFilter'
import { fetchTrash, type TrashItem, type TrashList } from '@/lib/api/trash'
import { createNavigationVisitState } from '@/lib/navigationVisit'
import {
  CheckCircle2,
  FolderClosed,
  FileText,
  RefreshCw,
  Search,
  Trash2,
  Undo2,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { useSetTitle } from '../viewer/setTitle'
import { TrashEntryMeta } from './TrashEntryMeta'
import TrashActionDialog, { type TrashAction } from './TrashActionDialog'

export default function TrashSettings() {
  const { t } = useTranslation('trash')
  const searchInput = useRef<HTMLInputElement>(null)
  const recoveredLink = useRef<HTMLAnchorElement>(null)
  const actionButton = useRef<HTMLButtonElement | null>(null)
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

  const openAction = (
    item: TrashItem,
    action: TrashAction,
    trigger: HTMLButtonElement,
  ) => {
    actionButton.current = trigger
    select({ item, action })
  }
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
      <div className="mb-3 flex items-center gap-2">
        <SettingsSearchInput
          inputRef={searchInput}
          label={t('search')}
          testId="trash-search"
          className="[&_input]:placeholder:text-sm [&_input:placeholder-shown]:pr-3"
          clearLabel={t('clearSearch')}
          value={query}
          onChange={(value) => {
            setQuery(value)
            setResult(null)
          }}
        />
        <Button
          variant="outline"
          className="h-10 rounded-xl max-sm:size-10 max-sm:p-0"
          aria-label={t('refresh')}
          data-testid="trash-refresh"
          disabled={!list && !failed}
          onClick={() => refresh((n) => n + 1)}
        >
          <RefreshCw
            aria-hidden
            className={
              !list && !failed ? 'motion-safe:animate-spin' : undefined
            }
          />
          <span className="hidden sm:inline">{t('refresh')}</span>
        </Button>
      </div>

      {result && (
        <p
          role="status"
          className="bg-surface-alt mb-4 flex flex-wrap items-center gap-2 rounded-xl p-3 text-sm wrap-anywhere"
        >
          <CheckCircle2 aria-hidden className="text-success size-4" />
          {t(result.path ? 'restored' : 'purged', { name: result.title })}{' '}
          {result.path && (
            <Link
              ref={recoveredLink}
              className="text-primary rounded-sm font-medium underline underline-offset-4"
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
          role="status"
          className="text-muted-foreground flex flex-col items-center gap-3 px-3 py-10 text-center text-sm"
          data-testid="trash-empty"
        >
          {list?.items.length ? <Search aria-hidden /> : <Trash2 aria-hidden />}
          {list?.items.length ? t('noResults') : t('empty')}
        </p>
      ) : (
        <ul className="divide-surface-border divide-y">
          {items.map((item) => (
            <li
              key={item.id}
              data-testid={`trash-item-${item.id}`}
              className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 gap-y-2 py-4 md:grid-cols-[auto_minmax(0,1fr)_auto]"
            >
              <div className="bg-surface-alt text-muted-foreground grid size-9 place-items-center rounded-xl">
                {item.pages > 1 ? (
                  <FolderClosed aria-hidden size={18} />
                ) : (
                  <FileText aria-hidden size={18} />
                )}
              </div>
              <div className="min-w-0 space-y-1 text-sm wrap-anywhere">
                <h2 className="text-[15px] font-semibold">{item.title}</h2>
                <p className="text-muted-foreground text-[13px]">
                  /{item.path}
                </p>
                <TrashEntryMeta item={item} />
              </div>
              <div className="col-span-2 flex flex-wrap justify-end gap-2 md:col-span-1 md:self-center">
                <Button
                  className="max-md:min-h-11"
                  size="sm"
                  variant="outline"
                  data-testid={`trash-restore-${item.id}`}
                  onClick={(event) =>
                    openAction(item, 'restore', event.currentTarget)
                  }
                >
                  <Undo2 aria-hidden />
                  {t('restore')}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-error hover:text-error max-md:min-h-11"
                  data-testid={`trash-purge-${item.id}`}
                  onClick={(event) =>
                    openAction(item, 'purge', event.currentTarget)
                  }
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
          onReturnFocus={() => {
            const trigger = actionButton.current
            if (trigger?.isConnected) trigger.focus()
            else (recoveredLink.current ?? searchInput.current)?.focus()
          }}
          onSuccess={(path) => {
            const { id, title } = selection.item
            // The last match was removed by this action, not a failed search.
            // Keep the filter when there are still other matches to review.
            if (search && items?.length === 1 && items[0].id === id)
              setQuery('')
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
