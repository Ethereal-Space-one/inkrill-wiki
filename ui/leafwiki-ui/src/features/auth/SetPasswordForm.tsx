import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  acceptInvite,
  confirmPasswordReset,
  previewEmailLink,
  type EmailLinkPreview,
} from '@/lib/api/auth'
import { handleFieldErrors } from '@/lib/handleFieldErrors'
import { useBrandingStore } from '@/stores/branding'
import { asApiLocalizedError } from '@/lib/api/errors'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate, useSearchParams } from 'react-router'

type SetPasswordFormProps = {
  mode: 'reset' | 'invite'
}

// Mirrors coreauth.MinPasswordLength. The backend rejects a shorter password
// with a `validation_error` body; checking it here first spares the round
// trip and shows a localized message (the backend's field messages are not
// translated) — same reasoning as ChangeOwnPasswordPanel.
const MIN_PASSWORD_LENGTH = 8

// SetPasswordForm backs both /reset-password and /accept-invite: the two
// flows share everything except which endpoint they call and what happens on
// success — a reset does NOT log the user in (the backend just revoked every
// session for the account), while accepting an invite does (see
// acceptInvite's doc comment in lib/api/auth.ts).
export function SetPasswordForm({ mode }: SetPasswordFormProps) {
  const [searchParams] = useSearchParams()
  const token = searchParams.get('token') ?? ''
  // Visiting another link in this tab must discard the previous preview and
  // both password fields before the new identity becomes visible.
  return <PasswordEntry key={mode + token} mode={mode} token={token} />
}

const roleKeys = {
  viewer: 'userForm.roleViewer',
  editor: 'userForm.roleEditor',
  admin: 'userForm.roleAdmin',
} as const
type LinkState = 'checking' | 'invalid' | 'offline' | EmailLinkPreview

