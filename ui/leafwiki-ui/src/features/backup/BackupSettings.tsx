import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { useConfigStore } from '@/stores/config'
import { useSessionStore } from '@/stores/session'
import { Link } from 'react-router'
import { useIndexRebuild } from '../tree/useIndexRebuild'
import { Button } from '@/components/ui/button'
import { asApiLocalizedError, mapApiError } from '@/lib/api/errors'
import { useDateTimeFormat } from '@/lib/useDateTimeFormat'
import { useBackupStore } from '@/stores/backup'
import {
  CloudUpload,
  GitMerge,
  Loader2,
  RefreshCw,
  TriangleAlert,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useSetTitle } from '../viewer/setTitle'
import BackupConfigForm from './BackupConfigForm'

const POLL_INTERVAL_MS = 5000
const FORCE_PUSH_CONFLICT_CODE = 'backup_force_push_conflict'

// A saved URL can contain a username, token or query even after the
// server masks the password. Never repeat those in a status or dialog.
function repositoryLabel(remote: string): string {
  try {
    const url = new URL(remote)
    if (url.host && /^(https?|ssh|git):$/.test(url.protocol))
      return url.host + url.pathname
  } catch {
    // SSH remotes often use the short git@host:owner/name.git syntax.
  }
  const short = remote.match(/^(?:[^@:/]+@)?([a-z0-9.-]+):([^@?#:]+)$/i)
  return short ? short[1] + '/' + short[2] : ''
}

export default function BackupSettings() {
  const { t } = useTranslation('backup')
  const { formatDateTime } = useDateTimeFormat()
  const {
    enabled,
    envManaged,
    bootError,
    lastBackupAt,
    lastError,
    needsIntervention,
    conflictDetails,
    conflictKind,
    isLoading,
    isPolling,
    pollingFromAt,
    statusError,
    loadStatus,
    triggerPush,
    forcePush,
    stopPolling,
    loadConfig,
    configLoading,
    config,
    configError,
  } = useBackupStore()

  const { busy, rebuild } = useIndexRebuild()
  const isAdmin = useSessionStore((s) => s.user?.role === 'admin')
  const authDisabled = useConfigStore((s) => s.authDisabled)
  const snapshotEnabled = useConfigStore((s) => s.snapshotEnabled)
  const [editingConfig, setEditingConfig] = useState(false)
  const [isPushing, setIsPushing] = useState(false)
  const [isForcePushing, setIsForcePushing] = useState(false)

  const pending =
    busy ||
    isPushing ||
    isForcePushing ||
    isPolling ||
    isLoading ||
    editingConfig ||
    configLoading

  const remoteBlocked = pending || !!statusError || !!configError
  const visibleError = statusError || (envManaged && configError)
  const repository =
    !configError && !configLoading && config?.remoteUrl
      ? repositoryLabel(config.remoteUrl)
      : ''
  const target = repository && config && (
    <span className="inline-flex flex-wrap items-baseline gap-x-2 text-sm">
      <span className="text-muted">{t('config.savedTarget')}</span>
      <bdi dir="ltr" className="text-interface-text font-medium">
        {repository}
      </bdi>
      {config.branch && (
        <code className="text-muted text-[13px]" dir="ltr">
          {config.branch}
          {config.path ? ' · ' + config.path : ''}
        </code>
      )}
    </span>
  )

  useSetTitle({ title: t('pageTitle') })

  useEffect(() => {
    loadStatus()
    loadConfig()
  }, [loadStatus, loadConfig])

  useEffect(() => {
    if (!isPolling) return
    const interval = setInterval(() => loadStatus(), POLL_INTERVAL_MS)
    return () => clearInterval(interval)
  }, [isPolling, loadStatus])

  useEffect(() => {
    if (!isPolling) return
    const hasNewBackup = lastBackupAt !== null && pollingFromAt !== lastBackupAt
    const hasError = lastError !== ''
    if (statusError || !enabled) {
      stopPolling()
    } else if (hasNewBackup || hasError) {
      stopPolling()
      if (hasError) {
        toast.error(t('toast.backupFailed', { message: lastError }))
      } else {
        toast.success(t('toast.backupCompleted'))
      }
    }
  }, [
    lastBackupAt,
    lastError,
    isPolling,
    pollingFromAt,
    stopPolling,
    t,
    statusError,
    enabled,
  ])

  const handleForcePush = async () => {
    setIsForcePushing(true)
    try {
      await forcePush()
      toast.success(t('toast.forcePushSuccess'))
    } catch (err) {
      if (asApiLocalizedError(err)?.code === FORCE_PUSH_CONFLICT_CODE) {
        // The remote moved ahead since the status was loaded; reload it so the
        // view shows the current conflict instead of the stale one.
        toast.error(mapApiError(err, t('toast.forcePushFailed')).message)
        await loadStatus()
        return
      }
      toast.error(
        err instanceof Error ? err.message : t('toast.forcePushFailed'),
      )
    } finally {
      setIsForcePushing(false)
    }
  }

  const handlePush = async () => {
    setIsPushing(true)
    try {
      await triggerPush()
      toast.info(t('toast.backupTriggered'))
    } catch {
      toast.error(t('toast.backupTriggerFailed'))
    } finally {
      setIsPushing(false)
    }
  }

  return (
    <div className="settings [overflow-wrap:anywhere] [&_button]:h-auto [&_button]:whitespace-normal">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h1 className="settings__title mb-0">{t('pageTitle')}</h1>
        <span className="sr-only">{t('statusLabel')}</span>
        {statusError ? (
          <span>—</span>
        ) : isLoading ? (
          <Loader2 className="text-muted h-4 w-4 animate-spin" />
        ) : enabled ? (
          <span className="settings__pill settings__pill-success text-success font-medium">
            {t('statusEnabled')}
          </span>
        ) : (
          <span className="settings__role-pill settings__role-pill--default">
            {t('statusDisabled')}
          </span>
        )}
        <Button
          variant="outline"
          className="ms-auto min-h-9 text-sm"
          size="sm"
          disabled={pending}
          onClick={() => {
            void loadStatus()
            if (configError) void loadConfig()
          }}
        >
          <RefreshCw aria-hidden />
          {t('refreshStatus')}
        </Button>
      </div>
      <p className="settings__section-description">
        <Trans
          t={t}
          i18nKey="pageDescription"
          components={{
            full: snapshotEnabled ? (
              <Link
                to="/settings/snapshots"
                className="text-primary underline"
              />
            ) : (
              <span />
            ),
          }}
        />
      </p>

      {visibleError && (
        <div className="settings__section">
          <p role="alert" className="text-error text-sm">
            {visibleError}
          </p>
        </div>
      )}

      <div className="mb-5 space-y-3 empty:hidden">
        {!statusError && (isLoading || enabled) && (
          <div className="border-surface-border flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-y py-3">
            {enabled && target}
            <span className="inline-flex flex-wrap items-center gap-x-2">
              <span className="settings__preview-label">
                {t('lastBackupLabel')}
              </span>
              <span
                className="text-interface-text text-sm font-medium tabular-nums"
                aria-live="polite"
              >
                {isLoading || isPolling ? (
                  <span className="text-muted flex items-center gap-2">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    {isPolling ? t('waitingForBackup') : t('loading')}
                  </span>
                ) : (
                  formatDateTime(lastBackupAt ?? undefined) || t('never')
                )}
              </span>
            </span>
          </div>
        )}

        {!isLoading && bootError && (
          <div role="alert" className="settings__preview bg-error/5 flex-wrap">
            <span className="settings__preview-label flex items-center gap-1.5">
              <TriangleAlert className="text-error h-3.5 w-3.5" />
              {t('config.bootErrorLabel')}
            </span>
            <span className="text-error text-sm">{bootError}</span>
          </div>
        )}

        {!isLoading && lastError && !needsIntervention && (
          <div role="alert" className="settings__preview bg-error/5 flex-wrap">
            <span className="settings__preview-label flex items-center gap-1.5">
              <TriangleAlert className="text-error h-3.5 w-3.5" />
              {t('lastErrorLabel')}
            </span>
            <span className="text-error text-sm">{lastError}</span>
          </div>
        )}

        {!isLoading && needsIntervention && conflictKind === 'diverged' && (
          <div className="settings__preview bg-warning/5 flex-col items-start gap-2">
            <span className="settings__preview-label flex items-center gap-1.5">
              <GitMerge className="text-warning h-3.5 w-3.5" />
              {t('conflictTitle')}
            </span>
            <div className="flex flex-col gap-2">
              <span className="text-warning text-sm font-medium">
                {t('conflictDescription')}
              </span>
              <span className="text-muted text-[13px] whitespace-pre-wrap">
                {conflictDetails}
              </span>
              <span className="text-interface-text text-[13px]">
                {t('conflictWarning')}
              </span>
              <div>
                <AlertDialog
                  key={[
                    conflictDetails,
                    repository,
                    config?.branch,
                    config?.path,
                  ].join(' ')}
                >
                  <AlertDialogTrigger asChild>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={remoteBlocked}
                      className="border-warning/40 text-warning hover:bg-warning/10 mt-1"
                    >
                      {isForcePushing ? (
                        <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <GitMerge className="mr-2 h-3.5 w-3.5" />
                      )}
                      {isForcePushing ? t('pushing') : t('forcePushButton')}
                    </Button>
                  </AlertDialogTrigger>
                  <AlertDialogContent className="max-h-[90dvh] overflow-y-auto [overflow-wrap:anywhere]">
                    <AlertDialogHeader>
                      <AlertDialogTitle>{t('conflictTitle')}</AlertDialogTitle>
                      <AlertDialogDescription className="flex flex-col gap-3">
                        {target}
                        {t('conflictWarning')}
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel>
                        {t('unsavedChangesDialog.cancelButton', {
                          ns: 'common',
                        })}
                      </AlertDialogCancel>
                      <AlertDialogAction
                        className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                        disabled={remoteBlocked}
                        onClick={handleForcePush}
                      >
                        {t('forcePushButton')}
                      </AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
              </div>
            </div>
          </div>
        )}

        {/* A file conflict is resolved by making the files match, not by
            Force Push: the local backup is behind the remote, so overwriting
            would drop the remote commits. */}
        {!isLoading && needsIntervention && conflictKind !== 'diverged' && (
          <div className="settings__preview bg-warning/5 flex-col items-start gap-2">
            <span className="settings__preview-label flex items-center gap-1.5">
              <TriangleAlert className="text-warning h-3.5 w-3.5" />
              {t('fileConflictTitle')}
            </span>
            <div className="flex flex-col gap-2">
              <span className="text-warning text-sm font-medium">
                {t('fileConflictDescription')}
              </span>
              <span className="text-muted text-[13px] whitespace-pre-wrap">
                {conflictDetails}
              </span>
            </div>
          </div>
        )}

        {envManaged && (
          <p className="settings__hint">{t('config.envManagedHint')}</p>
        )}
      </div>

      {/* Manual sync (when running) */}
      {!isLoading && enabled && (
        <div className="settings__section">
          <h2 className="settings__section-title">{t('manualSectionTitle')}</h2>
          <p className="settings__section-description">
            {t('manualSectionDescription')}
          </p>
          <div className="settings__actions flex-wrap">
            <Button
              variant={envManaged ? 'default' : 'outline'}
              onClick={handlePush}
              disabled={remoteBlocked || needsIntervention}
            >
              {isPolling ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <CloudUpload aria-hidden />
              )}
              {isPolling || isPushing ? t('pushing') : t('pushNow')}
            </Button>
            {isAdmin && !authDisabled && (
              <>
                <Button
                  variant="outline"
                  disabled={remoteBlocked || needsIntervention}
                  onClick={async () => {
                    await rebuild('git')
                    await loadStatus()
                  }}
                >
                  {t('toolbar.pullAndRescan', { ns: 'viewer' })}
                </Button>
                <Button
                  variant="outline"
                  disabled={pending}
                  onClick={() => void rebuild('local')}
                >
                  {t('toolbar.retryIndex', { ns: 'viewer' })}
                </Button>
              </>
            )}
          </div>
        </div>
      )}

      {/* Configuration form (settings-managed only) */}
      {!envManaged && (
        <BackupConfigForm busy={pending} onSubmitting={setEditingConfig} />
      )}
    </div>
  )
}
