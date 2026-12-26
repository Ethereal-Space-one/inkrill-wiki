import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { User } from '@/lib/api/users'
import {
  DIALOG_CHANGE_USER_PASSWORD,
  DIALOG_DELETE_USER_CONFIRMATION,
} from '@/lib/registries'
import { useDialogsStore } from '@/stores/dialogs'
import { useSessionStore } from '@/stores/session'
import { Ellipsis, KeyRound, Trash2 } from 'lucide-react'
import { useRef } from 'react'
import { useTranslation } from 'react-i18next'

export function UserActionsMenu({ user }: { user: User }) {
  const { t } = useTranslation('users')
  const openDialog = useDialogsStore((s) => s.openDialog)
  const currentUser = useSessionStore((s) => s.user)
  const trigger = useRef<HTMLButtonElement>(null)

  // Own passwords require the current password, via personal settings.
  if (currentUser?.role !== 'admin' || currentUser.id === user.id) return null

  const label = t('actions.more', { username: user.username })
  const showDialog = (
    type:
      | typeof DIALOG_CHANGE_USER_PASSWORD
      | typeof DIALOG_DELETE_USER_CONFIRMATION,
  ) =>
    openDialog(type, {
      userId: user.id,
      username: user.username,
      trigger: trigger.current,
    })

  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button
          ref={trigger}
          size="icon"
          variant="ghost"
          aria-label={label}
          title={label}
          data-testid="user-actions"
        >
          <Ellipsis aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        collisionPadding={8}
        onCloseAutoFocus={(e) => {
          if (useDialogsStore.getState().isAnyDialogOpen()) e.preventDefault()
        }}
      >
        <DropdownMenuLabel className="text-muted max-w-56 text-xs wrap-anywhere">
          {user.username}
        </DropdownMenuLabel>
        <DropdownMenuItem
          className="min-h-10"
          onSelect={() => showDialog(DIALOG_CHANGE_USER_PASSWORD)}
        >
          <KeyRound aria-hidden />
          {t('actions.changePassword')}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          className="text-destructive focus:bg-destructive/10 focus:text-destructive min-h-10"
          onSelect={() => showDialog(DIALOG_DELETE_USER_CONFIRMATION)}
        >
          <Trash2 aria-hidden />
          {t('actions.delete')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