function PasswordEntry({
  mode,
  token,
}: SetPasswordFormProps & { token: string }) {
  const { t } = useTranslation('auth')
  const { t: tUsers } = useTranslation('users')
  const { siteName } = useBrandingStore()
  const navigate = useNavigate()
  const [link, setLink] = useState<LinkState>(token ? 'checking' : 'invalid')
  const pending = useRef(false)

  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [loading, setLoading] = useState(false)
  const [resetSucceeded, setResetSucceeded] = useState(false)

  const ns = mode === 'reset' ? 'resetPassword' : 'acceptInvite'

  useEffect(() => {
    if (link !== 'checking') return
    const controller = new AbortController()
    const signal = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(15000),
    ])
    previewEmailLink(token, mode, signal)
      .then((info) => {
        if (controller.signal.aborted) return
        if (
          mode === 'invite' &&
          (!info.username || !info.role || !Object.hasOwn(roleKeys, info.role))
        ) {
          setLink('offline')
          return
        }
        setLink(info)
      })
      .catch((error) => {
        if (!controller.signal.aborted)
          setLink(
            asApiLocalizedError(error)?.code === 'auth_token_invalid'
              ? 'invalid'
              : 'offline',
          )
      })
    return () => controller.abort()
  }, [link, mode, token])

  if (typeof link === 'string') {
    return (
      <div className="login">
        <title>{t(`${ns}.pageTitle`, { siteName })}</title>
        <div className="login__form">
          <h1 className="login__title">{t(`${ns}.title`)}</h1>
          {link === 'checking' && (
            <p role="status" className="login__totp-description">
              {t('emailLink.checking')}
            </p>
          )}
          {link === 'offline' && (
            <Button
              variant="outline"
              className="h-auto w-full whitespace-normal"
              onClick={() => setLink('checking')}
            >
              {t('emailLink.retry')}
            </Button>
          )}
          {link === 'invalid' && (
            <>
              <p role="alert" className="login__totp-description">
                {t(`${ns}.errorFallback`)}
              </p>
              {mode === 'reset' && (
                <Button
                  asChild
                  className="login__submit h-auto whitespace-normal"
                >
                  <Link replace to="/forgot-password">
                    {t('resetPassword.requestAgain')}
                  </Link>
                </Button>
              )}
            </>
          )}
          <Button asChild variant="ghost" className="login__totp-back">
            <Link replace to="/login">
              {t('forgotPassword.backToLogin')}
            </Link>
          </Button>
        </div>
      </div>
    )
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (pending.current) return
    setFieldErrors({})

    if (newPassword.length < MIN_PASSWORD_LENGTH) {
      setFieldErrors({ newPassword: t(`${ns}.passwordTooShort`) })
      return
    }

    // The backend only ever sees `newPassword`, so the confirm-match check has
    // no server-side counterpart and must run here.
    if (newPassword !== confirmPassword) {
      setFieldErrors({ confirmPassword: t(`${ns}.passwordsDoNotMatch`) })
      return
    }

    pending.current = true
    setLoading(true)
    try {
      if (mode === 'reset') {
        await confirmPasswordReset(token, newPassword)
        setNewPassword('')
        setConfirmPassword('')
        setResetSucceeded(true)
      } else {
        await acceptInvite(token, newPassword)
        // user already set in the store by acceptInvite
        navigate('/', { replace: true })
      }
    } catch (err) {
      // Another tab may have redeemed the link since preview.
      if (asApiLocalizedError(err)?.code === 'auth_token_invalid') {
        setNewPassword('')
        setConfirmPassword('')
        setLink('invalid')
        return
      }
      handleFieldErrors(err, setFieldErrors, t(`${ns}.errorFallback`))
    } finally {
      pending.current = false
      setLoading(false)
    }
  }

  if (resetSucceeded) {
    return (
      <>
        <title>{t('resetPassword.pageTitle', { siteName })}</title>
        <div className="login">
          <div className="login__form">
            <h1 className="login__title">{t('resetPassword.successTitle')}</h1>
            <p className="login__totp-description">
              {t('resetPassword.successDescription')}
            </p>
            <Button asChild className="login__submit">
              <Link replace to="/login">
                {t('resetPassword.goToLogin')}
              </Link>
            </Button>
          </div>
        </div>
      </>
    )
  }

  return (
    <>
      <title>{t(`${ns}.pageTitle`, { siteName })}</title>
      <div className="login">
        <form onSubmit={handleSubmit} className="login__form">
          <h1 className="login__title">{t(`${ns}.title`)}</h1>
          {mode === 'invite' && link.role && (
            <>
              <p
                className="mb-2 font-medium wrap-anywhere"
                data-testid="invite-identity"
              >
                {link.username} · {tUsers(roleKeys[link.role])}
              </p>
              <p className="login__totp-description">
                {t('acceptInvite.description')}
              </p>
            </>
          )}

          <div className="login__field">
            <Input
              type="password"
              aria-label={t(`${ns}.newPasswordPlaceholder`)}
              readOnly={loading}
              aria-invalid={!!fieldErrors.newPassword}
              aria-describedby={
                fieldErrors.newPassword ? 'error-newPassword' : undefined
              }
              placeholder={t(`${ns}.newPasswordPlaceholder`)}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              required
              name="new-password"
              autoComplete="new-password"
              autoFocus
              data-testid="set-password-new"
              spellCheck={false}
            />
            {fieldErrors.newPassword && (
              <p
                id="error-newPassword"
                role="alert"
                className="text-error mt-1 text-sm"
              >
                {fieldErrors.newPassword}
              </p>
            )}
          </div>
          <div className="login__field">
            <Input
              type="password"
              aria-label={t(`${ns}.confirmPasswordPlaceholder`)}
              readOnly={loading}
              aria-invalid={!!fieldErrors.confirmPassword}
              aria-describedby={
                fieldErrors.confirmPassword
                  ? 'error-confirmPassword'
                  : undefined
              }
              placeholder={t(`${ns}.confirmPasswordPlaceholder`)}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              required
              name="confirm-password"
              autoComplete="new-password"
              data-testid="set-password-confirm"
              spellCheck={false}
            />
            {fieldErrors.confirmPassword && (
              <p
                id="error-confirmPassword"
                role="alert"
                className="text-error mt-1 text-sm"
              >
                {fieldErrors.confirmPassword}
              </p>
            )}
          </div>

          <Button
            type="submit"
            className="login__submit h-auto whitespace-normal"
            disabled={loading}
            data-testid="set-password-submit"
          >
            {loading ? t(`${ns}.submitting`) : t(`${ns}.submit`)}
          </Button>
        </form>
      </div>
    </>
  )
}
