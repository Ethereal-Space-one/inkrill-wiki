import { restoreUserActionFocus } from './restoreUserActionFocus'
import BaseDialog from '@/components/BaseDialog'
import { FormInput } from '@/components/FormInput'
import { handleFieldErrors } from '@/lib/handleFieldErrors'
import { DIALOG_CHANGE_USER_PASSWORD } from '@/lib/registries'
import { useUserStore } from '@/stores/users'
import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

const DIALOG_INPUT_ALLOWED_HOTKEYS = 'Enter'

type ChangePasswordDialogProps = {
  userId: string
  username: string
  trigger?: HTMLButtonElement
}

export function ChangePasswordDialog({
  userId,
  username,
  trigger,
}: ChangePasswordDialogProps) {
  const { t } = useTranslation('users')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [loading, setLoading] = useState(false)

  const { users, updateUser } = useUserStore()

  const user = users.find((u) => u.id === userId)

  const resetForm = useCallback((): boolean => {
    setPassword('')
    setConfirm('')
    setFieldErrors({})
    return true
  }, [])

  if (!user) return null

  const passwordError =
    password && password.length < 8
      ? t('validation.passwordTooShort')
      : fieldErrors.password
  const confirmError =
    confirm && password !== confirm
      ? t('validation.passwordsDoNotMatch')
      : fieldErrors.confirm
  const submitDisabled =
    loading || !password || !confirm || !!passwordError || !!confirmError

  const handlePasswordChange = (val: string) => {
    setPassword(val)
    setFieldErrors((prev) => ({ ...prev, password: '', confirm: '' }))
  }

  const handleConfirmChange = (val: string) => {
    setConfirm(val)
    setFieldErrors((prev) => ({ ...prev, confirm: '' }))
  }

  const handleChange = async (): Promise<boolean> => {
    setLoading(true)
    try {
      await updateUser({
        ...user,
        password,
      })
      toast.success(t('changePasswordDialog.successToast'))
      return true // Close the dialog
    } catch (err) {
      console.warn(err)
      handleFieldErrors(
        err,
        setFieldErrors,
        t('changePasswordDialog.errorFallback'),
      )
      return false // Keep the dialog open
    } finally {
      setLoading(false)
    }
  }

  return (
    <BaseDialog
      onCloseAutoFocus={restoreUserActionFocus(trigger)}
      dialogType={DIALOG_CHANGE_USER_PASSWORD}
      dialogTitle={t('changePasswordDialog.title', { username })}
      dialogDescription={
        user.mustSetPassword
          ? t('changePasswordDialog.acceptInvite')
          : t('changePasswordDialog.description')
      }
      onClose={resetForm}
      onConfirm={async () => {
        return await handleChange()
      }}
      testidPrefix="change-user-password-dialog"
      cancelButton={{
        label: t('changePasswordDialog.cancel'),
        variant: 'outline',
        disabled: loading,
        autoFocus: true,
      }}
      buttons={[
        {
          label: loading
            ? t('changePasswordDialog.updating')
            : t('changePasswordDialog.update'),
          actionType: 'confirm',
          autoFocus: false,
          loading,
          disabled: submitDisabled,
        },
      ]}
    >
      <div className="space-y-3 pt-2">
        <input
          aria-hidden="true"
          autoComplete="username"
          className="hidden"
          name="username"
          readOnly
          tabIndex={-1}
          type="text"
          value={username}
        />
        <FormInput
          readOnly={loading}
          autoFocus={true}
          label={t('changePasswordDialog.newPasswordLabel')}
          name="new-password"
          type="password"
          value={password}
          onChange={handlePasswordChange}
          placeholder={t('changePasswordDialog.newPasswordLabel')}
          autoComplete="new-password"
          error={passwordError}
          allowedHotkeys={DIALOG_INPUT_ALLOWED_HOTKEYS}
        />
        <FormInput
          readOnly={loading}
          label={t('changePasswordDialog.confirmPasswordLabel')}
          name="confirm-new-password"
          type="password"
          value={confirm}
          onChange={handleConfirmChange}
          placeholder={t('changePasswordDialog.confirmPasswordLabel')}
          autoComplete="new-password"
          error={confirmError}
          allowedHotkeys={DIALOG_INPUT_ALLOWED_HOTKEYS}
        />
      </div>
    </BaseDialog>
  )
}
