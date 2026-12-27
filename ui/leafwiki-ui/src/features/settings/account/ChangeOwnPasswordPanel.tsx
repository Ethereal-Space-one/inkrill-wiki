import { Button } from '@/components/ui/button'
import { FormInput } from '@/components/FormInput'
import { handleFieldErrors } from '@/lib/handleFieldErrors'
import { useSessionStore } from '@/stores/session'
import { useUserStore } from '@/stores/users'
import { Loader2, SaveIcon } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

export function ChangeOwnPasswordPanel() {
  const { t } = useTranslation('users')
  const [oldPassword, setOldPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [loading, setLoading] = useState(false)

  const { user } = useSessionStore()
  const { changeOwnPassword } = useUserStore()

  if (!user) return null

  const handleOldPasswordChange = (val: string) => {
    setOldPassword(val)
    setFieldErrors((prev) => ({ ...prev, oldPassword: '' }))
  }

  const passwordError =
    newPassword && newPassword.length < 8
      ? t('validation.passwordTooShort')
      : fieldErrors.newPassword
  const confirmError =
    confirm && newPassword !== confirm
      ? t('validation.passwordsDoNotMatch')
      : fieldErrors.confirm
  const saveDisabled =
    loading ||
    !oldPassword ||
    !newPassword ||
    !confirm ||
    !!passwordError ||
    !!confirmError

  const handleNewPasswordChange = (val: string) => {
    setNewPassword(val)
    setFieldErrors((prev) => ({ ...prev, newPassword: '', confirm: '' }))
  }

  const handleConfirmChange = (val: string) => {
    setConfirm(val)
    setFieldErrors((prev) => ({ ...prev, confirm: '' }))
  }

  const handleSave = async () => {
    setLoading(true)
    try {
      const result = await changeOwnPassword(oldPassword, newPassword)
      if (result === 'signIn') toast.warning(t('changeOwnPassword.signInAgain'))
      else if (result === 'unverified')
        toast.warning(t('changeOwnPassword.sessionUnverified'))
      else if (result !== 'sessionChanged')
        toast.success(t('changeOwnPassword.successToast'))
      setOldPassword('')
      setNewPassword('')
      setConfirm('')
      setFieldErrors({})
    } catch (err) {
      console.warn(err)
      setOldPassword('')
      setNewPassword('')
      setConfirm('')
      handleFieldErrors(
        err,
        setFieldErrors,
        t('changeOwnPassword.errorFallback'),
      )
    } finally {
      setLoading(false)
    }
  }

  return (
    <div
      className="settings__field space-y-3"
      data-testid="change-own-password-panel"
    >
      <input
        aria-hidden="true"
        autoComplete="username"
        className="hidden"
        name="username"
        readOnly
        tabIndex={-1}
        type="text"
        value={user.username}
      />
      <FormInput
        readOnly={loading}
        label={t('changeOwnPassword.oldPasswordLabel')}
        name="current-password"
        type="password"
        value={oldPassword}
        onChange={handleOldPasswordChange}
        placeholder={t('changeOwnPassword.oldPasswordLabel')}
        autoComplete="current-password"
        error={fieldErrors.oldPassword}
        testid="change-own-password-old"
      />
      <FormInput
        readOnly={loading}
        label={t('changeOwnPassword.newPasswordLabel')}
        name="new-password"
        type="password"
        value={newPassword}
        onChange={handleNewPasswordChange}
        placeholder={t('changeOwnPassword.newPasswordLabel')}
        autoComplete="new-password"
        error={passwordError}
        testid="change-own-password-new"
      />
      <FormInput
        readOnly={loading}
        label={t('changeOwnPassword.confirmPasswordLabel')}
        name="confirm-new-password"
        type="password"
        value={confirm}
        onChange={handleConfirmChange}
        placeholder={t('changeOwnPassword.confirmPasswordLabel')}
        autoComplete="new-password"
        error={confirmError}
        testid="change-own-password-confirm"
      />
      <div className="settings__actions">
        <Button
          onClick={handleSave}
          disabled={saveDisabled}
          data-testid="change-own-password-save"
        >
          {loading ? (
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          ) : (
            <SaveIcon className="mr-2 h-4 w-4" />
          )}
          {loading
            ? t('changeOwnPassword.saving')
            : t('changeOwnPassword.save')}
        </Button>
      </div>
    </div>
  )
}
