import { restoreUserActionFocus } from './restoreUserActionFocus'
import BaseDialog from '@/components/BaseDialog'
import { mapApiError } from '@/lib/api/errors'
import { DIALOG_DELETE_USER_CONFIRMATION } from '@/lib/registries'
import { useUserStore } from '@/stores/users'
import { useState } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import { toast } from 'sonner'

type DeleteUserDialogProps = {
  userId: string
  username: string
  trigger?: HTMLButtonElement
}

export function DeleteUserDialog({
  userId,
  username,
  trigger,
}: DeleteUserDialogProps) {
  const { t } = useTranslation('users')
  const { deleteUser } = useUserStore()

  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  const handleDelete = async (): Promise<boolean> => {
    setError('')
    setLoading(true)
    try {
      await deleteUser(userId)
      toast.success(t('deleteUser.successToast'))
      return true // Close the dialog
    } catch (err) {
      console.error('Error deleting user:', err)
      const mapped = mapApiError(err, t('deleteUser.errorFallback'))
      setError(mapped.message)
      return false // Keep the dialog open
    } finally {
      setLoading(false)
    }
  }

  return (
    <BaseDialog
      onCloseAutoFocus={restoreUserActionFocus(trigger)}
      dialogType={DIALOG_DELETE_USER_CONFIRMATION}
      dialogTitle={t('deleteUser.title')}
      dialogDescription={t('deleteUser.description')}
      preventDismiss={loading}
      onClose={() => true}
      onConfirm={async (): Promise<boolean> => {
        return await handleDelete()
      }}
      defaultAction="cancel"
      testidPrefix="delete-user-dialog"
      cancelButton={{
        label: t('deleteUser.cancel'),
        variant: 'outline',
        disabled: loading,
        autoFocus: true,
      }}
      buttons={[
        {
          label: loading ? t('deleteUser.deleting') : t('deleteUser.delete'),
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
          i18nKey="deleteUser.body"
          ns="users"
          values={{ username }}
          components={{ strong: <strong className="text-foreground" /> }}
        />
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
