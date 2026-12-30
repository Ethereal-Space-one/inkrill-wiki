import { useConfigStore } from '@/stores/config'
import { useSessionStore } from '@/stores/session'
import { ChevronDown, KeyRound, ShieldCheck } from 'lucide-react'
import { useEffect, type SyntheticEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useSetTitle } from '../../viewer/setTitle'
import { AvatarPanel } from './AvatarPanel'
import { ChangeOwnPasswordPanel } from './ChangeOwnPasswordPanel'
import { PreferencesPanel } from './PreferencesPanel'
import { TotpPanel } from './TotpPanel'

// Reveal the opened section, keeping focus on the summary. In particular,
// tapping the disclosure must not focus a password field and open the keyboard.
function revealSecuritySection({
  currentTarget,
}: SyntheticEvent<HTMLDetailsElement>) {
  if (currentTarget.open) currentTarget.scrollIntoView?.({ block: 'nearest' })
}

export default function AccountSettings() {
  const { t } = useTranslation('settings')
  const externalLogin = useConfigStore(
    (s) => !!s.loginUrl || s.httpRemoteUserEnabled,
  )
  const userID = useSessionStore((s) => s.user?.id)
  const totpAvailable = useConfigStore((s) => s.totpAvailable)
  const totpEnabled = useSessionStore((s) => s.user?.totpEnabled ?? false)

  useSetTitle({ title: t('account.pageTitle') })

  useEffect(() => {
    // When a keyboard shrinks the viewport, keep the current step in view
    // without scrolling the page again after the user leaves the field.
    const viewport = window.visualViewport
    function revealFocusedField() {
      const field = document.activeElement
      if (!(field instanceof HTMLInputElement)) return
      const section = field.closest<HTMLDetailsElement>(
        'details[name="account-security"][open]',
      )
      if (!section) return
      const available = Math.min(
        viewport?.height ?? window.innerHeight,
        document.getElementById('scroll-container')?.clientHeight ??
          window.innerHeight,
      )
      const target = section.offsetHeight <= available ? section : field
      target.scrollIntoView({ block: 'nearest' })
    }
    viewport?.addEventListener('resize', revealFocusedField)
    return () => viewport?.removeEventListener('resize', revealFocusedField)
  }, [])

  return (
    <div className="settings settings--personal" key={userID}>
      <h1 className="settings__title">{t('account.pageTitle')}</h1>
      <AvatarPanel />
      <section className="border-surface-border @container my-6 border-t pt-6 sm:my-8 sm:pt-8">
        <h2 className="settings__section-title">
          {t('account.preferences.sectionTitle')}
        </h2>
        <PreferencesPanel />
      </section>

      {externalLogin ? (
        <p role="status" className="settings__notice mb-6">
          {t('account.externalLogin')}
        </p>
      ) : (
        <div className="bg-surface divide-surface-border divide-y rounded-2xl">
          <details
            name="account-security"
            className="group scroll-my-3"
            onToggle={revealSecuritySection}
          >
            <summary
              className="hover:bg-hover flex cursor-pointer items-center gap-3 rounded-xl p-4 text-sm font-medium sm:px-5 [&::-webkit-details-marker]:hidden"
              data-testid="account-password-toggle"
            >
              <KeyRound aria-hidden className="text-muted size-4 shrink-0" />
              {t('account.passwordSectionTitle')}
              <ChevronDown
                aria-hidden
                className="text-muted ml-auto size-4 shrink-0 group-open:rotate-180 motion-safe:transition-transform"
              />
            </summary>
            <div className="max-w-xl px-4 pb-4 sm:px-5 sm:pb-5">
              <p className="settings__section-description">
                {t('account.passwordSectionDescription')}
              </p>
              <ChangeOwnPasswordPanel />
            </div>
          </details>
          {(totpAvailable || totpEnabled) && (
            <details
              name="account-security"
              className="group scroll-my-3"
              onToggle={revealSecuritySection}
            >
              <summary
                className="hover:bg-hover flex cursor-pointer items-center gap-3 rounded-xl p-4 text-sm font-medium sm:px-5 [&::-webkit-details-marker]:hidden"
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
                  className="text-muted size-4 shrink-0 group-open:rotate-180 motion-safe:transition-transform"
                />
              </summary>
              <div className="max-w-xl px-4 pb-4 sm:px-5 sm:pb-5">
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
