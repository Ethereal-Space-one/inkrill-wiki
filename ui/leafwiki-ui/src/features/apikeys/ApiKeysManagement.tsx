import { Button } from '@/components/ui/button'
import { useApiKeyStore } from '@/stores/apikeys'
import { useUserStore } from '@/stores/users'
import { useDateTimeFormat } from '@/lib/useDateTimeFormat'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useKeyTime } from './useKeyTime'
import { ManagementFilter } from '../settings/ManagementFilter'
import { ManagementCell } from '../settings/ManagementCell'
import { useSetTitle } from '../viewer/setTitle'
import { CreateApiKeyButton } from './CreateApiKeyButton'
import { DeleteApiKeyButton } from './DeleteApiKeyButton'

export default function ApiKeysManagement() {
  const { t } = useTranslation('apikeys')
  const now = useKeyTime()
  const { formatDateTime } = useDateTimeFormat()
  const formatTimestamp = (value?: string) => formatDateTime(value) || '—'
  const { apiKeys, loadApiKeys, reset, listFailed } = useApiKeyStore()
  const {
    users,
    loadUsers,
    listFailed: ownersFailed,
    reset: resetUsers,
  } = useUserStore()
  const [filter, setFilter] = useState('')
  const [loading, setLoading] = useState(true)
  useSetTitle({ title: t('page.title') })

  useEffect(() => {
    let active = true
    void Promise.allSettled([loadApiKeys(), loadUsers()]).then(() => {
      if (active) setLoading(false)
    })
    return () => {
      active = false
      reset()
      resetUsers()
    }
  }, [loadApiKeys, loadUsers, reset, resetUsers])

  const retry = async () => {
    setLoading(true)
    await Promise.allSettled([loadApiKeys(), loadUsers()])
    setLoading(false)
  }

  const usernameById = useMemo(
    () => new Map(users.map((u) => [u.id, u.username])),
    [users],
  )
  const usernameFor = (userId: string) => usernameById.get(userId) ?? userId

  const query = filter.trim().toLowerCase()
  const shown = query
    ? apiKeys.filter((key) =>
        [key.name, key.prefix, usernameFor(key.userId)].some((value) =>
          value.toLowerCase().includes(query),
        ),
      )
    : apiKeys
  return (
    <div className="settings">
      <div className="settings__heading">
        <h1 className="settings__title" id="key-heading" tabIndex={-1}>
          {t('page.heading')}
        </h1>

        <div className="settings__header-actions">
          {!loading && !ownersFailed && <CreateApiKeyButton />}
        </div>
      </div>
      {(listFailed || ownersFailed) && (
        <div className="settings__notice flex-wrap" role="alert">
          <span>{t('page.loadFailed')}</span>
          <Button
            className="self-start"
            variant="outline"
            size="sm"
            disabled={loading}
            onClick={retry}
          >
            {t('page.retry')}
          </Button>
        </div>
      )}
      {apiKeys.length > 0 && (
        <ManagementFilter
          label={t('filter.keys', { ns: 'settings' })}
          value={filter}
          onChange={setFilter}
          total={apiKeys.length}
          matches={shown.length}
        />
      )}
      <div className="settings__table-card management-table">
        <div className="settings__table-scroll">
          <table className="settings__table">
            <thead className="settings__table-head">
              <tr>
                <th className="settings__table-header-cell">
                  {t('table.name')}
                </th>
                <th className="settings__table-header-cell">
                  {t('table.owner')}
                </th>
                <th className="settings__table-header-cell">
                  {t('table.role')}
                </th>
                <th className="settings__table-header-cell">
                  {t('table.expires')}
                </th>
                <th className="settings__table-header-cell">
                  {t('table.lastUsed')}
                </th>
                <th className="settings__table-header-cell">
                  {t('table.actions')}
                </th>
              </tr>
            </thead>
            <tbody>
              {loading && (
                <tr>
                  <td colSpan={6} className="settings__table-body-message">
                    {t('table.loading')}
                  </td>
                </tr>
              )}
              {!loading &&
                (!listFailed || apiKeys.length > 0) &&
                shown.length === 0 && (
                  <tr>
                    <td colSpan={6} className="settings__table-body-message">
                      {apiKeys.length
                        ? t('filter.empty', { ns: 'settings' })
                        : t('table.empty')}
                    </td>
                  </tr>
                )}
              {!loading &&
                shown.map((apiKey) => (
                  <tr key={apiKey.id} className="settings__table-row">
                    <ManagementCell label={t('table.name')}>
                      <div>
                        <strong className="text-foreground font-semibold">
                          {apiKey.name}
                        </strong>
                        <code className="text-muted block text-xs">
                          {apiKey.prefix}…
                        </code>
                      </div>
                    </ManagementCell>
                    <ManagementCell label={t('table.owner')}>
                      {usernameFor(apiKey.userId)}
                    </ManagementCell>
                    <ManagementCell label={t('table.role')}>
                      <span
                        className={`settings__role-pill ${
                          apiKey.role === 'admin'
                            ? 'settings__role-pill--admin'
                            : 'settings__role-pill--default'
                        }`}
                      >
                        {t(`role.${apiKey.role}`, {
                          defaultValue: apiKey.role,
                        })}
                      </span>
                    </ManagementCell>
                    <ManagementCell label={t('table.expires')}>
                      {apiKey.expiresAt ? (
                        <span>
                          {formatTimestamp(apiKey.expiresAt)}
                          {Date.parse(apiKey.expiresAt) <= now && (
                            <span className="text-error block text-xs">
                              {t('table.expired')}
                            </span>
                          )}
                        </span>
                      ) : (
                        t('table.unlimited')
                      )}
                    </ManagementCell>
                    <ManagementCell label={t('table.lastUsed')}>
                      {apiKey.lastUsedAt
                        ? formatTimestamp(apiKey.lastUsedAt)
                        : t('table.unused')}
                    </ManagementCell>
                    <td className="settings__actions-cell">
                      <div className="settings__actions">
                        {apiKey.revokedAt ? (
                          <span className="settings__table-body-message">
                            {t('table.revoked')}
                          </span>
                        ) : (
                          <DeleteApiKeyButton apiKey={apiKey} />
                        )}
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
