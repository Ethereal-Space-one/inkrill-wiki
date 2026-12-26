import { FormInput } from '@/components/FormInput'
import { Button } from '@/components/ui/button'
import { mapApiError } from '@/lib/api/errors'
import { confirmTOTPSetup, disableTOTP, startTOTPSetup } from '@/lib/api/totp'
import { useSessionStore } from '@/stores/session'
import copy from 'copy-to-clipboard'
import { Loader2 } from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

type SetupStep = 'password' | 'verify' | 'recovery'

// The submitting button becomes disabled and may disappear entirely. Move
// focus to the next instruction (never a secret) unless the user moved on.
// tabIndex=-1 keeps clicks inside the panel on WebKit, where a button
// click can focus the closest focusable ancestor instead of the button.
function useStepFocus(loading: boolean) {
  const panel = useRef<HTMLDivElement>(null)
  const pending = useRef(false)

  function ownsFocus() {
    return (
      document.activeElement === document.body ||
      panel.current?.contains(document.activeElement)
    )
  }

  useLayoutEffect(() => {
    const finished = pending.current && !loading
    pending.current = loading
    if (!finished || !ownsFocus()) return
    const current = panel.current
    const target =
      current?.querySelector<HTMLElement>('input[aria-invalid="true"]') ??
      current?.querySelector<HTMLElement>('h3')
    target?.focus()
  }, [loading])

  function returnToSummary() {
    if (ownsFocus())
      panel.current?.closest('details')?.querySelector('summary')?.focus()
  }

  return { panel, returnToSummary }
}

