import {
  Accordion,
  AccordionItem,
  AccordionTrigger,
  AccordionContent,
} from '@/components/ui/accordion'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import type { BackupConfigInput } from '@/lib/api/backup'
import { mapApiError } from '@/lib/api/errors'
import { DEFAULT_INTERVAL_MINUTES, useBackupStore } from '@/stores/backup'
import {
  CheckCircle2,
  KeyRound,
  Clock3,
  Loader2,
  TriangleAlert,
} from 'lucide-react'
import { useCallback, useContext, useEffect, useMemo, useState } from 'react'
import {
  BackupDraftContext,
  changedSettings,
  remoteProtocol,
  validRemote,
} from './backupDraft'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

type FormState = {
  remoteUrl: string
  path: string
  branch: string
  authorName: string
  authorEmail: string
  sshKey: string
  sshKeyPath: string
  sshKnownHostsPath: string
  httpUsername: string
  httpPassword: string
  intervalMinutes: string
}

function emptyForm(): FormState {
  return {
    remoteUrl: '',
    path: '',
    branch: 'main',
    authorName: '',
    authorEmail: '',
    sshKey: '',
    sshKeyPath: '',
    sshKnownHostsPath: '',
    httpUsername: '',
    httpPassword: '',
    intervalMinutes: String(DEFAULT_INTERVAL_MINUTES),
  }
}

