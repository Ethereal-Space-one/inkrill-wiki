import BaseDialog from '@/components/BaseDialog'
import { type Revision } from '@/lib/api/revisions'
import { DIALOG_RESTORE_REVISION_CONFIRMATION } from '@/lib/registries'
import { useRevisionTime } from './useRevisionTime'
import { useRef } from 'react'
import { Trans, useTranslation } from 'react-i18next'

export type RestoreRevisionDialogProps = {
  revision: Revision
  currentSlug: string
  assetCount?: number
  returnFocus?: () => void
  onResolve: (confirmed: boolean | null) => void
}

export function RestoreRevisionDialog({
  revision,
  currentSlug,
  assetCount,
  returnFocus,
  onResolve,
}: RestoreRevisionDialogProps) {
  const { t } = useTranslation('history')
  const revisionTime = useRevisionTime()
  // The dialog remains mounted briefly for its exit animation. A new
  // confirmation in that interval has its own resolver.
  const resolved = useRef<RestoreRevisionDialogProps['onResolve'] | null>(null)

  const resolveOnce = (value: boolean | null) => {
    if (resolved.current === onResolve) return
    resolved.current = onResolve
    onResolve(value)
  }

  const showRevisionSlug = revision.slug && revision.slug !== currentSlug

  return (
    <BaseDialog
      dialogType={DIALOG_RESTORE_REVISION_CONFIRMATION}
      dialogTitle={t('restoreDialog.title')}
      dialogDescription={t('restoreDialog.description')}
      onClose={() => {
        resolveOnce(null)
        return true
      }}
      onConfirm={async (type) => {
        if (type === 'confirm') {
          resolveOnce(true)
          return true
        }
        return false
      }}
      contentClassName="max-h-[90dvh] grid-cols-[minmax(0,1fr)] overflow-y-auto wrap-anywhere"
      onCloseAutoFocus={(event) => {
        if (returnFocus) {
          event.preventDefault()
          returnFocus()
        }
      }}
      defaultAction="cancel"
      testidPrefix="restore-revision-dialog"
      cancelButton={{
        label: t('restoreDialog.cancel'),
        variant: 'outline',
        autoFocus: true,
      }}
      buttons={[
        {
          label: t('restoreDialog.confirm'),
          actionType: 'confirm',
          variant: 'default',
          autoFocus: false,
        },
      ]}
    >
      <div className="space-y-3 text-sm [overflow-wrap:anywhere]">
        <div
          data-testid="restore-revision-dialog-target"
          className="bg-surface-alt space-y-1 rounded-xl p-3"
        >
          <div className="text-muted-foreground text-[13px]">
            {t('restoreDialog.target')}
          </div>
          <div className="font-medium">
            <span className="sr-only">
              {t('restoreDialog.restoredTitleLabel')}{' '}
            </span>
            <span data-testid="restore-revision-dialog-title">
              {revision.title}
            </span>
          </div>
          <div className="text-[13px] tabular-nums">
            {t('header.revisionBy', {
              author:
                revision.author?.username ||
                revision.authorId ||
                t('common.unknown'),
              time: revisionTime(revision.createdAt, true),
            })}
          </div>
          {assetCount !== undefined && (
            <div className="font-medium">
              {t('chips.assetsCount', { count: assetCount })}
            </div>
          )}
          <div className="text-muted-foreground text-xs">
            {t('header.id')} <code className="select-all">{revision.id}</code>
          </div>
        </div>
        {showRevisionSlug ? (
          <div
            className="border-warning bg-warning-bg border-l-2 p-3"
            data-testid="restore-revision-dialog-slug-note"
          >
            <Trans
              i18nKey="restoreDialog.slugNote"
              ns="history"
              values={{ revisionSlug: revision.slug, currentSlug }}
              components={{ mono: <span className="font-mono" /> }}
            />
          </div>
        ) : null}
      </div>
    </BaseDialog>
  )
}
