import { returnToPermalink } from '@/features/toolbar/returnToPageActions'
import BaseDialog from '@/components/BaseDialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { getConfig } from '@/lib/api/config'
import type { Page } from '@/lib/api/pages'
import { DIALOG_PAGE_PERMALINK } from '@/lib/registries'
import { buildPermalinkPath, withBasePath } from '@/lib/routePath'
import { useCopyFeedback } from '@/lib/useCopyFeedback'
import { Check, Copy, ExternalLink, Info } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

type PermalinkDialogProps = {
  page: Pick<Page, 'id' | 'slug' | 'title'>
}

function AccessNote() {
  const { t } = useTranslation('page')
  const [message, setMessage] = useState('checkingAccess')

  useEffect(() => {
    // Another administrator may have changed the site since this tab loaded.
    // Check the current policy without mutating the site's settings or language.
    let active = true
    void getConfig()
      .then(({ authDisabled, publicAccess, httpRemoteUserEnabled }) => {
        if (!active) return
        if (authDisabled) setMessage('openEditing')
        else if (publicAccess) setMessage('publicReading')
        else if (httpRemoteUserEnabled) setMessage('externalAccess')
        else if (publicAccess === false) setMessage('accessNote')
        else setMessage('unknownAccess')
      })
      .catch(() => {
        if (active) setMessage('unknownAccess')
      })
    return () => {
      active = false
    }
  }, [])

  return (
    <div
      role="status"
      className="bg-muted/50 flex items-start gap-2 rounded border p-3 text-sm"
      data-testid="permalink-dialog-access-note"
    >
      <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
      <span>{t(`permalinkDialog.${message}`)}</span>
    </div>
  )
}

export function PermalinkDialog({ page }: PermalinkDialogProps) {
  const { t } = useTranslation('page')
  const permalink = useMemo(() => {
    const path = withBasePath(buildPermalinkPath(page.id, page.slug))
    if (typeof window === 'undefined') {
      return path
    }
    return new URL(path, window.location.origin).toString()
  }, [page.id, page.slug])

  const { copied, copyText } = useCopyFeedback(
    permalink,
    t('permalinkDialog.copiedToast'),
    t('permalinkDialog.copyErrorToast'),
  )

  const handleClose = () => true

  return (
    <BaseDialog
      onCloseAutoFocus={returnToPermalink}
      dialogTitle={t('permalinkDialog.title')}
      dialogDescription={t('permalinkDialog.description', {
        title: page.title,
      })}
      dialogType={DIALOG_PAGE_PERMALINK}
      onClose={handleClose}
      onConfirm={async () => false}
      testidPrefix="permalink-dialog"
      contentClassName="max-h-[90dvh] overflow-y-auto [overflow-wrap:anywhere]"
      cancelButton={{
        label: t('permalinkDialog.close'),
        variant: 'outline',
      }}
    >
      <div className="min-w-0 space-y-3">
        <AccessNote />
        <label className="form-input">
          <span className="form-input__label">
            {t('permalinkDialog.urlLabel')}
          </span>
          <Input
            value={permalink}
            readOnly
            data-testid="permalink-dialog-url-input"
            autoFocus
            onFocus={(event) => event.currentTarget.select()}
          />
        </label>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={copyText}
            data-copied={copied}
            data-testid="permalink-dialog-copy-button"
          >
            {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
            {t('permalinkDialog.copyLink')}
          </Button>
          <Button
            type="button"
            variant="outline"
            asChild
            data-testid="permalink-dialog-open-button"
          >
            <a href={permalink} target="_blank" rel="noreferrer">
              <ExternalLink />
              {t('permalinkDialog.openLink')}
            </a>
          </Button>
        </div>
        <p
          className="text-muted-foreground text-sm"
          data-testid="permalink-dialog-purpose-note"
        >
          {t('permalinkDialog.purposeNote')}
        </p>
      </div>
    </BaseDialog>
  )
}

export default PermalinkDialog
