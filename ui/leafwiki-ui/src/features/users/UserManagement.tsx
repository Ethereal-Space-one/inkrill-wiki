import { Button } from '@/components/ui/button'
import { useInvitationsEnabled } from './useInvitationsEnabled'
import { useUserStore } from '@/stores/users'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { useSetTitle } from '../viewer/setTitle'
import { ManagementCell } from '../settings/ManagementCell'
import { ChangePasswordButton } from './ChangePasswordButton'
import { CreateEditUserButton } from './CreateEditUserButton'
import { DeleteUserButton } from './DeleteUserButton'
import { ResendInviteButton } from './ResendInviteButton'

export default function UserManagement() {
  const { t } = useTranslation('users')
  const canInvite = useInvitationsEnabled()
  const { users, loading, listFailed, refreshUsers, reset } = useUserStore()
  useSetTitle({ title: t('pageTitle') })

  useEffect(() => {
    refreshUsers()
    return reset
  }, [refreshUsers, reset])

  return (
    <>
      <div className="settings">
        <h1 className="settings__title">{t('pageTitle')}</h1>

        <div className="settings__header-actions flex-wrap gap-2">
          {canInvite && <CreateEditUserButton invite />}
          <CreateEditUserButton />
        </div>

        {listFailed && (
          <div
            role="alert"
            data-testid="user-list-warning"
            className="settings__preview border-warning/20 bg-warning/5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span>{t('listRefreshFailed')}</span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={loading}
                onClick={refreshUsers}
                data-testid="user-list-retry"
              >
                {t('retryList')}
              </Button>
            </div>
          </div>
        )}
        <div className="settings__table-card management-table">
          <div className="settings__table-scroll">
            <table className="settings__table">
              <thead className="settings__table-head">
                <tr>
                  <th className="settings__table-header-cell">
                    {t('columns.username')}
                  </th>
                  <th className="settings__table-header-cell">
                    {t('columns.email')}
                  </th>
                  <th className="settings__table-header-cell">
                    {t('columns.role')}
                  </th>
                  <th className="settings__table-header-cell">
                    {t('columns.status')}
                  </th>
                  <th className="settings__table-header-cell">
                    {t('totp.column')}
                  </th>
                  <th className="settings__table-header-cell">
                    {t('columns.actions')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {loading && users.length === 0 && (
                  <tr>
                    <td colSpan={6} className="settings__table-body-message">
                      {t('loading')}
                    </td>
                  </tr>
                )}
                {!loading && !listFailed && users.length === 0 && (
                  <tr>
                    <td colSpan={6} className="settings__table-body-message">
                      {t('noUsersFound')}
                    </td>
                  </tr>
                )}
                {users.map((user) => (
                  <tr key={user.id} className="settings__table-row">
                    <ManagementCell label={t('columns.username')}>
                      {user.username}
                    </ManagementCell>
                    <ManagementCell label={t('columns.email')}>
                      {user.email}
                    </ManagementCell>
                    <ManagementCell label={t('columns.role')}>
                      <span
                        className={`settings__role-pill ${
                          user.role === 'admin'
                            ? 'settings__role-pill--admin'
                            : 'settings__role-pill--default'
                        }`}
                      >
                        {
                          {
                            admin: t('userForm.roleAdmin'),
                            editor: t('userForm.roleEditor'),
                            viewer: t('userForm.roleViewer'),
                          }[user.role]
                        }
                      </span>
                    </ManagementCell>
                    <ManagementCell label={t('columns.status')}>
                      <span
                        className={
                          user.mustSetPassword
                            ? 'settings__pill settings__pill-warning'
                            : 'text-muted'
                        }
                      >
                        {user.mustSetPassword
                          ? t('invite.pendingPill')
                          : t('invite.active')}
                      </span>
                    </ManagementCell>
                    <ManagementCell label={t('totp.column')}>
                      <span
                        className={`settings__pill ${
                          user.totpEnabled
                            ? 'settings__pill-success'
                            : 'settings__pill-warning'
                        }`}
                      >
                        {user.totpEnabled
                          ? t('totp.enabled')
                          : t('totp.disabled')}
                      </span>
                    </ManagementCell>
                    <td className="settings__actions-cell">
                      <div className="settings__actions">
                        {user.mustSetPassword &&
                          (canInvite ? (
                            <ResendInviteButton user={user} />
                          ) : (
                            <span className="text-muted text-xs">
                              {t('invite.disabled')}
                            </span>
                          ))}
                        <CreateEditUserButton user={user} />
                        <ChangePasswordButton user={user} />
                        <DeleteUserButton user={user} />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </>
  )
}
