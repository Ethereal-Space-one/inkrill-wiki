import { Button } from '@/components/ui/button'
import {
  buildRevisionAssetUrl,
  type RevisionAssetChange,
  type RevisionComparison,
  type RevisionSnapshot,
} from '@/lib/api/revisions'
import { withBasePath } from '@/lib/routePath'
import { Download, ExternalLink, FileText } from 'lucide-react'
import { useCallback, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { AssetPreviewTooltip } from '../assets/AssetPreviewTooltip'
import MarkdownPreview from '../preview/MarkdownPreview'
import { buildLineDiff } from './lineDiff'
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

// Object property order is not a change to the saved metadata.
function formatMetadataValue(value: unknown): string | undefined {
  return JSON.stringify(value, (_key, item) => {
    if (item && typeof item === 'object' && !Array.isArray(item)) {
      const entries = Object.entries(item)
      entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      return Object.fromEntries(entries)
    }
    return item
  })
}

function MetadataChanges({ comparison }: { comparison: RevisionComparison }) {
  const { t } = useTranslation('history')
  const before = comparison.base.frontmatter
  const after = comparison.target.frontmatter
  if (!before || !after) {
    return (
      <section className="page-history__section">
        <div className="page-history__section-heading">
          {t('metadata.heading')}
        </div>
        <div className="page-history__empty-message">
          {t('metadata.unavailable')}
        </div>
      </section>
    )
  }

  const changes = Array.from(
    new Set([...Object.keys(before), ...Object.keys(after)]),
  )
    .sort()
    .flatMap((key) => {
      const oldValue = Object.hasOwn(before, key)
        ? formatMetadataValue(before[key])
        : undefined
      const newValue = Object.hasOwn(after, key)
        ? formatMetadataValue(after[key])
        : undefined
      return oldValue === newValue ? [] : [{ key, oldValue, newValue }]
    })
  if (!changes.length) return null

  return (
    <section className="page-history__section">
      <div className="page-history__section-heading">
        {t('metadata.heading')}
      </div>
      <div className="page-history__change-chips">
        {changes.map(({ key, oldValue, newValue }) => (
          <ChangeChip
            key={key}
            label={key === 'tags' ? t('metadata.tags') : key}
            from={oldValue ?? t('header.emptyValue')}
            to={newValue ?? t('header.emptyValue')}
          />
        ))}
      </div>
    </section>
  )
}

function SummaryStat({
  label,
  value,
  emphasized = false,
  tone = 'default',
}: {
  label: string
  value: string
  emphasized?: boolean
  tone?: 'default' | 'added' | 'removed'
}) {
  return (
    <div
      className={`page-history__summary-stat page-history__summary-stat--${tone} ${
        emphasized ? 'page-history__summary-stat--emphasized' : ''
      }`.trim()}
    >
      <div className="page-history__summary-stat-value">{value}</div>
      <div className="page-history__summary-stat-label">{label}</div>
    </div>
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

  return (
    <div className="page-history__diff">
      {diff.lines.map((line, index) => (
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
          <span className="page-history__diff-marker">
            {line.kind === 'added' ? '+' : line.kind === 'removed' ? '-' : ' '}
          </span>
          <code className="page-history__diff-content">
            {line.value || ' '}
          </code>
        </div>
      ))}
    </div>
  )
}

export function ChangesPanel({
  comparison,
  mode = 'current',
}: {
  comparison: RevisionComparison
  mode?: ComparisonMode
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

  const assetSummary = useMemo(() => {
    const counts = { added: 0, modified: 0, removed: 0 }
    comparison.assetChanges.forEach((change) => {
      counts[change.status] += 1
    })
    return counts
  }, [comparison.assetChanges])

  return (
    <div className="page-history__detail-stack">
      <section className="page-history__summary">
        <div className="page-history__section-heading">
          {t('changes.summaryHeading')}
        </div>
        <div className="page-history__summary-grid">
          {!diff.tooLarge && (
            <>
              <SummaryStat
                label={t('changes.linesAdded')}
                value={String(diff.summary.addedLines)}
                emphasized={diff.summary.addedLines > 0}
                tone="added"
              />
              <SummaryStat
                label={t('changes.linesRemoved')}
                value={String(diff.summary.removedLines)}
                emphasized={diff.summary.removedLines > 0}
                tone="removed"
              />
            </>
          )}
          <SummaryStat
            label={t('changes.assetsChanged')}
            value={String(comparison.assetChanges.length)}
            emphasized={comparison.assetChanges.length > 0}
          />
        </div>
      </section>

      <section className="page-history__section">
        <div className="page-history__section-heading">
          {t('changes.diffHeading')}{' '}
          <span className="page-history__section-heading-note">
            {t(
              mode === 'previous'
                ? 'changes.previousDiffNote'
                : 'changes.diffNote',
            )}
          </span>
        </div>
        <DiffView comparison={comparison} diff={diff} mode={mode} />
      </section>

      <MetadataChanges comparison={comparison} />

      {comparison.assetChanges.length > 0 ? (
        <details className="page-history__asset-details">
          <summary className="page-history__asset-summary">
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
                <span className="page-history__asset-meta">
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
          <span className="asset-item__filename">{baseName}</span>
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
