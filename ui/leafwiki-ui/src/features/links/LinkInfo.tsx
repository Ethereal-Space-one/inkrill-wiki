import { useConfigStore } from '@/stores/config'
import { createNavigationVisitState } from '@/lib/navigationVisit'
import i18next from '@/lib/i18n'
import { useIsReadOnly } from '@/lib/useIsReadOnly'
import { scrollToPageRange } from '@/lib/scrollToSearchQuery'
import { normalizeWikiRoutePath } from '@/lib/wikiPath'
import { Link2Off, Paperclip } from 'lucide-react'
import { useEffect } from 'react'
import { Link, useLocation } from 'react-router'
import { useViewerStore } from '../viewer/viewer'
import { findMissingReference, findReference } from './findReference'
import { useLinkStatusStore } from './linkStatusStore'

const t = (key: string, opts?: Record<string, unknown>) =>
  i18next.t(key, { ...opts, ns: 'viewer' })

export function BacklinkInfo({ compact = false }: { compact?: boolean } = {}) {
  const pageID = useViewerStore((s) => s.page?.id)
  const pagePath = useViewerStore((s) => s.page?.path)
  const { state, hash, search } = useLocation()
  const sourceID = state?.backlinkSourceId
  const targetID = state?.backlinkTargetId
  const missingSource = state?.missingSource
  const missingTarget = state?.missingTarget
  useEffect(() => {
    if (
      !pageID ||
      missingSource !== pageID ||
      typeof missingTarget !== 'string' ||
      hash ||
      search
    )
      return
    return scrollToPageRange((root) =>
      findMissingReference(root, missingTarget),
    )
  }, [pageID, missingSource, missingTarget, hash, search])
  useEffect(() => {
    if (
      !pageID ||
      pageID !== sourceID ||
      pagePath === undefined ||
      typeof targetID !== 'string' ||
      hash ||
      search
    )
      return
    return scrollToPageRange((root) => findReference(root, pagePath, targetID))
  }, [pageID, pagePath, sourceID, targetID, hash, search])
  const version = useViewerStore((s) => (compact ? s.page?.version : undefined))
  const hideLinkMetadataSection = useConfigStore(
    (s) => s.hideLinkMetadataSection,
  )

  const loading = useLinkStatusStore((s) => s.loading)
  const error = useLinkStatusStore((s) => s.error)
  const status = useLinkStatusStore((s) => s.status)
  const isReadOnly = useIsReadOnly()

  const fetchLinkStatusForPage = useLinkStatusStore(
    (s) => s.fetchLinkStatusForPage,
  )
  const clear = useLinkStatusStore((s) => s.clear)

  useEffect(() => {
    clear()
  }, [pageID, clear])

  useEffect(() => {
    // Clear link status when there is no page or the link metadata section is hidden,
    // and fetch link status when a page is selected and the section is visible.
    if (!pageID || hideLinkMetadataSection) {
      clear()
      return
    }
    if (!version) {
      void fetchLinkStatusForPage(pageID)
      return
    }
    const timer = window.setTimeout(
      () => void fetchLinkStatusForPage(pageID),
      500,
    )
    return () => window.clearTimeout(timer)
  }, [fetchLinkStatusForPage, pageID, clear, hideLinkMetadataSection, version])

  if (hideLinkMetadataSection) return null
  const backlinks = status?.backlinks ?? []
  const brokenIncoming = status?.broken_incoming ?? []
  const brokenOutgoings = status?.broken_outgoings ?? []
  const hasIssues =
    !isReadOnly && brokenIncoming.length + brokenOutgoings.length > 0
  if (!error && !backlinks.length && !hasIssues) return null

  return (
    <div className="backlinks__pane">
      <div className="backlinks__content">
        {error && !loading ? (
          <p className="page-viewer__error">
            {t('backlinks.errorPrefix', { error })}
          </p>
        ) : null}

        {backlinks.length > 0 && (
          <div className="backlinks__group">
            <div className="backlinks__group-title">
              {t('backlinks.referencedBy')}{' '}
              <span className="backlinks__badge">{backlinks.length}</span>
            </div>

            <ul>
              {backlinks.map((bl) => (
                <li key={bl.from_page_id} className="backlinks__item">
                  <Link
                    to={normalizeWikiRoutePath(bl.from_path)}
                    state={createNavigationVisitState({
                      backlinkSourceId: bl.from_page_id,
                      backlinkTargetId: pageID,
                    })}
                  >
                    <Paperclip size={16} className="backlinks__icon" />{' '}
                    {bl.from_title}
                    <span className="text-muted-foreground ml-2 font-mono">
                      {normalizeWikiRoutePath(bl.from_path)}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        )}

        {!error && hasIssues && (
          <div className="backlinks__group">
            <div className="backlinks__group-title">
              {t('backlinks.brokenLinks')}{' '}
              <span className="backlinks__badge">
                {brokenIncoming.length + brokenOutgoings.length}
              </span>
            </div>

            {brokenOutgoings.length > 0 && (
              <>
                <div className="backlinks__subgroup-title">
                  {t('backlinks.brokenOutgoingsTitle')}
                </div>
                <ul>
                  {brokenOutgoings.map((ol) => (
                    <li
                      key={ol.to_path}
                      className="backlinks__item backlinks__item--broken"
                    >
                      <span className="backlinks__icon-inline">
                        <Link2Off size={16} className="backlinks__icon" />
                      </span>
                      <span className="ml-1">
                        {ol.to_page_title ? `${ol.to_page_title} ` : ''}
                        <span className="text-muted font-mono text-xs">
                          {ol.to_path}
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            )}

            {brokenIncoming.length > 0 && (
              <>
                <div className="backlinks__subgroup-title">
                  {t('backlinks.brokenIncomingTitle')}
                </div>
                <ul>
                  {brokenIncoming.map((bl) => (
                    <li
                      key={bl.from_page_id}
                      className="backlinks__item backlinks__item--broken"
                    >
                      <Link
                        to={normalizeWikiRoutePath(bl.from_path)}
                        state={createNavigationVisitState()}
                      >
                        <Link2Off size={16} className="backlinks__icon" />{' '}
                        {bl.from_title}
                      </Link>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
