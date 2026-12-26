import { Button } from '@/components/ui/button'
import {
  buildRevisionAssetUrl,
  type FrontmatterValue,
  type RevisionAssetChange,
  type RevisionComparison,
  type RevisionSnapshot,
} from '@/lib/api/revisions'
import { withBasePath } from '@/lib/routePath'
import {
  ArrowLeftRight,
  ChevronDown,
  ChevronUp,
  Download,
  ExternalLink,
  FileText,
  Minus,
  Plus,
} from 'lucide-react'
import { type ReactNode, useCallback, useMemo, useState, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { AssetPreviewTooltip } from '../assets/AssetPreviewTooltip'
import MarkdownPreview from '../preview/MarkdownPreview'
import { buildLineDiff, changedRanges } from './lineDiff'
import type { ComparisonMode } from './pageHistory'

// Detail panels for a selected revision: changes (summary + line diff),
// rendered preview, raw text and assets.

export function ChangeChip({
  label,
  from,
  to,
}: {
  label: string
  from: string
  to: string
}) {
  return (
    <div className="page-history__change-chip">
      <span className="page-history__change-chip-label">{label}</span>
      <span className="page-history__change-chip-value">
        <span className="page-history__change-chip-from">{from}</span>
        <span className="page-history__change-chip-arrow" aria-hidden="true">
          →
        </span>
        <span className="page-history__change-chip-to">{to}</span>
      </span>
    </div>
  )
}

// Only the server sees both original numeric tokens. The legacy snapshot
// fields can already be rounded by the time the browser parses the response.
function MetadataValue({ item }: { item: FrontmatterValue }) {
  const { t } = useTranslation('history')
  return (
    <span className="inline-flex min-w-0 flex-wrap items-baseline gap-x-2">
      <span className="text-muted-foreground text-xs">
        {t(`metadata.types.${item.type}`)}
      </span>
      {item.type !== 'missing' && (
        <code className="[overflow-wrap:anywhere] whitespace-pre-wrap">
          {item.value}
        </code>
      )}
    </span>
  )
}

function MetadataChanges({ comparison }: { comparison: RevisionComparison }) {
  const { t } = useTranslation('history')
  const diff = comparison.frontmatterDiff
  if (diff && !diff.changes.length && !diff.truncated) return null

  return (
    <section className="page-history__section">
      <div className="page-history__section-heading">
        {t('metadata.heading')}
      </div>
      {!diff && (
        <div className="page-history__empty-message">
          {comparison.base.frontmatter && comparison.target.frontmatter
            ? t('metadata.noExactDiff')
            : t('metadata.unavailable')}
        </div>
      )}
      {diff && diff.changes.length > 0 && (
        <dl className="mt-3 space-y-2 text-sm">
          {diff.changes.map(({ path, before, after }) => (
            <div className="bg-surface-alt rounded-lg px-3 py-2" key={path}>
              <dt className="mb-1 font-medium [overflow-wrap:anywhere] whitespace-pre-wrap">
                {path === '/tags' || path.startsWith('/tags/')
                  ? t('metadata.tags') + path.slice(5)
                  : path}
              </dt>
              <dd className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <span className="sr-only">{t('metadata.before')}</span>
                <MetadataValue item={before} />
                <span aria-hidden="true">→</span>
                <span className="sr-only">{t('metadata.after')}</span>
                <MetadataValue item={after} />
              </dd>
            </div>
          ))}
        </dl>
      )}
      {diff?.truncated && (
        <p className="text-muted-foreground mt-2 text-sm">
          {t('metadata.truncated')}
        </p>
      )}
    </section>
  )
}

function DiffView({
  comparison,
  diff,
  mode,
}: {
  comparison: RevisionComparison
  diff: ReturnType<typeof buildLineDiff>
  mode: ComparisonMode
}) {
  const { t } = useTranslation('history')

  const ranges = useMemo(() => changedRanges(diff.lines), [diff.lines])
  const [position, setPosition] = useState(0)
  const [full, setFull] = useState(false)
  const controls = useRef<HTMLDivElement>(null)
  function show(index: number, expand = false) {
    // Scroll only the history pane, never the document behind the drawer.
    const scroller = controls.current?.closest('.page-history__detail-content')
    if (scroller) scroller.scrollTop = 0
    setPosition(index)
    setFull(expand)
  }
  if (diff.tooLarge)
    return (
      <div className="page-history__empty-message">{t('diff.tooLarge')}</div>
    )

  if (!comparison.contentChanged) {
    return (
      <div className="page-history__empty-message">
        {t(
          mode === 'previous'
            ? 'diff.noPreviousTextDifference'
            : 'diff.noTextDifference',
        )}
      </div>
    )
  }

  // Render only the active change by default: even a huge unchanged
  // paragraph immediately above it cannot push the edit below the fold.
  const current = ranges[position]
  const lines =
    !full && current ? diff.lines.slice(current.start, current.end) : diff.lines
  return (
    <>
      <div className="page-history__diff-tools" ref={controls}>
        <div className="flex items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={t('diff.previousChange')}
            data-testid="history-previous-change"
            disabled={position === 0}
            onClick={() => show(position - 1)}
          >
            <ChevronUp aria-hidden />
          </Button>
          <span
            className="text-muted-foreground text-xs tabular-nums"
            role="status"
            data-testid="history-change-count"
          >
            {t('diff.position', {
              position: position + 1,
              total: ranges.length,
            })}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={t('diff.nextChange')}
            data-testid="history-next-change"
            disabled={position >= ranges.length - 1}
            onClick={() => show(position + 1)}
          >
            <ChevronDown aria-hidden />
          </Button>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          data-testid="history-toggle-full"
          onClick={() => show(position, !full)}
        >
          {full ? t('diff.returnToChange') : t('diff.full')}
        </Button>
      </div>
      <div className="page-history__diff">
        {lines.map((line, index) => (
          <div
            key={`${line.kind}-${line.oldLineNumber}-${line.newLineNumber}-${index}`}
            className={`page-history__diff-line page-history__diff-line--${line.kind}`}
          >
            <span className="page-history__diff-gutter">
              {line.oldLineNumber ?? ''}
            </span>
            <span className="page-history__diff-gutter">
              {line.newLineNumber ?? ''}
            </span>
            <span className="page-history__diff-marker" aria-hidden>
              {line.kind === 'added'
                ? '+'
                : line.kind === 'removed'
                  ? '-'
                  : ' '}
            </span>
            {line.kind !== 'context' && (
              <span className="sr-only select-none">
                {t(
                  line.kind === 'added'
                    ? 'assetChange.added'
                    : 'assetChange.removed',
                )}
              </span>
            )}
            <code className="page-history__diff-content">
              {line.value || ' '}
            </code>
          </div>
        ))}
      </div>
    </>
  )
}

export function ChangesPanel({
  comparison,
  children,
  mode = 'current',
}: {
  comparison: RevisionComparison
  mode?: ComparisonMode
  children?: ReactNode
}) {
  const { t } = useTranslation('history')

  const assetChangeLabel = (status: RevisionAssetChange['status']) => {
    switch (status) {
      case 'added':
        return t('assetChange.added')
      case 'removed':
        return t('assetChange.removed')
      case 'modified':
        return t('assetChange.replaced')
      default:
        return status
    }
  }

  const diff = useMemo(
    () =>
      comparison.contentChanged
        ? buildLineDiff(comparison.base.content, comparison.target.content)
        : {
            lines: [],
            summary: { addedLines: 0, removedLines: 0 },
            tooLarge: undefined,
          },
    [
      comparison.base.content,
      comparison.target.content,
      comparison.contentChanged,
    ],
  )

  const properties = comparison.frontmatterDiff
  const propertyCount =
    properties && !properties.truncated
      ? String(properties.changes.length)
      : properties?.changes.length
        ? `≥ ${properties.changes.length}`
        : '—'

  const assetSummary = useMemo(() => {
    const counts = { added: 0, modified: 0, removed: 0 }
    comparison.assetChanges.forEach((change) => {
      counts[change.status] += 1
    })
    return counts
  }, [comparison.assetChanges])

  return (
    <div className="page-history__detail-stack page-history__changes">
      <div
        className="page-history__counts"
        role="group"
        aria-label={t('changes.summaryHeading')}
      >
        {!diff.tooLarge && comparison.contentChanged && (
          <>
            <span
              className="text-success font-semibold"
              title={t('changes.linesAdded')}
            >
              <span className="page-history__line-label">
                {t('changes.linesAdded')}{' '}
              </span>
              +{diff.summary.addedLines}
            </span>
            <span
              className="text-error font-semibold"
              title={t('changes.linesRemoved')}
            >
              <span className="page-history__line-label">
                {t('changes.linesRemoved')}{' '}
              </span>
              −{diff.summary.removedLines}
            </span>
          </>
        )}
        {comparison.assetChanges.length > 0 && (
          <span>
            {t('chips.assetChangesCount', {
              count: comparison.assetChanges.length,
            })}
          </span>
        )}
        {(properties?.truncated || !!properties?.changes.length) && (
          <span>
            <span>{t('changes.propertiesChanged')}</span> {propertyCount}
          </span>
        )}
      </div>
      <DiffView comparison={comparison} diff={diff} mode={mode} />
      {children}
      <MetadataChanges comparison={comparison} />

      {comparison.assetChanges.length > 0 ? (
        <details
          className="page-history__asset-details"
          open={!comparison.contentChanged}
        >
          <summary className="page-history__asset-summary">
            <ChevronDown aria-hidden size={16} />
            {t('changes.assetsDetails', {
              count: comparison.assetChanges.length,
            })}
          </summary>
          <div className="page-history__asset-list">
            {comparison.assetChanges.map((change) => (
              <div
                key={`${change.name}-${change.status}`}
                className="page-history__asset-change"
              >
                <span className="page-history__asset-name">{change.name}</span>
                <span className="page-history__asset-meta flex shrink-0 items-center gap-1">
                  {change.status === 'added' ? (
                    <Plus aria-hidden size={14} className="text-success" />
                  ) : change.status === 'removed' ? (
                    <Minus aria-hidden size={14} className="text-error" />
                  ) : (
                    <ArrowLeftRight aria-hidden size={14} />
                  )}
                  {assetChangeLabel(change.status)}
                </span>
              </div>
            ))}
          </div>
          <div className="page-history__asset-summary-row">
            {assetSummary.added > 0 ? (
              <span>
                {t('changes.assetAdded', { count: assetSummary.added })}
              </span>
            ) : null}
            {assetSummary.modified > 0 ? (
              <span>
                {t('changes.assetReplaced', { count: assetSummary.modified })}
              </span>
            ) : null}
            {assetSummary.removed > 0 ? (
              <span>
                {t('changes.assetRemoved', { count: assetSummary.removed })}
              </span>
            ) : null}
          </div>
        </details>
      ) : null}
    </div>
  )
}

export function PreviewPanel({ snapshot }: { snapshot: RevisionSnapshot }) {
  const pageId = snapshot.revision.pageId
  const revisionId = snapshot.revision.id

  const resolveAssetUrl = useCallback(
    (src: string) => {
      const normalizedSrc = src.startsWith('assets/') ? `/${src}` : src
      const assetPrefix = `/assets/${pageId}/`

      if (!normalizedSrc.startsWith(assetPrefix)) {
        return src
      }

      return buildRevisionAssetUrl(
        pageId,
        revisionId,
        normalizedSrc.slice(assetPrefix.length),
      )
    },
    [pageId, revisionId],
  )

  return (
    <div className="page-history__preview-panel custom-scrollbar">
      <div className="page-history__preview-body">
        <MarkdownPreview
          content={snapshot.content}
          path={snapshot.revision.path}
          resolveAssetUrl={resolveAssetUrl}
          enableHeadlineLinks={false}
        />
      </div>
    </div>
  )
}

export function RawTextPanel({ snapshot }: { snapshot: RevisionSnapshot }) {
  const { t } = useTranslation('history')
  return (
    <div className="page-history__detail-stack">
      <section className="page-history__section">
        <div className="page-history__section-heading">
          {t('rawText.heading')}
        </div>
        <div className="custom-scrollbar markdown-code-block page-history__raw-text-block">
          <pre className="custom-scrollbar page-history__snapshot-content">
            <code>{snapshot.content || t('rawText.empty')}</code>
          </pre>
        </div>
      </section>
    </div>
  )
}

function HistoryAssetItem({
  asset,
  pageId,
  revisionId,
}: {
  asset: RevisionSnapshot['assets'][number]
  pageId: string
  revisionId: string
}) {
  const { t, i18n } = useTranslation('history')
  const assetUrl = withBasePath(
    buildRevisionAssetUrl(pageId, revisionId, asset.name),
  )
  const baseName = asset.name.split('/').pop() ?? asset.name

  return (
    <li className="group asset-item page-history__asset-item">
      <div className="flex min-w-0 flex-1 items-center gap-1">
        <AssetPreviewTooltip url={assetUrl} name={baseName}>
          {asset.mimeType?.startsWith('image/') ? (
            <img
              src={assetUrl}
              alt={baseName}
              className="asset-item__preview-image"
            />
          ) : (
            <div className="asset-item__preview-file">
              <FileText size={18} />
            </div>
          )}
        </AssetPreviewTooltip>

        <div className="page-history__asset-copy">
          <span className="asset-item__filename" title={asset.name}>
            {baseName}
          </span>
          <span className="page-history__asset-copy-meta">
            {asset.mimeType || t('assetsPanel.octetStream')} ·{' '}
            {new Intl.NumberFormat(i18n.language, {
              style: 'unit',
              unit: 'byte',
              unitDisplay: 'short',
            }).format(asset.sizeBytes)}
          </span>
        </div>
      </div>

      <Button
        asChild
        variant="outline"
        size="icon"
        className="asset-item__action-button"
      >
        <a
          href={assetUrl}
          target="_blank"
          rel="noreferrer"
          title={t('assetsPanel.openAsset')}
          aria-label={`${t('assetsPanel.openAsset')} ${asset.name}`}
          data-testid={`history-asset-open-${baseName}`}
        >
          <ExternalLink size={16} />
        </a>
      </Button>
      <Button
        asChild
        variant="outline"
        size="icon"
        className="asset-item__action-button"
      >
        <a
          href={assetUrl}
          download={baseName}
          title={t('assetsPanel.downloadAsset')}
          aria-label={`${t('assetsPanel.downloadAsset')} ${asset.name}`}
          data-testid={`history-asset-download-${baseName}`}
        >
          <Download size={16} />
        </a>
      </Button>
    </li>
  )
}

export function AssetsPanel({ snapshot }: { snapshot: RevisionSnapshot }) {
  const { t } = useTranslation('history')
  return (
    <div className="page-history__detail-stack">
      <section className="page-history__section">
        <div className="page-history__section-heading">
          {t('assetsPanel.heading')}
        </div>
        {snapshot.assets.length === 0 ? (
          <div className="page-history__empty-message">
            {t('assetsPanel.empty')}
          </div>
        ) : (
          <ul className="page-history__asset-list">
            {snapshot.assets.map((asset) => (
              <HistoryAssetItem
                key={`${asset.name}-${asset.sha256}`}
                asset={asset}
                pageId={snapshot.revision.pageId}
                revisionId={snapshot.revision.id}
              />
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
