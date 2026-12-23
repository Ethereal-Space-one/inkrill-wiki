import { useConfigStore } from '@/stores/config'
import { useTranslation } from 'react-i18next'
import { useExitModeButton } from '@/features/toolbar/useExitModeButton'
import { useLastWikiLocationStore } from '@/stores/lastWikiLocation'
import { useCallback } from 'react'
import { Outlet, useLocation, useNavigate } from 'react-router'

export default function SettingsLayout() {
  const { t } = useTranslation('settings')
  const authDisabled = useConfigStore((s) => s.authDisabled)
  const notice = useLocation().state?.settingsNotice
  const navigate = useNavigate()
  const lastWikiLocation = useLastWikiLocationStore((s) => s.location)

  const onExit = useCallback(() => {
    if (lastWikiLocation) {
      navigate(
        {
          pathname: lastWikiLocation.pathname,
          search: lastWikiLocation.search,
          hash: lastWikiLocation.hash,
        },
        { state: lastWikiLocation.state },
      )
      return
    }
    navigate('/')
  }, [navigate, lastWikiLocation])

  useExitModeButton({
    id: 'exit-settings',
    labelKey: 'exit',
    ns: 'settings',
    hotkeyId: 'settings.exit',
    onExit,
  })

  if (authDisabled)
    return (
      <div className="settings">
        <h1 className="settings__title">{t('nav.title')}</h1>
        <p role="status" className="settings__notice">
          {t('nav.noAuth')}
        </p>
      </div>
    )
  return (
    <>
      {(notice === 'denied' ||
        notice === 'disabled' ||
        notice === 'external') && (
        <div className="settings pb-0">
          <p
            role="status"
            data-testid="settings-notice"
            className="settings__notice"
          >
            {t(`nav.${notice}`)}
          </p>
        </div>
      )}
      <Outlet />
    </>
  )
}
