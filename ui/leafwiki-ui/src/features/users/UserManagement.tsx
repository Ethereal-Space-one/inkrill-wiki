import { Button } from '@/components/ui/button'
import { useInvitationsEnabled } from './useInvitationsEnabled'
import { useUserStore } from '@/stores/users'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSetTitle } from '../viewer/setTitle'
import { ManagementCell } from '../settings/ManagementCell'
import { ManagementFilter } from '../settings/ManagementFilter'
import { roleLabels } from './roleLabels'
import { UserRoleBadge } from './UserRoleBadge'
import { CreateEditUserButton } from './CreateEditUserButton'
import { UserActionsMenu } from './UserActionsMenu'
import { ResendInviteButton } from './ResendInviteButton'

export default function UserManagement() {
  const { t } = useTranslation('users')
  const [filter, setFilter] = useState('')
  const [createdId, setCreatedId] = useState<string>()
  const [showCreated, setShowCreated] = useState(false)
  const canInvite = useInvitationsEnabled()
  const { users, loading, listFailed, refreshUsers, reset } = useUserStore()
  useSetTitle({ title: t('pageTitle') })

  useEffect(() => {
    refreshUsers()
    return reset
  }, [refreshUsers, reset])

  const query = filter.trim().toLowerCase()
  const matches = query
    ? users.filter((user) =>
        [user.username, user.email, t(roleLabels[user.role])].some((value) =>
          value?.toLowerCase().includes(query),
        ),
      )
    : users

  // Keep the original search intact. Resolve the saved ID against current
  // records, including any subsequent role change, rename or deletion.
  const created = createdId && users.find((user) => user.id === createdId)
  const outside = created && !matches.includes(created) ? created : null
  const isolated = showCreated && outside
  const shown = isolated ? [isolated] : matches
  function rememberCreated(id: string) {
    setCreatedId(query ? id : undefined)
    setShowCreated(false)
  }

  return (
    <div className="settings">
      <div className="settings__heading">
        <h1 className="settings__title">{t('pageTitle')}</h1>

        <div className="settings__header-actions">
          {canInvite && (
            <CreateEditUserButton invite onCreated={rememberCreated} />
          )}
          <CreateEditUserButton onCreated={rememberCreated} />
        </div>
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
      {users.length > 0 && !isolated && (
        <ManagementFilter
          id="user-list-filter"
          label={t('filter.users', { ns: 'settings' })}
          value={filter}
          onChange={(value) => {
            setFilter(value)
            setCreatedId(undefined)
            setShowCreated(false)
          }}
          total={users.length}
          matches={shown.length}
        />
      )}
      {outside && (
        <div
          data-testid="user-created-notice"
          className="bg-surface-alt mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-2 text-sm"
        >
          <span role="status" className="min-w-0 flex-1 basis-52 wrap-anywhere">
            {t(isolated ? 'created.viewing' : 'created.outside', {
              username: outside.username,
              role: t(roleLabels[outside.role]),
              total: users.length,
            })}
          </span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            data-testid="user-created-toggle"
            onClick={() => setShowCreated(!showCreated)}
          >
            {t(isolated ? 'created.back' : 'created.show')}
          </Button>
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
              {!loading &&
                (!listFailed || users.length > 0) &&
                shown.length === 0 && (
                  <tr>
                    <td colSpan={6} className="settings__table-body-message">
                      {users.length
                        ? t('filter.empty', { ns: 'settings' })
                        : t('noUsersFound')}
                    </td>
                  </tr>
                )}
              {shown.map((user) => (
                <tr key={user.id} className="settings__table-row">
                  <ManagementCell label={t('columns.username')}>
                    <strong className="text-foreground font-semibold">
                      {user.username}
                    </strong>
                  </ManagementCell>
                  <ManagementCell label={t('columns.email')}>
                    {user.email}
                  </ManagementCell>
                  <ManagementCell label={t('columns.role')}>
                    <UserRoleBadge role={user.role} />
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
                      className={
                        user.totpEnabled
                          ? 'settings__pill settings__pill-success'
                          : 'text-muted text-[0.8125rem]'
                      }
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
                          <ResendInviteButton key={user.email} user={user} />
                        ) : (
                          <span className="text-muted text-xs">
                            {t('invite.disabled')}
                          </span>
                        ))}
                      <CreateEditUserButton user={user} />
                      <UserActionsMenu user={user} />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