// BackupConfigForm is the settings-managed git backup configuration form:
// remote URL, credentials (SSH key or HTTPS username/token, chosen by the URL
// scheme), branch, commit author and sync interval, plus Test / Save / Disable.
export default function BackupConfigForm({
  busy = false,
  onSubmitting,
}: {
  busy?: boolean
  onSubmitting?: (active: boolean) => void
}) {
  const { t } = useTranslation('backup')
  const {
    enabled,
    bootError,
    config,
    configLoading,
    configAvailable,
    loadConfig,
    configError,
    encryptionKeyAvailable,
    minIntervalMinutes,
    maxIntervalMinutes,
    testConfig,
    saveConfig,
    disable,
  } = useBackupStore()

  const [preferredProtocol, setPreferredProtocol] = useState<'HTTPS' | 'SSH'>(
    'HTTPS',
  )
  const [form, setForm] = useState<FormState>(emptyForm)
  const draftRef = useContext(BackupDraftContext)
  const hasSshKey = !!config?.hasSshKey
  const hasHttpPassword = !!config?.hasHttpPassword
  const [showUrlError, setShowUrlError] = useState(false)
  const [sshKeyRevealed, setSshKeyRevealed] = useState(false)
  const [httpPasswordRevealed, setHttpPasswordRevealed] = useState(false)
  const [httpUsernameRevealed, setHttpUsernameRevealed] = useState(false)
  const [testing, setTesting] = useState(false)
  const [saving, setSaving] = useState(false)
  const [disabling, setDisabling] = useState(false)
  const [feedback, setFeedback] = useState<
    { ok: true } | { ok: false; message: string } | null
  >(null)

  const saved = useMemo(
    () =>
      config
        ? {
            remoteUrl: config.remoteUrl || '',
            path: config.path || '',
            branch: config.branch || 'main',
            authorName: config.authorName || '',
            authorEmail: config.authorEmail || '',
            sshKey: '',
            sshKeyPath: config.sshKeyPath || '',
            sshKnownHostsPath: config.sshKnownHostsPath || '',
            httpUsername: config.httpUsername || '',
            httpPassword: '',
            intervalMinutes: String(
              config.intervalMinutes || DEFAULT_INTERVAL_MINUTES,
            ),
          }
        : emptyForm(),
    [config],
  )

  const resetForm = useCallback(() => {
    setForm({ ...saved, ...draftRef?.current })
    setShowUrlError(false)
    setFeedback(null)
    setPreferredProtocol('HTTPS')
    // Only render editable credential inputs by default when nothing is
    // stored yet. An empty username+password pair is exactly the shape
    // browsers detect as a login form and autofill into — silently
    // overwriting the stored credentials on save (see #1570).
    setSshKeyRevealed(!hasSshKey)
    setHttpPasswordRevealed(!hasHttpPassword)
    setHttpUsernameRevealed(!saved.httpUsername.trim())
  }, [saved, draftRef, hasHttpPassword, hasSshKey])

  useEffect(resetForm, [resetForm])

  const discard = () => {
    if (draftRef) draftRef.current = null
    resetForm()
  }
  const dirty = (Object.keys(saved) as (keyof FormState)[]).some(
    (k) => saved[k] !== form[k],
  )

  const intervalError = useMemo(() => {
    const n = Number(form.intervalMinutes)
    if (!Number.isFinite(n) || !Number.isInteger(n)) {
      return t('config.intervalInvalid')
    }
    if (n < minIntervalMinutes || n > maxIntervalMinutes) {
      return t('config.intervalOutOfRange', {
        min: minIntervalMinutes,
        max: maxIntervalMinutes,
      })
    }
    return ''
  }, [form.intervalMinutes, minIntervalMinutes, maxIntervalMinutes, t])

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    const next = { ...form, [key]: value }
    if (draftRef) draftRef.current = changedSettings(next, saved)
    setForm(next)
    setFeedback(null)
  }

  const remote = form.remoteUrl.trim()
  const detected = remoteProtocol(remote)
  const protocol = detected ?? preferredProtocol
  const valid = validRemote(remote)
  const invalid = showUrlError && !!remote && !valid
  const showSsh = protocol === 'SSH'
  const reusesCredential = showSsh
    ? (!form.sshKey && hasSshKey) ||
      (!!form.sshKeyPath && form.sshKeyPath === config?.sshKeyPath)
    : !form.httpPassword && hasHttpPassword

  const buildInput = (): BackupConfigInput => ({
    remoteUrl: remote,
    path: form.path.trim(),
    branch: form.branch.trim(),
    authorName: form.authorName.trim(),
    authorEmail: form.authorEmail.trim(),
    sshKey: showSsh ? form.sshKey : '',
    sshKeyPath: showSsh ? form.sshKeyPath.trim() : '',
    sshKnownHostsPath: showSsh ? form.sshKnownHostsPath.trim() : '',
    httpUsername: showSsh ? '' : form.httpUsername.trim(),
    httpPassword: showSsh ? '' : form.httpPassword,
    intervalMinutes: Number(form.intervalMinutes),
  })

  const canSubmit = valid && intervalError === ''

  const handleTest = async () => {
    onSubmitting?.(true)
    setTesting(true)
    setFeedback(null)
    try {
      await testConfig(buildInput())
      setFeedback({ ok: true })
    } catch (err) {
      setFeedback({
        ok: false,
        message: mapApiError(err, t('config.testFailed')).message,
      })
    } finally {
      onSubmitting?.(false)
      setTesting(false)
    }
  }

  const handleSave = async () => {
    const submitted = draftRef?.current
    onSubmitting?.(true)
    setSaving(true)
    setFeedback(null)
    try {
      await saveConfig(buildInput())
      // A later visit may already have started a different edit.
      if (draftRef && draftRef.current === submitted) draftRef.current = null
      toast.success(t('config.saveSuccess'))
      setForm((f) => ({ ...f, sshKey: '', httpPassword: '' }))
      setFeedback(null)
    } catch (err) {
      setFeedback({
        ok: false,
        message: mapApiError(err, t('config.saveFailed')).message,
      })
    } finally {
      onSubmitting?.(false)
      setSaving(false)
    }
  }

  const handleDisable = async () => {
    const submitted = draftRef?.current
    onSubmitting?.(true)
    setDisabling(true)
    setFeedback(null)
    try {
      await disable()
      if (!draftRef || draftRef.current === submitted) discard()
      toast.success(t('config.disableSuccess'))
    } catch (err) {
      setFeedback({
        ok: false,
        message: mapApiError(err, t('config.disableFailed')).message,
      })
    } finally {
      onSubmitting?.(false)
      setDisabling(false)
    }
  }

  return (
    <div className="settings__section">
      <h2 className="settings__section-title">{t('config.sectionTitle')}</h2>

      {configLoading && (
        <div className="text-muted flex items-center gap-2 text-sm">
          <Loader2 className="h-4 w-4 animate-spin" />
          {t('loading')}
        </div>
      )}

      {configError && (
        <>
          <p className="text-error text-sm" role="alert">
            {configError}
          </p>
          <Button
            variant="outline"
            onClick={() => void loadConfig()}
            disabled={configLoading}
          >
            {t('config.retry')}
          </Button>
        </>
      )}
      {!configLoading && !configError && configAvailable === false && (
        <p className="settings__hint">{t('config.unavailable')}</p>
      )}

      {!encryptionKeyAvailable && (
        <p className="text-warning mb-3 flex items-start gap-2 text-[13px] leading-5">
          <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
          {t('config.credentialsUnencryptedHint')}
        </p>
      )}

      {!configLoading && !configError && configAvailable !== false && (
        <fieldset
          className="flex min-w-0 flex-col gap-4"
          disabled={busy || testing || saving || disabling}
        >
          <div className="text-muted text-sm">
            {!enabled && !bootError && !config?.remoteUrl && !remote && (
              <p className="text-interface-text mb-1 font-medium">
                {t('config.noRemote')}
              </p>
            )}
            {!enabled && !bootError && config?.remoteUrl && (
              <p className="text-interface-text mb-1 font-medium">
                {t('config.paused')}
              </p>
            )}
            <p id="backup-save-scope">{t('config.sectionDescription')}</p>
          </div>
          {dirty && (
            <div
              data-testid="backup-draft"
              className="bg-surface-alt flex flex-wrap items-center gap-2 rounded-xl px-3 py-2 text-sm"
            >
              <span className="min-w-36 flex-1">{t('config.draft')}</span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                data-testid="backup-discard"
                onClick={discard}
              >
                {t('config.discard')}
              </Button>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <span id="backup-transport">{t('config.transport')}</span>
            {detected ? (
              <span className="text-muted flex min-h-8 items-center">
                {protocol} · {t('config.detected')}
              </span>
            ) : (
              <div
                role="group"
                aria-labelledby="backup-transport"
                className="bg-surface-alt flex gap-1 rounded-xl p-1"
              >
                {(['HTTPS', 'SSH'] as const).map((method) => (
                  <Button
                    key={method}
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="text-muted aria-pressed:bg-surface aria-pressed:text-interface-text min-h-9 min-w-16 rounded-lg text-sm aria-pressed:shadow-xs"
                    aria-pressed={method === preferredProtocol}
                    onClick={() => setPreferredProtocol(method)}
                  >
                    {method}
                  </Button>
                ))}
              </div>
            )}
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="backup-remote">{t('config.remoteUrl')}</Label>
            <Input
              id="backup-remote"
              aria-invalid={invalid}
              aria-describedby={invalid ? 'backup-url-error' : undefined}
              onBlur={() => setShowUrlError(true)}
              spellCheck={false}
              autoCapitalize="none"
              value={form.remoteUrl}
              placeholder={
                showSsh
                  ? 'git@example.org:team/wiki.git'
                  : 'https://example.org/team/wiki.git'
              }
              onChange={(e) => {
                setShowUrlError(false)
                set('remoteUrl', e.target.value)
              }}
            />
            {invalid && (
              <p
                id="backup-url-error"
                className="text-error text-sm"
                role="alert"
              >
                {t('config.invalidRemote')}
              </p>
            )}
          </div>

          {remote &&
            config?.remoteUrl &&
            remote !== config.remoteUrl &&
            reusesCredential && (
              <p
                role="alert"
                className="text-warning flex items-start gap-2 text-sm"
              >
                <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
                {t('config.reuseWarning')}
              </p>
            )}
          <Accordion
            type="multiple"
            className="border-surface-border rounded-xl border px-4"
          >
            <AccordionItem
              value="credentials"
              className="border-surface-border"
            >
              <AccordionTrigger>
                <span className="flex items-center gap-2">
                  <KeyRound
                    aria-hidden
                    className="text-muted size-4 shrink-0"
                  />
                  {t('config.credentials')} · {protocol}
                </span>
              </AccordionTrigger>
              <AccordionContent className="flex flex-col gap-4">
                {showSsh ? (
                  <>
                    <div className="flex flex-col gap-1.5">
                      <Label htmlFor="backup-ssh-key">
                        {t('config.sshKey')}
                      </Label>
                      {hasSshKey && !sshKeyRevealed ? (
                        <div className="flex items-center gap-2">
                          <span className="text-muted text-sm">
                            {t('config.secretStoredLabel')}
                          </span>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => setSshKeyRevealed(true)}
                          >
                            {t('config.changeSecretButton')}
                          </Button>
                        </div>
                      ) : (
                        <Textarea
                          id="backup-ssh-key"
                          className="font-mono text-xs"
                          rows={4}
                          autoComplete="off"
                          value={form.sshKey}
                          placeholder={t('config.sshKeyPlaceholder')}
                          onChange={(e) => set('sshKey', e.target.value)}
                        />
                      )}
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <Label htmlFor="backup-ssh-key-path">
                        {t('config.sshKeyPath')}
                      </Label>
                      <Input
                        id="backup-ssh-key-path"
                        value={form.sshKeyPath}
                        placeholder={t('config.sshKeyPathPlaceholder')}
                        onChange={(e) => set('sshKeyPath', e.target.value)}
                      />
                      <p className="text-muted text-xs">
                        {t('config.sshKeyPathHint')}
                      </p>
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <Label htmlFor="backup-known-hosts">
                        {t('config.knownHostsPath')}
                      </Label>
                      <Input
                        id="backup-known-hosts"
                        value={form.sshKnownHostsPath}
                        placeholder={t('config.knownHostsPlaceholder')}
                        onChange={(e) =>
                          set('sshKnownHostsPath', e.target.value)
                        }
                      />
                    </div>
                  </>
                ) : (
                  <>
                    <div className="flex flex-col gap-1.5">
                      <Label htmlFor="backup-http-user">
                        {t('config.httpUsername')}
                      </Label>
                      {form.httpUsername && !httpUsernameRevealed ? (
                        <div className="flex items-center gap-2">
                          <span className="text-sm">{form.httpUsername}</span>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => setHttpUsernameRevealed(true)}
                          >
                            {t('config.changeSecretButton')}
                          </Button>
                        </div>
                      ) : (
                        <Input
                          id="backup-http-user"
                          autoComplete="off"
                          value={form.httpUsername}
                          onChange={(e) => set('httpUsername', e.target.value)}
                        />
                      )}
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <Label htmlFor="backup-http-pass">
                        {t('config.httpPassword')}
                      </Label>
                      {hasHttpPassword && !httpPasswordRevealed ? (
                        <div className="flex items-center gap-2">
                          <span className="text-muted text-sm">
                            {t('config.secretStoredLabel')}
                          </span>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => setHttpPasswordRevealed(true)}
                          >
                            {t('config.changeSecretButton')}
                          </Button>
                        </div>
                      ) : (
                        <Input
                          id="backup-http-pass"
                          type="password"
                          autoComplete="new-password"
                          value={form.httpPassword}
                          placeholder={t('config.httpPasswordPlaceholder')}
                          onChange={(e) => set('httpPassword', e.target.value)}
                        />
                      )}
                    </div>
                  </>
                )}
              </AccordionContent>
            </AccordionItem>
            <AccordionItem value="schedule">
              <AccordionTrigger>
                <span>
                  <Clock3
                    aria-hidden
                    className="text-muted me-2 inline size-4 shrink-0"
                  />
                  {t('config.advanced')}
                  <span
                    id="backup-interval-preview"
                    className={
                      intervalError ? 'text-error' : 'text-muted font-normal'
                    }
                  >
                    {' · '}
                    {intervalError ||
                      t('config.schedulePreview', {
                        branch: form.branch.trim() || 'main',
                        path: '/' + form.path.trim(),
                        minutes: form.intervalMinutes,
                      })}
                  </span>
                </span>
              </AccordionTrigger>
              <AccordionContent className="flex flex-col gap-4">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="backup-branch">{t('config.branch')}</Label>
                  <Input
                    id="backup-branch"
                    value={form.branch}
                    placeholder={t('config.branchPlaceholder')}
                    onChange={(e) => set('branch', e.target.value)}
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="backup-path">{t('config.path')}</Label>
                  <Input
                    id="backup-path"
                    value={form.path}
                    placeholder={t('config.pathPlaceholder')}
                    onChange={(e) => set('path', e.target.value)}
                  />
                  <p className="text-muted text-xs">{t('config.pathHint')}</p>
                </div>

                <div className="flex flex-col gap-3 sm:flex-row">
                  <div className="flex flex-1 flex-col gap-1.5">
                    <Label htmlFor="backup-author-name">
                      {t('config.authorName')}
                    </Label>
                    <Input
                      id="backup-author-name"
                      value={form.authorName}
                      placeholder={t('config.authorNamePlaceholder')}
                      onChange={(e) => set('authorName', e.target.value)}
                    />
                  </div>
                  <div className="flex flex-1 flex-col gap-1.5">
                    <Label htmlFor="backup-author-email">
                      {t('config.authorEmail')}
                    </Label>
                    <Input
                      id="backup-author-email"
                      value={form.authorEmail}
                      placeholder={t('config.authorEmailPlaceholder')}
                      onChange={(e) => set('authorEmail', e.target.value)}
                    />
                  </div>
                </div>

                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="backup-interval">
                    {t('config.intervalMinutes')}
                  </Label>
                  <Input
                    id="backup-interval"
                    aria-invalid={!!intervalError}
                    aria-describedby={
                      intervalError
                        ? 'backup-interval-preview'
                        : 'backup-interval-hint'
                    }
                    type="number"
                    min={minIntervalMinutes}
                    max={maxIntervalMinutes}
                    value={form.intervalMinutes}
                    onChange={(e) => set('intervalMinutes', e.target.value)}
                    className="max-w-32"
                  />
                  <p id="backup-interval-hint" className="text-muted text-xs">
                    {t('config.intervalHint', {
                      min: minIntervalMinutes,
                      max: maxIntervalMinutes,
                    })}
                  </p>
                </div>
              </AccordionContent>
            </AccordionItem>
          </Accordion>
          {feedback && (
            <div
              role={feedback.ok ? 'status' : 'alert'}
              className={
                feedback.ok
                  ? 'border-success/20 bg-success/5 flex items-center gap-2 rounded-md border p-2 text-sm'
                  : 'border-error/20 bg-error/5 flex items-center gap-2 rounded-md border p-2 text-sm'
              }
            >
              {feedback.ok ? (
                <>
                  <CheckCircle2 className="text-success h-4 w-4" />
                  <span className="text-success">
                    {t('config.testSuccess')}
                  </span>
                </>
              ) : (
                <>
                  <TriangleAlert className="text-error h-4 w-4" />
                  <span className="text-error">{feedback.message}</span>
                </>
              )}
            </div>
          )}

          <div className="settings__actions flex-wrap justify-start gap-2 max-sm:[&_button]:w-full">
            <Button
              variant="outline"
              onClick={handleTest}
              disabled={!canSubmit || testing || saving}
            >
              {testing && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {t('config.testButton')}
            </Button>
            <Button
              aria-describedby="backup-save-scope"
              onClick={handleSave}
              disabled={!canSubmit || saving || testing}
            >
              {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {t('config.saveButton')}
            </Button>
            {enabled && (
              <Button
                variant="ghost"
                className="text-error hover:bg-error/5 hover:text-error sm:ms-auto"
                onClick={handleDisable}
                disabled={disabling}
              >
                {disabling && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {t('config.disableButton')}
              </Button>
            )}
          </div>
        </fieldset>
      )}
    </div>
  )
}
