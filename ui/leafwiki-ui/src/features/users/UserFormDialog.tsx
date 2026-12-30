import { restoreUserActionFocus } from './restoreUserActionFocus'
import BaseDialog from '@/components/BaseDialog'
import { FormInput } from '@/components/FormInput'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { User } from '@/lib/api/users'
import { handleFieldErrors } from '@/lib/handleFieldErrors'
import { DIALOG_USER_FORM } from '@/lib/registries'
import { useInvitationsEnabled } from './useInvitationsEnabled'
import { useDialogsStore } from '@/stores/dialogs'
import { useSessionStore } from '@/stores/session'
import { useUserStore } from '@/stores/users'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

const DIALOG_INPUT_ALLOWED_HOTKEYS = 'Enter'

type UserFormDialogProps = {
  user?: User
  invite?: boolean
  trigger?: HTMLButtonElement
  onCreated?: (id: string) => void
}

export function UserFormDialog({
  user,
  invite = false,
  trigger,
  onCreated,
}: UserFormDialogProps) {
  const { t } = useTranslation('users')
  const isEdit = !!user
  const canInvite = useInvitationsEnabled()
  // The invite/password-now toggle only makes sense on create — editing an
  // existing user's password already has its own dedicated flow (change
  // password), and an invite can't be "resent" from this dialog.
  const [mode, setMode] = useState<'password' | 'invite'>(
    !isEdit && canInvite && invite ? 'invite' : 'password',
  )
  const isInvite = !isEdit && canInvite && mode === 'invite'
  const [username, setUsername] = useState(user?.username || '')
  const [email, setEmail] = useState(user?.email || '')
  const [password, setPassword] = useState('')
  const [role, setRole] = useState<User['role']>(user?.role ?? 'viewer')
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [loading, setLoading] = useState(false)

  const { createUser, updateUser, inviteUser } = useUserStore()
  const { user: currentUser } = useSessionStore()
  const isOwnUser = user?.id === currentUser?.id
  const instanceId = useDialogsStore((s) => s.instanceId)

  // A dismissed form's request can finish while another form is open.
  const isCurrent = () => {
    const dialog = useDialogsStore.getState()
    return (
      dialog.dialogType === DIALOG_USER_FORM && dialog.instanceId === instanceId
    )
  }

  const handleSubmit = async (): Promise<boolean> => {
    if (!isCurrent()) return false
    if (
      !username.trim() ||
      !email.trim() ||
      (!isEdit && !isInvite && !password)
    ) {
      return false // Should not happen due to button disabling
    }

    const userData = {
      id: user?.id || '',
      username,
      email,
      password,
      role,
    }

    setLoading(true)
    try {
      let emailSent = false
      let createdId: string | undefined
      if (isEdit) {
        await updateUser({ ...userData, password: password || undefined })
      } else if (isInvite) {
        const invitation = await inviteUser({ username, email, role })
        emailSent = invitation.emailSent
        createdId = invitation.user.id
      } else {
        createdId = (await createUser(userData)).id
      }
      if (!isCurrent()) return false
      if (createdId) onCreated?.(createdId)
      if (!isInvite) {
        toast.success(t('userForm.successToast'))
      } else if (emailSent) {
        toast.success(t('userForm.inviteSuccessToast'))
      } else {
        toast.warning(t('invite.emailNotSentWarning'))
      }
      return true
    } catch (err) {
      if (!isCurrent()) return false
      console.warn(err)
      handleFieldErrors(err, setFieldErrors, t('userForm.errorFallback'))
      return false // Keep the dialog open
    } finally {
      setLoading(false)
    }
  }

  return (
    <BaseDialog
      onCloseAutoFocus={restoreUserActionFocus(trigger)}
      dialogType={DIALOG_USER_FORM}
      dialogTitle={
        isEdit
          ? t('userForm.editTitle')
          : t(isInvite ? 'userForm.inviteAction' : 'userForm.newTitle')
      }
      dialogDescription={
        isEdit
          ? t('userForm.editDescription')
          : t(isInvite ? 'userForm.inviteHint' : 'userForm.newDescription')
      }
      onClose={() => true}
      onConfirm={async (): Promise<boolean> => {
        return await handleSubmit()
      }}
      contentClassName="max-h-[94dvh] overflow-y-auto"
      testidPrefix="user-form-dialog"
      cancelButton={{
        label: t('userForm.cancel'),
        variant: 'outline',
        disabled: loading,
      }}
      buttons={[
        {
          label: t(isInvite ? 'userForm.send' : 'userForm.save'),
          actionType: 'confirm',
          loading,
          disabled:
            loading ||
            !username.trim() ||
            !email.trim() ||
            (!isEdit && !isInvite && !password),
        },
      ]}
    >
      <div className="space-y-4 pt-2">
        {!isEdit && canInvite && (
          <fieldset className="bg-muted-surface flex min-w-0 rounded-lg p-1">
            <legend className="sr-only">{t('userForm.newTitle')}</legend>
            {(['password', 'invite'] as const).map((option) => (
              <label
                key={option}
                className="flex min-w-0 flex-1 cursor-pointer"
              >
                <input
                  type="radio"
                  disabled={loading}
                  className="peer sr-only"
                  name="creation-mode"
                  value={option}
                  checked={mode === option}
                  onChange={() => setMode(option)}
                />
                <span className="text-muted peer-checked:bg-background peer-checked:text-foreground peer-focus-visible:ring-ring flex flex-1 items-center justify-center rounded-md px-3 py-1 text-center text-sm font-medium wrap-anywhere peer-checked:shadow-sm peer-focus-visible:ring-2">
                  {t(
                    option === 'password'
                      ? 'userForm.modeSetPassword'
                      : 'userForm.modeInvite',
                  )}
                </span>
              </label>
            ))}
          </fieldset>
        )}
        <FormInput
          readOnly={loading}
          autoFocus={true}
          label={t('userForm.usernameLabel')}
          name="username"
          value={username}
          onChange={(val) => {
            setUsername(val)
            setFieldErrors((prev) => ({ ...prev, username: '' }))
          }}
          placeholder={t('userForm.usernamePlaceholder')}
          autoComplete="username"
          error={fieldErrors.username}
          allowedHotkeys={DIALOG_INPUT_ALLOWED_HOTKEYS}
        />
        <FormInput
          readOnly={loading}
          label={t('userForm.emailLabel')}
          name="email"
          value={email}
          onChange={(val) => {
            setEmail(val)
            setFieldErrors((prev) => ({ ...prev, email: '' }))
          }}
          placeholder={t('userForm.emailPlaceholder')}
          autoComplete="email"
          error={fieldErrors.email}
          allowedHotkeys={DIALOG_INPUT_ALLOWED_HOTKEYS}
        />
        {!isEdit && !isInvite && (
          <FormInput
            readOnly={loading}
            label={t('userForm.passwordLabel')}
            name="new-password"
            value={password}
            onChange={(val) => {
              setPassword(val)
              setFieldErrors((prev) => ({ ...prev, password: '' }))
            }}
            placeholder={t('userForm.passwordPlaceholder')}
            autoComplete="new-password"
            error={fieldErrors.password}
            type="password"
            allowedHotkeys={DIALOG_INPUT_ALLOWED_HOTKEYS}
          />
        )}
        <div className="space-y-1">
          <span className="text-sm font-medium">{t('columns.role')}</span>
          <Select
            disabled={loading || isOwnUser}
            value={role}
            onValueChange={(role) => {
              setRole(role as User['role'])
              setFieldErrors((prev) => ({ ...prev, role: '' }))
            }}
          >
            <SelectTrigger
              aria-label={t('columns.role')}
              aria-describedby="user-role-description"
            >
              <SelectValue placeholder={t('userForm.rolePlaceholder')} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem key="viewer" value="viewer">
                {t('userForm.roleViewer')}
              </SelectItem>
              <SelectItem key="editor" value="editor">
                {t('userForm.roleEditor')}
              </SelectItem>
              <SelectItem key="admin" value="admin">
                {t('userForm.roleAdmin')}
              </SelectItem>
            </SelectContent>
          </Select>
          <p
            id="user-role-description"
            className="text-muted text-sm"
            role="status"
          >
            {t(`userForm.capabilities.${role}`)}
          </p>
        </div>
      </div>
    </BaseDialog>
  )
}
