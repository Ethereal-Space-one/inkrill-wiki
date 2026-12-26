import {
  ArrowUpRight,
  Link2Off,
  Loader2,
  RefreshCw,
  TriangleAlert,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { fetchBrokenLinks, type BrokenLinksResult } from '@/lib/api/links'
import { createNavigationVisitState } from '@/lib/navigationVisit'
import { useDateTimeFormat } from '@/lib/useDateTimeFormat'
import { useSessionStore } from '@/stores/session'
import { useConfigStore } from '@/stores/config'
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
}

export default function BrokenLinks() {
  const { t } = useTranslation('brokenLinks')
  useSetTitle({ title: t('pageTitle') })
  const { formatDateTime } = useDateTimeFormat()
  const { busy: rebuildingIndex, rebuild } = useIndexRebuild()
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
        continue
      }

      grouped.set(link.to_path, {
        to_path: link.to_path,
        references: [reference],
      })
    }

    return [...grouped.values()].sort((a, b) =>
      a.to_path.localeCompare(b.to_path),
    )
  }, [data])

  const brokenLinks = data?.links.length ?? 0
  const missingPages = groups.length

  const affectedPages = useMemo(() => {
    if (!data) return 0

    return new Set(data.links.map((link) => link.from_page_id)).size
  }, [data])

  return (
    <div className="settings">
      <h1 className="settings__title">{t('pageTitle')}</h1>

      <div className="w-full">
        <p className="settings__section-description">{t('description')}</p>
        <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => void load()}
            disabled={loading || busy}
          >
            <RefreshCw className={loading ? 'animate-spin' : ''} />
            {loading
              ? t('button.refreshing')
              : failed
                ? t('button.retry')
                : t('button.text')}
          </Button>
          <div
            className="text-muted-foreground text-xs leading-relaxed"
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
            <div className="mb-4 flex flex-wrap gap-x-4 gap-y-1 text-sm">
              <Stat
                label={t('summaryCard.broken')}
                value={brokenLinks}
                danger={brokenLinks > 0}
              />

              <Stat label={t('summaryCard.missing')} value={missingPages} />

              <Stat label={t('summaryCard.affected')} value={affectedPages} />
            </div>

            <div className="mb-2 flex items-center justify-between">
              <h2 className="settings__section-title text-sm">
                {t('heading')}
              </h2>

              <span className="text-muted text-xs">{t('sortLabel')}</span>
            </div>

            {groups.length === 0 ? (
              <EmptyState />
            ) : (
              <div className="flex flex-col gap-2.5">
                {groups.map((group) => (
                  <BrokenLinkGroupCard key={group.to_path} group={group} />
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

function BrokenLinkGroupCard({ group }: { group: BrokenLinkGroup }) {
  const { t } = useTranslation('brokenLinks')

  return (
    <section className="border-border bg-background overflow-hidden rounded-lg border">
      <div className="border-border bg-surface flex items-center gap-2.5 border-b px-4 py-3">
        <TriangleAlert className="text-error h-4 w-4 shrink-0" />

        <span className="text-error min-w-0 font-mono text-[13px] font-semibold break-all">
          {displayMissingPage(group.to_path)}
        </span>

        <span className="bg-error/10 text-error ml-auto shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold">
          {group.references.length}{' '}
          {group.references.length === 1
            ? t('groupCard.reference')
            : t('groupCard.references')}
        </span>
      </div>

      <div className="px-4 py-1.5">
        {group.references.map((reference) => (
          <Link
            key={reference.from_page_id}
            to={reference.from_path || '/'}
            state={createNavigationVisitState({
              missingSource: reference.from_page_id,
              missingTarget: group.to_path,
            })}
            aria-label={reference.from_title || reference.from_path || '/'}
            title={t('locate')}
            className="group border-border/50 hover:bg-surface focus-visible:ring-brand flex items-center gap-2 rounded border-b px-1 py-2.5 last:border-0 focus-visible:ring-2"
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
            <span className="text-brand flex max-w-[40%] items-center gap-1 text-xs font-medium">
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
    <div className="border-border rounded-lg border border-dashed px-5 py-16 text-center">
      <div className="text-success mb-3 text-3xl">✓</div>

      <h2 className="mb-1 text-base font-semibold">{t('empty.title')}</h2>

      <p className="text-muted text-sm">{t('empty.description')}</p>
    </div>
  )
}
