import { useConfigStore } from '@/stores/config'
import { useSessionStore } from '@/stores/session'
import { ChevronDown, KeyRound, ShieldCheck } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useSetTitle } from '../../viewer/setTitle'
import { AvatarPanel } from './AvatarPanel'
import { ChangeOwnPasswordPanel } from './ChangeOwnPasswordPanel'
import { PreferencesPanel } from './PreferencesPanel'
import { TotpPanel } from './TotpPanel'

export default function AccountSettings() {
  const { t } = useTranslation('settings')
  const externalLogin = useConfigStore(
    (s) => !!s.loginUrl || s.httpRemoteUserEnabled,
  )
  const userID = useSessionStore((s) => s.user?.id)
  const totpAvailable = useConfigStore((s) => s.totpAvailable)
  const totpEnabled = useSessionStore((s) => s.user?.totpEnabled ?? false)

  useSetTitle({ title: t('account.pageTitle') })

  return (
    <div className="settings" key={userID}>
      <h1 className="settings__title">{t('account.pageTitle')}</h1>
      <div className="settings__section">
        <AvatarPanel />
      </div>
      <div className="settings__section @container">
        <h2 className="settings__section-title">
          {t('account.preferences.sectionTitle')}
        </h2>
        <PreferencesPanel />
      </div>

      {externalLogin ? (
        <p role="status" className="settings__notice mb-6">
          {t('account.externalLogin')}
        </p>
      ) : (
        <div className="border-surface-border bg-surface divide-surface-border divide-y rounded-lg border">
          <details name="account-security" className="group">
            <summary
              className="flex cursor-pointer items-center gap-3 rounded-lg p-4 font-medium sm:px-6 [&::-webkit-details-marker]:hidden"
              data-testid="account-password-toggle"
            >
              <KeyRound aria-hidden className="text-muted size-4 shrink-0" />
              {t('account.passwordSectionTitle')}
              <ChevronDown
                aria-hidden
                className="text-muted ml-auto size-4 shrink-0 group-open:rotate-180"
              />
            </summary>
            <div className="max-w-xl px-4 pb-4 sm:px-6 sm:pb-6">
              <p className="settings__section-description">
                {t('account.passwordSectionDescription')}
              </p>
              <ChangeOwnPasswordPanel />
            </div>
          </details>
          {(totpAvailable || totpEnabled) && (
            <details name="account-security" className="group">
              <summary
                className="flex cursor-pointer items-center gap-3 rounded-lg p-4 font-medium sm:px-6 [&::-webkit-details-marker]:hidden"
                data-testid="account-totp-toggle"
              >
                <ShieldCheck
                  aria-hidden
                  className="text-muted size-4 shrink-0"
                />
                {t('account.twoFactorSectionTitle')}
                <span
                  className="text-muted ml-auto text-sm font-normal"
                  data-testid="totp-status"
                >
                  {t(totpEnabled ? 'account.enabled' : 'account.disabled')}
                </span>
                <ChevronDown
                  aria-hidden
                  className="text-muted size-4 shrink-0 group-open:rotate-180"
                />
              </summary>
              <div className="max-w-xl px-4 pb-4 sm:px-6 sm:pb-6">
                <p className="settings__section-description">
                  {t('account.twoFactorSectionDescription')}
                </p>
                <TotpPanel />
              </div>
            </details>
          )}
        </div>
      )}
    </div>
  )
}
