import type { User } from '@/lib/api/users'
import { useTranslation } from 'react-i18next'

const roleLabels = {
  admin: 'userForm.roleAdmin',
  editor: 'userForm.roleEditor',
  viewer: 'userForm.roleViewer',
} as const

export function UserRoleBadge({ role }: { role: User['role'] }) {
  const { t } = useTranslation('users')
  return (
    <span
      className={`settings__role-pill ${role === 'admin' ? 'settings__role-pill--admin' : 'settings__role-pill--default'}`}
    >
      {t(roleLabels[role])}
    </span>
  )
}
