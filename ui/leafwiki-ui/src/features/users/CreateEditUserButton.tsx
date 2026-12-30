import { Button } from '@/components/ui/button'
import { User } from '@/lib/api/users'
import { DIALOG_USER_FORM } from '@/lib/registries'
import { useDialogsStore } from '@/stores/dialogs'
import { MailPlus, UserPlus } from 'lucide-react'
import { useTranslation } from 'react-i18next'
type CreateEditUserButtonProps = {
  user?: User
  invite?: boolean
  onCreated?: (id: string) => void
}

export function CreateEditUserButton({
  user,
  invite = false,
  onCreated,
}: CreateEditUserButtonProps) {
  const { t } = useTranslation('users')
  const openDialog = useDialogsStore((s) => s.openDialog)
  return user ? (
    <Button
      size="sm"
      variant="ghost"
      onClick={(e) =>
        openDialog(DIALOG_USER_FORM, { user, trigger: e.currentTarget })
      }
    >
      {t('actions.edit')}
    </Button>
  ) : (
    <Button
      variant={invite ? 'outline' : 'default'}
      data-testid={invite ? 'invite-user' : 'create-user'}
      className="h-auto min-h-9 max-w-full whitespace-normal"
      onClick={(e) =>
        openDialog(DIALOG_USER_FORM, {
          invite,
          trigger: e.currentTarget,
          onCreated,
        })
      }
    >
      {invite ? <MailPlus aria-hidden /> : <UserPlus aria-hidden />}
      {t(invite ? 'userForm.inviteAction' : 'actions.new')}
    </Button>
  )
}