function TotpSetupFlow({ onDone }: { onDone: () => void }) {
  const { t } = useTranslation('users')
  const user = useSessionStore((s) => s.user)
  const setUser = useSessionStore((s) => s.setUser)

  const [step, setStep] = useState<SetupStep>('password')
  const [currentPassword, setCurrentPassword] = useState('')
  const [otpAuthUrl, setOtpAuthUrl] = useState('')
  const [manualKey, setManualKey] = useState('')
  const [code, setCode] = useState('')
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([])
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [loading, setLoading] = useState(false)
  const { panel, returnToSummary } = useStepFocus(loading)

  const handlePasswordStep = async () => {
    setLoading(true)
    try {
      const result = await startTOTPSetup(currentPassword)
      setOtpAuthUrl(result.otpAuthUrl)
      setManualKey(result.secret)
      setCurrentPassword('')
      setStep('verify')
    } catch (err) {
      setCurrentPassword('')
      setFieldErrors({
        currentPassword: mapApiError(err, t('totp.setup.errorFallback'))
          .message,
      })
    } finally {
      setLoading(false)
    }
  }

  const handleVerifyStep = async () => {
    if (!user) return
    setLoading(true)
    try {
      const result = await confirmTOTPSetup(code)
      const current = useSessionStore.getState().user
      if (!current || current.id !== user.id) return
      setRecoveryCodes(result.recoveryCodes)
      setManualKey('')
      setOtpAuthUrl('')
      setCode('')
      setUser({ ...current, totpEnabled: true })
      setStep('recovery')
      toast.success(t('totp.setup.successToast'))
    } catch (err) {
      setCode('')
      setFieldErrors({
        code: mapApiError(err, t('totp.setup.errorFallback')).message,
      })
    } finally {
      setLoading(false)
    }
  }

  const handleCopyRecoveryCodes = async () => {
    if (await copy(recoveryCodes.join('\n')))
      toast.success(t('totp.setup.recoveryCodesCopied'))
    else toast.error(t('account.copyFailed', { ns: 'settings' }))
  }

  if (!user) return null

  return (
    <div
      ref={panel}
      tabIndex={-1}
      className="settings__field space-y-3"
      data-testid="totp-setup-panel"
    >
      {step === 'password' && (
        <>
          <FormInput
            label={t('totp.setup.passwordPlaceholder')}
            name="current-password"
            type="password"
            value={currentPassword}
            readOnly={loading}
            onChange={(value) => {
              setCurrentPassword(value)
              setFieldErrors({})
            }}
            placeholder={t('totp.setup.passwordPlaceholder')}
            autoComplete="current-password"
            error={fieldErrors.currentPassword}
            testid="totp-setup-password"
          />
          <div className="settings__actions">
            <Button
              onClick={handlePasswordStep}
              disabled={loading || !currentPassword}
              data-testid="totp-setup-continue"
            >
              {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {loading ? t('totp.setup.continuing') : t('totp.setup.continue')}
            </Button>
          </div>
        </>
      )}

      {step === 'verify' && (
        <>
          <h3 tabIndex={-1} className="font-medium">
            {t('totp.setup.verifyStepTitle')}
          </h3>
          <p className="text-muted text-sm">
            {t('totp.setup.verifyStepDescription')}
          </p>
          <div className="totp-setup__qr" aria-hidden>
            <QRCodeSVG value={otpAuthUrl} size={200} marginSize={2} />
          </div>
          <p className="totp-setup__manual-key">
            {t('totp.setup.manualKeyLabel')}:{' '}
            <code data-testid="totp-setup-manual-key">{manualKey}</code>
          </p>
          <FormInput
            label={t('totp.setup.codePlaceholder')}
            name="totp-code"
            type="text"
            value={code}
            readOnly={loading}
            onChange={(value) => {
              setCode(value)
              setFieldErrors({})
            }}
            placeholder={t('totp.setup.codePlaceholder')}
            autoComplete="one-time-code"
            error={fieldErrors.code}
            inputMode="numeric"
            testid="totp-setup-code"
          />
          <div className="settings__actions">
            <Button
              onClick={handleVerifyStep}
              disabled={loading || code.length === 0}
              data-testid="totp-setup-enable"
            >
              {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {loading ? t('totp.setup.enabling') : t('totp.setup.enable')}
            </Button>
          </div>
        </>
      )}

      {step === 'recovery' && (
        <>
          <h3 tabIndex={-1} className="font-medium">
            {t('totp.setup.recoveryStepTitle')}
          </h3>
          <p role="status">{t('account.recoveryOnce', { ns: 'settings' })}</p>
          <pre
            className="totp-setup__recovery-codes"
            data-testid="totp-setup-recovery-codes"
          >
            {recoveryCodes.join('\n')}
          </pre>
          <Button
            type="button"
            variant="outline"
            onClick={handleCopyRecoveryCodes}
          >
            {t('totp.setup.copyRecoveryCodes')}
          </Button>
          <Button
            type="button"
            data-testid="totp-recovery-done"
            onClick={() => {
              returnToSummary()
              onDone()
            }}
          >
            {t('account.recoveryDone', { ns: 'settings' })}
          </Button>
        </>
      )}
    </div>
  )
}

function TotpDisableFlow({ onDone }: { onDone: () => void }) {
  const { t } = useTranslation('users')
  const user = useSessionStore((s) => s.user)
  const setUser = useSessionStore((s) => s.setUser)

  const [currentPassword, setCurrentPassword] = useState('')
  const [code, setCode] = useState('')
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [loading, setLoading] = useState(false)
  const { panel, returnToSummary } = useStepFocus(loading)

  const resetForm = useCallback(() => {
    setCurrentPassword('')
    setCode('')
    setFieldErrors({})
  }, [])

  const handleDisable = async () => {
    if (!user) return
    setLoading(true)
    try {
      await disableTOTP(currentPassword, code)
      const current = useSessionStore.getState().user
      if (!current || current.id !== user.id) return
      setUser({ ...current, totpEnabled: false })
      returnToSummary()
      onDone()
      toast.success(t('totp.disable.successToast'))
      resetForm()
    } catch (err) {
      setCurrentPassword('')
      setCode('')
      const message = mapApiError(err, t('totp.disable.errorFallback')).message
      setFieldErrors({ currentPassword: message, code: message })
    } finally {
      setLoading(false)
    }
  }

  if (!user) return null

  return (
    <div
      ref={panel}
      tabIndex={-1}
      className="settings__field space-y-3"
      data-testid="totp-disable-panel"
    >
      <FormInput
        label={t('totp.disable.passwordPlaceholder')}
        name="current-password"
        type="password"
        value={currentPassword}
        readOnly={loading}
        onChange={(value) => {
          setCurrentPassword(value)
          setFieldErrors({})
        }}
        placeholder={t('totp.disable.passwordPlaceholder')}
        autoComplete="current-password"
        error={fieldErrors.currentPassword}
        testid="totp-disable-password"
      />
      <FormInput
        label={t('totp.disable.codePlaceholder')}
        name="totp-code"
        type="text"
        value={code}
        readOnly={loading}
        onChange={(value) => {
          setCode(value)
          setFieldErrors({})
        }}
        placeholder={t('totp.disable.codePlaceholder')}
        autoComplete="one-time-code"
        error={fieldErrors.code}
        testid="totp-disable-code"
      />
      <div className="settings__actions">
        <Button
          variant="destructive"
          onClick={handleDisable}
          disabled={loading || !currentPassword || !code}
          data-testid="totp-disable-confirm"
        >
          {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
          {loading ? t('totp.disable.disabling') : t('totp.disable.confirm')}
        </Button>
      </div>
    </div>
  )
}

export function TotpPanel() {
  const user = useSessionStore((s) => s.user)
  // Keep the setup flow mounted until the user has saved the one-time codes.
  const [enabled, setEnabled] = useState(() => user?.totpEnabled ?? false)
  if (!user) return null
  return enabled ? (
    <TotpDisableFlow onDone={() => setEnabled(false)} />
  ) : (
    <TotpSetupFlow onDone={() => setEnabled(true)} />
  )
}
