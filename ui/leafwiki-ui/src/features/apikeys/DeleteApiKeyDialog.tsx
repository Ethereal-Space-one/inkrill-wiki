import { restoreKeyActionFocus } from './restoreKeyActionFocus'
import BaseDialog from '@/components/BaseDialog'
import { mapApiError } from '@/lib/api/errors'
import { DIALOG_DELETE_API_KEY_CONFIRMATION } from '@/lib/registries'
import { useApiKeyStore } from '@/stores/apikeys'
import { useState } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import { toast } from 'sonner'

type DeleteApiKeyDialogProps = {
  apiKeyId: string
  apiKeyName: string
  apiKeyPrefix?: string
}

export function DeleteApiKeyDialog({
  apiKeyId,
  apiKeyName,
  apiKeyPrefix,
}: DeleteApiKeyDialogProps) {
  const { t } = useTranslation('apikeys')
  const { deleteApiKey } = useApiKeyStore()

  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  const handleRevoke = async (): Promise<boolean> => {
    setError('')
    setLoading(true)
    try {
      await deleteApiKey(apiKeyId)
      toast.success(t('delete.successToast'))
      return true // Close the dialog
    } catch (err) {
      console.error('Error revoking API key:', err)
      const mapped = mapApiError(err, t('delete.errorFallback'))
      setError(mapped.message)
      return false // Keep the dialog open
    } finally {
      setLoading(false)
    }
  }

  return (
    <BaseDialog
      onCloseAutoFocus={restoreKeyActionFocus(apiKeyId)}
      dialogType={DIALOG_DELETE_API_KEY_CONFIRMATION}
      dialogTitle={t('delete.title')}
      dialogDescription={t('delete.description')}
      preventDismiss={loading}
      onClose={() => true}
      onConfirm={async (): Promise<boolean> => {
        return await handleRevoke()
      }}
      defaultAction="cancel"
      testidPrefix="delete-api-key-dialog"
      cancelButton={{
        label: t('delete.cancel'),
        variant: 'outline',
        disabled: loading,
        autoFocus: true,
      }}
      buttons={[
        {
          label: loading ? t('delete.confirming') : t('delete.confirm'),
          actionType: 'confirm',
          variant: 'destructive',
          autoFocus: false,
          loading,
          disabled: loading,
        },
      ]}
    >
      <p className="text-muted bg-surface rounded-xl p-3 text-sm leading-relaxed wrap-anywhere">
        <Trans
          i18nKey="delete.body"
          ns="apikeys"
          values={{ name: apiKeyName }}
          components={{ strong: <strong className="text-foreground" /> }}
        />
        {apiKeyPrefix && <code className="block text-xs">{apiKeyPrefix}…</code>}
      </p>
      {error && (
        <p
          role="alert"
          className="bg-error-bg text-error rounded-xl p-3 text-sm wrap-anywhere"
        >
          {error}
        </p>
      )}
    </BaseDialog>
  )
}
