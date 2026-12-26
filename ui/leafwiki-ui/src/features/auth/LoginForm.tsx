import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { completeTOTPLogin, login } from '@/lib/api/auth'
import { mapApiError } from '@/lib/api/errors'
import { withBasePath } from '@/lib/routePath'
import { useBrandingStore } from '@/stores/branding'
import { useConfigStore } from '@/stores/config'
import { useSessionStore } from '@/stores/session'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, Navigate, useLocation, useNavigate } from 'react-router'
import { PasswordInput } from './PasswordInput'
import { loginTarget } from './loginTarget'
import {
  readRestoreLoginNotice,
  removeRestoreLoginNotice,
} from './restoreLoginNotice'

export default function LoginForm() {
  const { t } = useTranslation('auth')
  const { t: tRestore } = useTranslation('restore')
  const [loadedLogo, setLoadedLogo] = useState('')
  const [failedLogo, setFailedLogo] = useState('')
  const [identifier, setIdentifier] = useState('')
  const [password, setPassword] = useState('')
  const [loginChallengeToken, setLoginChallengeToken] = useState<string | null>(
    null,
  )
  const [code, setCode] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [recovery, setRecovery] = useState(false)
  const pending = useRef(false)
  const passwordInput = useRef<HTMLInputElement>(null)
  const codeInput = useRef<HTMLInputElement>(null)
  const managed = useConfigStore((s) => s.httpRemoteUserEnabled)
  const [restoreNotice] = useState(readRestoreLoginNotice)

  const location = useLocation()
  const navigate = useNavigate()
  const user = useSessionStore((s) => s.user)
  const smtpEnabled = useConfigStore((s) => s.smtpEnabled)
  const { siteName, logoFile, logoVersion } = useBrandingStore()
  const redirectTo = loginTarget(location.state?.redirectTo)

  useEffect(() => {
    if (restoreNotice && user) removeRestoreLoginNotice()
  }, [restoreNotice, user])

  // If already logged in, redirect to home
  if (user) {
    return <Navigate to={redirectTo} replace />
  }

  const handleCredentialsSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (pending.current || !identifier.trim()) return
    pending.current = true
    setError('')
    setLoading(true)

    try {
      const result = await login(identifier, password)
      if ('requiresTotp' in result) {
        setLoginChallengeToken(result.loginChallengeToken)
        return
      }
      // user already set in the store by the login function
      // Restore the originally requested page after successful login.
      if (restoreNotice) removeRestoreLoginNotice()
      navigate(redirectTo, { replace: true })
    } catch (err) {
      const mapped = mapApiError(err, t('login.errorFallback'))
      setError(mapped.message)
      passwordInput.current?.focus()
    } finally {
      pending.current = false
      setLoading(false)
    }
  }

  const handleTotpSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!loginChallengeToken) return
    if (pending.current) return
    pending.current = true
    setError('')
    setLoading(true)

    try {
      // user already set in the store by completeTOTPLogin
      await completeTOTPLogin(loginChallengeToken, code.trim())
      if (restoreNotice) removeRestoreLoginNotice()
      navigate(redirectTo, { replace: true })
    } catch (err) {
      const mapped = mapApiError(err, t('login.totp.errorFallback'))
      setError(mapped.message)
      if (mapped.code === 'auth_totp_challenge_invalid') {
        setLoginChallengeToken(null)
        setRecovery(false)
      } else {
        codeInput.current?.focus()
      }
      setCode('')
    } finally {
      pending.current = false
      setLoading(false)
    }
  }

  const brand = logoFile
    ? withBasePath('/branding/' + logoFile) + '?v=' + logoVersion
    : ''
  const custom = !!brand && brand !== failedLogo
  const logoHeader = (
    <h1 className="login__title">
      <img
        key={brand}
        src={custom ? brand : withBasePath('/favicon.svg')}
        alt={custom ? siteName : ''}
        className="login__logo-image"
        onLoad={() => {
          if (custom) setLoadedLogo(brand)
        }}
        onError={() => {
          if (custom) setFailedLogo(brand)
        }}
      />
      <span aria-hidden={custom || undefined}>{siteName}</span>
    </h1>
  )
  const branded = custom && brand === loadedLogo
  const codeLabel = t(
    recovery ? 'login.totp.recoveryPlaceholder' : 'login.totp.codePlaceholder',
  )
  if (loginChallengeToken) {
    return (
      <>
        <title>{t('login.pageTitle', { siteName })}</title>
        <main className="login">
          <div className="login__panel" data-branded={branded || undefined}>
            {logoHeader}
            <form
              onSubmit={handleTotpSubmit}
              className="login__form"
              aria-busy={loading}
            >
              <h2 className="login__step">{t('login.totp.title')}</h2>
              <p className="login__totp-description">
                {t(recovery ? 'login.totp.recovery' : 'login.totp.description')}
              </p>

              <div className="login__field">
                <label htmlFor="login-code">{codeLabel}</label>
                <Input
                  className="h-11"
                  type="text"
                  ref={codeInput}
                  id="login-code"
                  inputMode={recovery ? 'text' : 'numeric'}
                  readOnly={loading}
                  aria-invalid={!!error}
                  aria-describedby={error ? 'login-error' : undefined}
                  value={code}
                  onChange={(e) => {
                    setCode(e.target.value)
                    setError('')
                  }}
                  required
                  name="code"
                  autoComplete="one-time-code"
                  autoFocus
                  data-testid="login-totp-code"
                  spellCheck={false}
                />
                {error && (
                  <p
                    className="text-error mt-1 text-sm"
                    id="login-error"
                    role="alert"
                  >
                    {error}
                  </p>
                )}
              </div>

              <Button
                type="submit"
                className="login__submit"
                disabled={loading}
                data-testid="login-totp-submit"
              >
                {loading ? t('login.totp.submitting') : t('login.totp.submit')}
              </Button>
              <Button
                type="button"
                variant="link"
                className="login__totp-back h-auto whitespace-normal"
                disabled={loading}
                onClick={() => {
                  setRecovery(!recovery)
                  setError('')
                  setCode('')
                  codeInput.current?.focus()
                }}
              >
                {t(
                  recovery
                    ? 'login.totp.useAuthenticator'
                    : 'login.totp.useRecovery',
                )}
              </Button>
              <Button
                type="button"
                variant="ghost"
                className="login__totp-back"
                disabled={loading}
                onClick={() => {
                  setLoginChallengeToken(null)
                  setError('')
                  setRecovery(false)
                  setCode('')
                }}
              >
                {t('login.totp.back')}
              </Button>
            </form>
          </div>
        </main>
      </>
    )
  }

  return (
    <>
      <title>{t('login.pageTitle', { siteName })}</title>
      <main className="login">
        <div className="login__panel" data-branded={branded || undefined}>
          {logoHeader}
          <form
            onSubmit={handleCredentialsSubmit}
            className="login__form"
            aria-busy={loading}
          >
            <h2 className="login__step login__step--credentials">
              {t('login.loginButton')}
            </h2>
            {managed && (
              <p className="login__totp-description">{t('login.managed')}</p>
            )}
            {restoreNotice && (
              <div
                role={restoreNotice.outcome === 'failed' ? 'alert' : 'status'}
                className="text-muted-foreground grid gap-1 text-sm"
              >
                <p>{tRestore(`signIn.${restoreNotice.outcome}`)}</p>
                {restoreNotice.outcome === 'completed' &&
                  restoreNotice.indexingIncomplete && (
                    <p>{tRestore('signIn.indexingIncomplete')}</p>
                  )}
                {restoreNotice.outcome === 'failed' && (
                  <p>{restoreNotice.detail}</p>
                )}
              </div>
            )}

            <div className="login__field">
              <label htmlFor="login-identifier">
                {t('login.identifierPlaceholder')}
              </label>
              <Input
                className="h-11"
                id="login-identifier"
                type="text"
                autoCapitalize="none"
                readOnly={loading}
                value={identifier}
                onChange={(e) => {
                  setIdentifier(e.target.value)
                  setError('')
                }}
                required
                name="identifier"
                autoComplete="username"
                data-testid="login-identifier"
                spellCheck={false}
              />
            </div>

            <div className="login__field">
              <PasswordInput
                label={t('login.passwordPlaceholder')}
                ref={passwordInput}
                aria-invalid={!!error}
                aria-describedby={error ? 'login-error' : undefined}
                readOnly={loading}
                name="password"
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value)
                  setError('')
                }}
                required
                data-testid="login-password"
                autoComplete="current-password"
                spellCheck={false}
              />
              {error && (
                <p
                  className="text-error mt-1 text-sm"
                  id="login-error"
                  role="alert"
                >
                  {error}
                </p>
              )}
            </div>

            {smtpEnabled && (
              <Link
                to="/forgot-password"
                aria-disabled={loading}
                onClick={(event) => {
                  if (pending.current) event.preventDefault()
                }}
                state={{ redirectTo }}
                className="login__forgot-password"
                data-testid="login-forgot-password-link"
              >
                {t('login.forgotPasswordLink')}
              </Link>
            )}

            <Button
              type="submit"
              className="login__submit"
              disabled={loading || !identifier.trim()}
              data-testid="login-submit"
            >
              {loading ? t('login.submitting') : t('login.submit')}
            </Button>
          </form>
        </div>
      </main>
    </>
  )
}
