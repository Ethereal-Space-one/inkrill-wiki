import BaseDialog from '@/components/BaseDialog'
import { ListView, ListViewList, ListViewStatus } from '@/components/ListView'
import { Checkbox } from '@/components/ui/checkbox'
import { PageRefactorPreview } from '@/lib/api/pages'
import { DIALOG_PAGE_REFACTOR_CONFIRMATION } from '@/lib/registries'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

export type PageRefactorDialogProps = {
  preview: PageRefactorPreview
  onResolve: (rewriteLinks: boolean | null) => void
}

export function PageRefactorDialog({
  preview,
  onResolve,
}: PageRefactorDialogProps) {
  const { t } = useTranslation('page')
  const previewWarnings = preview.warnings ?? []
  const defaultRewriteLinks = preview.counts.matchedLinks > 0
  const [rewriteLinks, setRewriteLinks] = useState(defaultRewriteLinks)
  const resolvedRef = useRef(false)

  const resolveOnce = (value: boolean | null) => {
    if (resolvedRef.current) {
      return
    }
    resolvedRef.current = true
    onResolve(value)
  }

  return (
    <BaseDialog
      dialogType={DIALOG_PAGE_REFACTOR_CONFIRMATION}
      contentClassName="max-h-[95dvh] grid-cols-1 overflow-y-auto"
      dialogTitle={t('refactorDialog.title')}
      dialogDescription={t('refactorDialog.description')}
      onClose={() => {
        resolveOnce(null)
        return true
      }}
      onConfirm={async (type) => {
        if (type === 'confirm') {
          resolveOnce(rewriteLinks)
          return true
        }
        return false
      }}
      defaultAction="cancel"
      testidPrefix="page-refactor-dialog"
      cancelButton={{
        label: t('common.cancel'),
        variant: 'outline',
        autoFocus: false,
      }}
      buttons={[
        {
          label:
            preview.kind === 'move'
              ? t('moveDialog.move')
              : t('refactorDialog.save'),
          actionType: 'confirm',
          variant: 'default',
          autoFocus: true,
        },
      ]}
    >
      <div className="space-y-4">
        <div className="space-y-1 text-sm">
          <div>
            <span className="font-medium">{t('refactorDialog.oldPath')}</span>{' '}
            <span className="font-mono break-all">{preview.oldPath}</span>
          </div>
          <div>
            <span className="font-medium">{t('refactorDialog.newPath')}</span>{' '}
            <span className="font-mono break-all">{preview.newPath}</span>
          </div>
          <p className="text-muted">{t('moveDialog.keepAssets')}</p>
        </div>

        {defaultRewriteLinks && (
          <div className="space-y-1">
            <label className="flex items-center gap-2 text-sm">
              <Checkbox
                data-testid="page-refactor-dialog-checkbox-rewrite-links"
                checked={rewriteLinks}
                onCheckedChange={(value) => setRewriteLinks(value === true)}
                aria-describedby="refactor-link-impact"
              />
              {t('refactorDialog.updateLinksLabel')}
            </label>
            <p
              id="refactor-link-impact"
              data-testid="page-refactor-dialog-impact"
              role="status"
              className="text-muted-foreground ps-6 text-sm"
            >
              {t(
                rewriteLinks
                  ? 'refactorDialog.rewriteSummary'
                  : 'refactorDialog.keepSummary',
                {
                  pages: preview.counts.affectedPages,
                },
              )}
            </p>
          </div>
        )}

        <div className="space-y-2">
          <div
            className="text-sm font-medium"
            data-testid="page-refactor-dialog-referencing-pages-heading"
          >
            {t('refactorDialog.referencingPages', {
              count: preview.counts.affectedPages,
            })}
          </div>

          {previewWarnings.length > 0 && (
            <div
              className="rounded border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900"
              data-testid="page-refactor-dialog-warnings"
            >
              {previewWarnings.map((warning) => (
                <div key={warning}>{warning}</div>
              ))}
            </div>
          )}

          <ListView
            as="div"
            className="page-refactor-dialog__results-view"
            contentClassName="page-refactor-dialog__results-content custom-scrollbar"
            testId="page-refactor-dialog-affected-pages"
          >
            {preview.affectedPages.length === 0 ? (
              <div data-testid="page-refactor-dialog-no-references">
                <ListViewStatus className="page-refactor-dialog__result-summary">
                  {t('refactorDialog.noReferences')}
                </ListViewStatus>
              </div>
            ) : (
              <ListViewList>
                {preview.affectedPages.map((page) => {
                  const pageWarnings = page.warnings ?? []
                  const matchedPaths = page.matchedPaths ?? []

                  return (
                    <div
                      key={page.fromPageId}
                      className="list-view__item page-refactor-dialog__affected-page"
                      data-testid="page-refactor-dialog-affected-page"
                    >
                      <div className="page-refactor-dialog__affected-page-title">
                        {page.fromTitle}
                      </div>
                      <div className="page-refactor-dialog__affected-page-path">
                        {page.fromPath}
                      </div>
                      <div
                        className="page-refactor-dialog__affected-page-matches"
                        data-testid="page-refactor-dialog-affected-page-matches"
                      >
                        {matchedPaths
                          .map((p) =>
                            p.replace(/^\[\[/, '').replace(/\]\]$/, ''),
                          )
                          .join(', ')}
                      </div>
                      {pageWarnings.length > 0 && (
                        <div
                          className="page-refactor-dialog__affected-page-warnings"
                          data-testid="page-refactor-dialog-affected-page-warnings"
                        >
                          {pageWarnings.map((warning) => (
                            <div key={warning}>{warning}</div>
                          ))}
                        </div>
                      )}
                    </div>
                  )
                })}
              </ListViewList>
            )}
          </ListView>
        </div>
      </div>
    </BaseDialog>
  )
}
