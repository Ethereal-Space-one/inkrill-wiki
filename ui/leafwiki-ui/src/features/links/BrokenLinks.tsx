import {
  ArrowUpRight,
  Link2Off,
  Loader2,
  RefreshCw,
  CircleCheck,
  TriangleAlert,
} from 'lucide-react'
import {
  type MouseEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { Link, useLocation, useNavigationType } from 'react-router'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { fetchBrokenLinks, type BrokenLinksResult } from '@/lib/api/links'
import { sessionGuard } from '@/lib/api/browserSession'
import { createNavigationVisitState } from '@/lib/navigationVisit'
import { useDateTimeFormat } from '@/lib/useDateTimeFormat'
import { useSessionStore } from '@/stores/session'
import { useConfigStore } from '@/stores/config'
import { SettingsSearchInput } from '../settings/ManagementFilter'
import { useIndexRebuild } from '../tree/useIndexRebuild'
import { useSetTitle } from '../viewer/setTitle'

type BrokenLinkReference = {
  from_page_id: string
  from_path: string
  from_title: string
}

type BrokenLinkGroup = {
  to_path: string
  references: BrokenLinkReference[]
  total: number
}

// Keep only the navigation context, never a copy of the index. A direct visit
// or a different account must not inherit a previous administrator's filter.
type ReturnTarget = {
  filter: string
  source: string
  target: string
  scrollTop: number
  current: () => boolean
}
const visits = new Map<string, ReturnTarget>()

export default function BrokenLinks() {
  const { t } = useTranslation('brokenLinks')
  useSetTitle({ title: t('pageTitle') })
  const { formatDateTime } = useDateTimeFormat()
  const { busy: rebuildingIndex, rebuild } = useIndexRebuild()
  const { key } = useLocation()
  const action = useNavigationType()
  const [returned, setReturned] = useState(() => {
    const visit = visits.get(key)
    return action === 'POP' && visit?.current() ? visit : undefined
  })
  const [filter, setFilter] = useState(returned?.filter ?? '')
  const input = useRef<HTMLInputElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const pending = useRef(!!returned)
  const [scanning, setScanning] = useState(false)
  const busy = rebuildingIndex || scanning
  const isAdmin = useSessionStore((s) => s.user?.role === 'admin')
  const authDisabled = useConfigStore((s) => s.authDisabled)
  const [data, setData] = useState<BrokenLinksResult | null>(null)
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [readAt, setReadAt] = useState<string | null>(null)
  const [scanAt, setScanAt] = useState<string | null>(null)
  const [scanFailed, setScanFailed] = useState(false)
  const request = useRef<symbol | null>(null)

  // Reading the current link index does not scan files. Only report a time
  // after an explicit successful scan in this view, never after a GET.
  const load = useCallback(async () => {
    const id = Symbol()
    request.current = id
    setLoading(true)
    setFailed(false)
    setScanFailed(false)
    try {
      const result = await fetchBrokenLinks()
      if (request.current === id) {
        setData(result)
        setReadAt(new Date().toISOString())
      }
    } catch {
      if (request.current === id) {
        setData(null)
        setFailed(true)
      }
    } finally {
      if (request.current === id) setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
    return () => {
      request.current = null
    }
  }, [load])

  function remember(
    event: MouseEvent<HTMLAnchorElement>,
    source: string,
    target: string,
  ) {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey
    )
      return
    if (visits.size >= 32) visits.delete(visits.keys().next().value!)
    visits.set(key, {
      filter,
      source,
      target,
      scrollTop: document.getElementById('scroll-container')?.scrollTop ?? 0,
      current: sessionGuard(),
    })
  }

  useEffect(() => {
    if (!pending.current || !returned) return
    if (loading) {
      const cancel = () => {
        pending.current = false
      }
      window.addEventListener('pointerdown', cancel, true)
      window.addEventListener('keydown', cancel, true)
      return () => {
        window.removeEventListener('pointerdown', cancel, true)
        window.removeEventListener('keydown', cancel, true)
      }
    }
    if (!data || !returned.current()) return
    pending.current = false
    const selected = panel.current?.querySelector<HTMLAnchorElement>(
      'a[aria-current="true"]',
    )
    if (!selected) {
      // The source may have been repaired while this page was unmounted.
      input.current?.focus()
      return
    }
    const scroller = document.getElementById('scroll-container')
    if (scroller) scroller.scrollTop = returned.scrollTop
    selected.focus({ preventScroll: true })
    selected.scrollIntoView({ block: 'nearest' })
  }, [data, loading, returned])

  const rescan = async () => {
    const id = request.current
    setScanning(true)
    setFailed(false)
    setScanFailed(false)
    const completed = await rebuild()
    if (id !== request.current) return
    setScanning(false)
    if (!completed) {
      setData(null)
      setScanFailed(true)
      return
    }
    setScanAt(new Date().toISOString())
    await load()
  }

  const groups = useMemo<BrokenLinkGroup[]>(() => {
    if (!data) return []

    const grouped = new Map<string, BrokenLinkGroup>()

    for (const link of data.links) {
      const existing = grouped.get(link.to_path)

      const reference = {
        from_page_id: link.from_page_id,
        from_path: link.from_path,
        from_title: link.from_title,
      }

      if (existing) {
        existing.references.push(reference)
        existing.total++
        continue
      }

      grouped.set(link.to_path, {
        to_path: link.to_path,
        references: [reference],
        total: 1,
      })
    }

    return [...grouped.values()].sort((a, b) =>
      a.to_path.localeCompare(b.to_path),
    )
  }, [data])

  const query = filter.trim().toLowerCase()
  const shown = query
    ? groups.flatMap((group) => {
        if (displayMissingPage(group.to_path).toLowerCase().includes(query))
          return [group]
        const references = group.references.filter((ref) =>
          [ref.from_title, ref.from_path].some((value) =>
            value?.toLowerCase().includes(query),
          ),
        )
        return references.length ? [{ ...group, references }] : []
      })
    : groups

  const brokenLinks = data?.links.length ?? 0
  const missingPages = groups.length
  const shownReferences = shown.reduce(
    (sum, group) => sum + group.references.length,
    0,
  )

  const affectedPages = useMemo(() => {
    if (!data) return 0

    return new Set(data.links.map((link) => link.from_page_id)).size
  }, [data])

  return (
    <div className="settings">
      <div className="settings__heading mb-3">
        <h1 className="settings__title">{t('pageTitle')}</h1>
        <Button
          variant="outline"
          size="sm"
          onClick={() => void load()}
          disabled={loading || busy}
        >
          <RefreshCw aria-hidden className={loading ? 'animate-spin' : ''} />
          {loading
            ? t('button.refreshing')
            : failed
              ? t('button.retry')
              : t('button.text')}
        </Button>
      </div>

      <div className="w-full">
        <p className="settings__section-description">{t('description')}</p>

        <div
          className="text-muted mb-4 flex flex-wrap gap-x-4 text-xs leading-relaxed empty:hidden"
          role="status"
        >
          {data && readAt && (
            <time dateTime={readAt} data-testid="broken-index-read">
              {t('readAt', { time: formatDateTime(readAt) })}
            </time>
          )}
          {scanAt && (
            <div>{t('scanned', { time: formatDateTime(scanAt) })}</div>
          )}
        </div>
        {(failed || scanFailed) && (
          <p
            role="alert"
            className="border-error/20 bg-error/5 text-error mb-6 rounded-lg border px-4 py-3 text-sm"
          >
            {failed ? t('error.loadFailed') : t('error.scanFailed')}
          </p>
        )}

        {loading || busy ? (
          <div
            role="status"
            className="text-muted flex items-center gap-2 text-sm"
          >
            <Loader2 className="h-4 w-4 animate-spin" />
            {busy ? t('scanning') : t('loading')}
          </div>
        ) : data && !scanFailed ? (
          <>
            <div
              className="mb-4 flex flex-wrap gap-x-4 gap-y-1 text-sm"
              data-testid="broken-site-summary"
            >
              <span className="font-medium">{t('summaryCard.site')}</span>
              <Stat
                label={t('summaryCard.broken')}
                value={brokenLinks}
                danger={brokenLinks > 0}
              />

              <Stat label={t('summaryCard.missing')} value={missingPages} />

              <Stat label={t('summaryCard.affected')} value={affectedPages} />
            </div>

            {groups.length > 0 && (
              <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2">
                <SettingsSearchInput
                  inputRef={input}
                  label={t('filter.links', { ns: 'settings' })}
                  value={filter}
                  onChange={(next) => {
                    setFilter(next)
                    visits.delete(key)
                    setReturned(undefined)
                  }}
                  className="basis-60 sm:max-w-sm"
                />
                {query && (
                  <span
                    role="status"
                    className="text-muted-foreground text-xs tabular-nums"
                    data-testid="broken-filter-summary"
                  >
                    {t('summaryCard.matches', {
                      targets: shown.length,
                      references: shownReferences,
                    })}
                  </span>
                )}
              </div>
            )}
            <div className="mb-2 flex items-center justify-between gap-3">
              <h2 className="settings__section-title mb-0 text-sm">
                {t('heading')}
              </h2>

              <span className="text-muted text-xs">{t('sortLabel')}</span>
            </div>

            {groups.length === 0 ? (
              <EmptyState />
            ) : !shown.length ? (
              <p className="bg-surface text-muted rounded-xl p-5 text-sm">
                {t('filter.empty', { ns: 'settings' })}
              </p>
            ) : (
              <div ref={panel} className="flex flex-col gap-2.5">
                {shown.map((group) => (
                  <BrokenLinkGroupCard
                    key={group.to_path}
                    group={group}
                    remember={remember}
                    selected={
                      returned?.target === group.to_path
                        ? returned.source
                        : undefined
                    }
                  />
                ))}
              </div>
            )}
          </>
        ) : null}
        {isAdmin && !authDisabled && (
          <details
            className="mt-5 border-t pt-3 text-sm"
            data-testid="broken-maintenance"
          >
            <summary className="text-muted-foreground cursor-pointer py-1 font-medium">
              {t('maintenance')}
            </summary>
            <p className="settings__hint mb-2">{t('scanInfo')}</p>
            <Button
              variant="outline"
              size="sm"
              className="h-auto whitespace-normal"
              onClick={() => void rescan()}
              disabled={loading || busy}
            >
              {busy && <Loader2 className="animate-spin" />}
              {t('toolbar.retryIndex', { ns: 'viewer' })}
            </Button>
          </details>
        )}
      </div>
    </div>
  )
}

function Stat({
  label,
  value,
  danger = false,
}: {
  label: string
  value: number
  danger?: boolean
}) {
  return (
    <div className="text-muted-foreground flex items-center gap-1.5">
      <span>{label}</span>
      <strong className={danger ? 'text-error' : 'text-foreground'}>
        {value}
      </strong>
    </div>
  )
}

function displayMissingPage(path: string): string {
  return path.startsWith('wikilink:') ? path.slice('wikilink:'.length) : path
}

function BrokenLinkGroupCard({
  group,
  remember,
  selected,
}: {
  group: BrokenLinkGroup
  remember: (
    event: MouseEvent<HTMLAnchorElement>,
    source: string,
    target: string,
  ) => void
  selected?: string
}) {
  const { t } = useTranslation('brokenLinks')

  return (
    <section className="border-border bg-background overflow-hidden rounded-2xl border">
      <div className="border-border bg-surface flex items-center gap-2.5 border-b px-4 py-3">
        <TriangleAlert aria-hidden className="text-warning h-4 w-4 shrink-0" />

        <span className="text-foreground min-w-0 text-sm font-semibold wrap-anywhere">
          {displayMissingPage(group.to_path)}
        </span>

        <span className="text-muted ml-auto shrink-0 text-xs tabular-nums">
          {group.references.length}
          {group.references.length < group.total && ' / ' + group.total}{' '}
          {group.total === 1
            ? t('groupCard.reference')
            : t('groupCard.references')}
        </span>
      </div>

      <div className="p-1.5">
        {group.references.map((reference) => (
          <Link
            key={reference.from_page_id}
            to={reference.from_path || '/'}
            onClick={(event) =>
              remember(event, reference.from_page_id, group.to_path)
            }
            aria-current={selected === reference.from_page_id || undefined}
            state={createNavigationVisitState({
              missingSource: reference.from_page_id,
              missingTarget: group.to_path,
            })}
            aria-label={reference.from_title || reference.from_path || '/'}
            title={t('locate')}
            className="group border-border/50 hover:bg-surface aria-[current=true]:bg-selected focus-visible:ring-brand flex items-center gap-2 rounded-xl border-b px-2.5 py-2.5 transition-colors last:border-0 focus-visible:ring-2 motion-reduce:transition-none"
          >
            <Link2Off
              aria-hidden
              className="text-muted-foreground hidden h-4 w-4 sm:block"
            />
            <div className="min-w-0 flex-1">
              <div className="text-foreground text-sm font-medium break-all group-hover:underline">
                {reference.from_title || reference.from_path || '/'}
              </div>
              <div className="text-muted-foreground mt-0.5 text-xs break-all">
                {reference.from_path || '/'}
              </div>
            </div>
            <span className="text-muted group-hover:text-foreground group-focus-visible:text-foreground flex max-w-[40%] items-center gap-1 text-xs font-medium">
              {t('locate')}
              <ArrowUpRight aria-hidden className="h-4 w-4 shrink-0" />
            </span>
          </Link>
        ))}
      </div>
    </section>
  )
}

function EmptyState() {
  const { t } = useTranslation('brokenLinks')

  return (
    <div className="bg-surface rounded-2xl px-5 py-10 text-center">
      <CircleCheck aria-hidden className="text-success mx-auto mb-3 size-7" />

      <h2 className="mb-1 text-base font-semibold">{t('empty.title')}</h2>

      <p className="text-muted text-sm">{t('empty.description')}</p>
    </div>
  )
}
