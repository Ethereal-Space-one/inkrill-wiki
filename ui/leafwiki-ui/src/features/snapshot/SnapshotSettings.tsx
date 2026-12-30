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
import { Button } from '@/components/ui/button'
import { formatBytes } from '@/lib/config'
import { snapshotDownloadUrl, type SnapshotEntry } from '@/lib/api/snapshot'
import { bcp47 } from '@/lib/dateLocale'
import { format } from 'date-fns'
import { enUS } from 'date-fns/locale'
import { useUserSettingsStore } from '@/stores/userSettings'
import { ApiLocalizedError, mapApiError } from '@/lib/api/errors'
import { getRestoreStatus } from '@/lib/api/restore'
import {
  AlertTriangle,
  Download,
  RefreshCw,
  HardDriveDownload,
  History,
  Loader2,
  Trash2,
} from 'lucide-react'
import { useDateTimeFormat } from '@/lib/useDateTimeFormat'
import { useEffect, useState } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useSnapshotStore } from '@/stores/snapshot'
import {
  RestoreStatusUnconfirmedError,
  useRestoreStore,
} from '@/stores/restore'
import { signInAfterRestore } from '../auth/restoreLoginNotice'
import { useSetTitle } from '../viewer/setTitle'
import ArchivePicker from '../importer/ArchivePicker'

// IDs use the server's UTC start time and can include a collision suffix.
// Show the full ID separately from the recorded local time, including the
// UTC offset at that instant (which may differ from today's offset).
function SnapshotTime({
  value,
  fallback,
}: {
  value?: string | null
  fallback?: string
}) {
  const { formatDateOnly } = useDateTimeFormat()
  const { i18n } = useTranslation()
  const timeFormat = useUserSettingsStore((s) => s.timeFormat)
  const day = formatDateOnly(value ?? undefined)
  if (!day || !value) return fallback ?? null
  const date = new Date(value)
  const clock =
    timeFormat === '12h'
      ? format(date, 'h:mm:ss a', { locale: enUS })
      : timeFormat === '24h'
        ? format(date, 'HH:mm:ss')
        : new Intl.DateTimeFormat(bcp47(i18n.language), {
            timeStyle: 'medium',
          }).format(date)
  return (
    <time dateTime={value} className="tabular-nums">
      {day} {clock}{' '}
      <span className="text-muted text-xs font-normal whitespace-nowrap">
        UTC{format(date, 'xxx')}
      </span>
    </time>
  )
}

function SnapshotIdentity({ snap }: { snap: SnapshotEntry }) {
  const { t } = useTranslation('snapshot')
  return (
    <span className="flex min-w-0 flex-col gap-1">
      {snap.archiveIssue !== 'metadata' && (
        <span className="text-interface-text text-sm font-medium">
          <SnapshotTime value={snap.createdAt} />
        </span>
      )}
      <span className="text-muted flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-[13px] tabular-nums">
        <span className="text-balance">
          {t('recordId')}{' '}
          <bdi
            className="text-interface-text wrap-anywhere select-all"
            dir="ltr"
          >
            {snap.id}
          </bdi>
        </span>
        {!snap.archiveIssue && <span>{formatBytes(snap.sizeBytes)}</span>}
      </span>
      {snap.archiveIssue && (
        <span className="text-warning text-sm">
          <AlertTriangle aria-hidden className="me-1 inline size-4" />
          {t(`issue.${snap.archiveIssue}`, {
            defaultValue: t('issue.unavailable'),
          })}
        </span>
      )}
    </span>
  )
}

export default function SnapshotSettings() {
  const { t } = useTranslation('snapshot')
  const { t: tRestore } = useTranslation('restore')
  const {
    enabled,
    retentionCount,
    isRunning,
    lastSnapshotAt,
    lastError,
    lastPruneError,
    snapshots,
    isLoading,
    isListLoading,
    statusError,
    listFailed,
    loadStatus,
    loadList,
    triggerNow,
    remove,
  } = useSnapshotStore()
  const {
    isLoading: isRestoring,
    phase: restorePhase,
    isResyncPhase,
    needsIntervention,
    versionWarning,
    trigger: triggerRestore,
    triggerUpload,
    selfRestart,
  } = useRestoreStore()

  const [isTriggering, setIsTriggering] = useState(false)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [restoringId, setRestoringId] = useState<string | null>(null)
  const [isSelfRestarting, setIsSelfRestarting] = useState(false)
  const [uploadFile, setUploadFile] = useState<File | null>(null)
  const [isRestoringUpload, setIsRestoringUpload] = useState(false)
  const pending =
    isTriggering ||
    isRestoring ||
    isRestoringUpload ||
    !!restoringId ||
    !!deletingId ||
    isSelfRestarting
  const blocked = pending || isRunning || needsIntervention || !!statusError
  const invalidFile =
    uploadFile && (!/\.zip$/i.test(uploadFile.name) || !uploadFile.size)

  useSetTitle({ title: t('pageTitle') })

  useEffect(() => {
    loadStatus()
    loadList()
  }, [loadStatus, loadList])

  useEffect(() => {
    const initialRestore = useRestoreStore.getState()
    if (initialRestore.isLoading) return
    let cancelled = false
    getRestoreStatus()
      .then((status) => {
        if (
          !cancelled &&
          status?.needsIntervention &&
          useRestoreStore.getState() === initialRestore
        ) {
          useRestoreStore.setState({ needsIntervention: true })
        }
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  const handleTrigger = async () => {
    setIsTriggering(true)
    try {
      await triggerNow()
      // HTTP 202 means accepted. A failed job or interrupted status poll
      // must never produce a success notice.
      const result = useSnapshotStore.getState()
      if (
        result.statusError ||
        result.isLoading ||
        result.isRunning ||
        (!result.lastError &&
          (!result.lastSnapshotAt || result.lastSnapshotAt === lastSnapshotAt))
      ) {
        toast.warning(t('unconfirmed'))
      } else if (result.lastError) {
        toast.error(result.lastError)
      } else {
        toast.success(t('toast.backupTriggered'))
      }
    } catch {
      toast.error(t('toast.backupTriggerFailed'))
    } finally {
      setIsTriggering(false)
    }
  }

  const handleDelete = async (id: string) => {
    setDeletingId(id)
    try {
      await remove(id)
      toast.success(t('toast.deleteSuccess'))
    } catch {
      toast.error(t('toast.deleteFailed'))
    } finally {
      setDeletingId(null)
    }
  }

  const runRestore = async (start: () => Promise<void>) => {
    try {
      await start()
      const result = useRestoreStore.getState()
      if (result.requiresLogin) {
        signInAfterRestore({
          outcome: 'completed',
          indexingIncomplete: !result.resyncConfirmed,
        })
        return
      }
      if (result.needsIntervention) return
      if (result.resyncConfirmed) {
        toast.success(tRestore('toast.restoreSucceeded'))
      } else {
        toast.warning(tRestore('toast.restoreSucceededResyncUnconfirmed'))
      }
      window.location.reload()
    } catch (err) {
      const { requiresLogin } = useRestoreStore.getState()
      if (err instanceof RestoreStatusUnconfirmedError) {
        if (requiresLogin) signInAfterRestore({ outcome: 'unconfirmed' })
        else toast.warning(tRestore('toast.statusUnconfirmed'))
      } else if (requiresLogin) {
        signInAfterRestore({
          outcome: 'failed',
          detail: mapApiError(err, tRestore('toast.restoreFailed')).message,
        })
      } else if (
        err instanceof ApiLocalizedError &&
        err.code === 'restore_already_running'
      ) {
        toast.info(tRestore('toast.restoreAlreadyRunning'))
      } else {
        toast.error(mapApiError(err, tRestore('toast.restoreFailed')).message)
      }
    }
  }

  const handleRestore = async (id: string) => {
    setRestoringId(id)
    try {
      await runRestore(() => triggerRestore(id))
    } finally {
      setRestoringId(null)
    }
  }

  const handleRestoreFromUpload = async () => {
    if (!uploadFile || invalidFile || blocked) return
    setIsRestoringUpload(true)
    try {
      await runRestore(() => triggerUpload(uploadFile))
    } finally {
      setIsRestoringUpload(false)
    }
  }

  const handleSelfRestart = async () => {
    setIsSelfRestarting(true)
    await selfRestart()
    // The connection drops as the process replaces itself; give it a moment
    // to come back up before reloading into the fresh instance.
    window.setTimeout(() => window.location.reload(), 5000)
  }

  const restorePhaseLabel = restorePhase
    ? tRestore(`progress.${restorePhase}`, { defaultValue: restorePhase })
    : '…'

  return (
    <div className="settings [overflow-wrap:anywhere] [&_button]:h-auto [&_button]:whitespace-normal">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h1 className="settings__title mb-0">{t('pageTitle')}</h1>
        <span className="sr-only">{t('statusLabel')}</span>
        {statusError ? (
          <span>—</span>
        ) : isLoading ? (
          <Loader2
            aria-label={t('loading')}
            className="text-muted size-4 animate-spin"
          />
        ) : (
          <span
            className={
              enabled
                ? 'settings__pill settings__pill-success'
                : 'settings__role-pill settings__role-pill--default'
            }
          >
            {enabled ? t('statusEnabled') : t('statusDisabled')}
          </span>
        )}
        {!isLoading && !statusError && enabled && (
          <Button
            className="max-sm:mt-2 max-sm:w-full sm:ms-auto"
            onClick={handleTrigger}
            disabled={blocked || isListLoading}
            aria-describedby="snapshot-scope"
          >
            {isTriggering ? (
              <Loader2 className="animate-spin" />
            ) : (
              <HardDriveDownload />
            )}
            {isTriggering ? t('creating') : t('createNow')}
          </Button>
        )}
      </div>
      <p className="settings__section-description" id="snapshot-scope">
        {t('pageDescription')}
      </p>

      {statusError && (
        <div className="settings__section">
          <p role="alert" className="text-error text-sm">
            {statusError}
          </p>
          <Button
            disabled={pending || isLoading}
            variant="outline"
            onClick={() => void loadStatus().then(loadList)}
          >
            {t('refreshStatus')}
          </Button>
        </div>
      )}

      {needsIntervention && (
        <div className="settings__section border-error/20 bg-error/5">
          <h2 className="settings__section-title text-error flex items-center gap-2">
            <AlertTriangle className="h-4 w-4" />
            {tRestore('needsInterventionTitle')}
          </h2>
          <p className="settings__section-description">
            {tRestore('needsInterventionDescription')}
          </p>
          <div className="settings__actions">
            <Button
              variant="destructive"
              onClick={handleSelfRestart}
              disabled={isSelfRestarting}
            >
              {isSelfRestarting ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <AlertTriangle className="mr-2 h-4 w-4" />
              )}
              {isSelfRestarting
                ? tRestore('selfRestarting')
                : tRestore('selfRestartButton')}
            </Button>
          </div>
        </div>
      )}

      {isRestoring && (
        <div className="settings__section">
          <div role="status" className="importer__status-banner">
            <div className="importer__status-header">
              <div>
                <div className="settings__preview-label">
                  {tRestore('progressLabel')}
                </div>
                <div className="importer__status-title">
                  {restorePhaseLabel}
                </div>
                {isResyncPhase && (
                  <div className="text-muted text-xs">
                    {tRestore('resyncTailLabel')}
                  </div>
                )}
              </div>
            </div>
          </div>
          {versionWarning && (
            <p className="settings__hint text-warning mt-2">
              <strong>{tRestore('versionWarningLabel')}:</strong>{' '}
              {versionWarning}
            </p>
          )}
        </div>
      )}

      {!isLoading && !statusError && !enabled && (
        <p className="settings__hint mb-5">{t('hintDisabled')}</p>
      )}

      {!isLoading && !statusError && enabled && (
        <>
          <dl className="border-surface-border mb-2 flex flex-wrap gap-x-8 gap-y-2 border-y py-3 text-sm">
            <div className="flex flex-wrap items-center gap-x-2">
              <dt className="text-muted">{t('lastBackupLabel')}</dt>
              <dd
                aria-live="polite"
                className="flex items-center gap-2 font-medium tabular-nums"
              >
                {isRunning ? (
                  <>
                    <Loader2 className="size-4 animate-spin" />
                    {t('running')}
                  </>
                ) : (
                  <SnapshotTime value={lastSnapshotAt} fallback={t('never')} />
                )}
              </dd>
            </div>
            <div className="flex flex-wrap gap-x-2">
              <dt className="text-muted">{t('retentionLabel')}</dt>
              <dd className="font-medium">
                {retentionCount > 0
                  ? t('retentionValue', { count: retentionCount })
                  : t('retentionUnlimited')}
              </dd>
            </div>
          </dl>
          <p className="settings__hint mb-5">{t('sectionDescription')}</p>
          {(lastError || lastPruneError) && (
            <p
              className={
                lastError
                  ? 'text-error mb-4 text-sm'
                  : 'text-warning mb-4 text-sm'
              }
              role="alert"
            >
              <AlertTriangle aria-hidden className="me-2 inline size-4" />
              <strong className="me-2">
                {lastError ? t('lastErrorLabel') : t('lastPruneErrorLabel')}
              </strong>
              {lastError || lastPruneError}
            </p>
          )}
          <div className="settings__section">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h2 className="settings__section-title mb-0">
                {t('listSectionTitle')}
              </h2>
              <Button
                variant="outline"
                size="sm"
                className="min-h-9 text-sm"
                disabled={isListLoading || pending}
                onClick={() => {
                  if (isRunning) void loadStatus()
                  void loadList()
                }}
              >
                <RefreshCw
                  className={isListLoading ? 'animate-spin' : undefined}
                />
                {t('refreshList')}
              </Button>
            </div>
            <p className="settings__section-description">
              {t('listSectionDescription', {
                restoreButton: tRestore('restoreButton'),
                uploadSectionTitle: tRestore('uploadSectionTitle'),
              })}
            </p>
            <p
              className="bg-warning/5 mb-3 flex items-start gap-2 rounded-lg p-3 text-[13px] leading-5"
              id="snapshot-impact"
            >
              <AlertTriangle
                aria-hidden
                className="text-warning mt-0.5 size-4 shrink-0"
              />
              {t('restoreImpact')}
            </p>
            {isListLoading ? (
              <span
                className="text-muted flex items-center gap-2 text-sm"
                role="status"
              >
                <Loader2 className="size-4 animate-spin" />
                {t('loading')}
              </span>
            ) : listFailed ? (
              <p role="alert" className="text-error text-sm">
                {t('listError')}
              </p>
            ) : snapshots.length === 0 ? (
              <p className="settings__hint">{t('listEmpty')}</p>
            ) : (
              <div className="divide-surface-border divide-y">
                {snapshots.map((snap) => (
                  <div
                    key={snap.id}
                    role="group"
                    aria-label={snap.id}
                    className="settings__preview mb-0 flex-wrap justify-between rounded-none bg-transparent px-0 py-3"
                  >
                    <div className="min-w-0 flex-1 basis-64">
                      <SnapshotIdentity snap={snap} />
                    </div>
                    <div className="flex flex-wrap items-center gap-1 max-sm:w-full [&>:is(a,button)]:min-h-9 [&>:is(a,button)]:px-2.5 [&>:is(a,button)]:text-[13px] max-sm:[&>:is(a,button)]:flex-auto pointer-coarse:[&>:is(a,button)]:min-h-11">
                      {snap.archiveIssue ? (
                        <Button variant="outline" size="sm" disabled>
                          {t('download')}
                        </Button>
                      ) : (
                        <Button variant="outline" size="sm" asChild>
                          <a href={snapshotDownloadUrl(snap.id)} download>
                            <Download aria-hidden />
                            {t('download')}
                          </a>
                        </Button>
                      )}
                      <AlertDialog>
                        <AlertDialogTrigger asChild>
                          <Button
                            variant="outline"
                            size="sm"
                            aria-describedby="snapshot-impact"
                            disabled={blocked || Boolean(snap.archiveIssue)}
                          >
                            {restoringId === snap.id ? (
                              <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <History aria-hidden />
                            )}
                            {tRestore('restoreButton')}
                          </Button>
                        </AlertDialogTrigger>
                        <AlertDialogContent className="max-h-[90dvh] overflow-y-auto [overflow-wrap:anywhere]">
                          <AlertDialogHeader>
                            <AlertDialogTitle>
                              {tRestore('restoreConfirmTitle')}
                            </AlertDialogTitle>
                            <AlertDialogDescription>
                              <span className="mb-3 block text-start">
                                <SnapshotIdentity snap={snap} />
                              </span>
                              {tRestore('restoreConfirmDescription')}
                            </AlertDialogDescription>
                          </AlertDialogHeader>
                          <AlertDialogFooter>
                            <AlertDialogCancel>
                              {tRestore('restoreConfirmCancel')}
                            </AlertDialogCancel>
                            <AlertDialogAction
                              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                              disabled={blocked || Boolean(snap.archiveIssue)}
                              onClick={() => handleRestore(snap.id)}
                            >
                              {tRestore('restoreConfirmAction')}
                            </AlertDialogAction>
                          </AlertDialogFooter>
                        </AlertDialogContent>
                      </AlertDialog>
                      <AlertDialog>
                        <AlertDialogTrigger asChild>
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={
                              blocked ||
                              (Boolean(snap.archiveIssue) &&
                                snap.archiveIssue !== 'missing' &&
                                snap.archiveIssue !== 'size_mismatch')
                            }
                            className="text-error hover:bg-error/10 hover:text-error"
                          >
                            {deletingId === snap.id ? (
                              <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Trash2 aria-hidden />
                            )}
                            {t('delete')}
                          </Button>
                        </AlertDialogTrigger>
                        <AlertDialogContent className="max-h-[90dvh] overflow-y-auto [overflow-wrap:anywhere]">
                          <AlertDialogHeader>
                            <AlertDialogTitle>
                              {t('deleteConfirmTitle')}
                            </AlertDialogTitle>
                            <AlertDialogDescription>
                              <span className="mb-3 block text-start">
                                <SnapshotIdentity snap={snap} />
                              </span>
                              {t('deleteConfirmDescription')}
                            </AlertDialogDescription>
                          </AlertDialogHeader>
                          <AlertDialogFooter>
                            <AlertDialogCancel>
                              {t('deleteConfirmCancel')}
                            </AlertDialogCancel>
                            <AlertDialogAction
                              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                              disabled={blocked}
                              onClick={() => handleDelete(snap.id)}
                            >
                              {t('deleteConfirmAction')}
                            </AlertDialogAction>
                          </AlertDialogFooter>
                        </AlertDialogContent>
                      </AlertDialog>
                    </div>
                  </div>
                ))}
              </div>
            )}
            <p className="settings__hint">{t('checkScope')}</p>
          </div>

          <div className="settings__section">
            <h2 className="settings__section-title">
              {tRestore('uploadSectionTitle')}
            </h2>
            <p className="settings__section-description">
              {tRestore('uploadSectionDescription')}
            </p>

            <ArchivePicker
              file={uploadFile}
              onChange={setUploadFile}
              label={tRestore('currentFileLabel')}
              empty={tRestore('noFileSelected')}
              choose={tRestore('uploadSelectButton')}
              disabled={blocked}
              error={invalidFile ? t('invalidFile') : undefined}
            />
            <div className="settings__actions flex-wrap">
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button
                    variant="outline"
                    aria-describedby="snapshot-impact"
                    disabled={!uploadFile || !!invalidFile || blocked}
                  >
                    {isRestoringUpload ? (
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    ) : (
                      <History className="mr-2 h-4 w-4" />
                    )}
                    {tRestore('restoreButton')}
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent className="max-h-[90dvh] overflow-y-auto [overflow-wrap:anywhere]">
                  <AlertDialogHeader>
                    <AlertDialogTitle>
                      {tRestore('uploadConfirmTitle')}
                    </AlertDialogTitle>
                    <AlertDialogDescription>
                      <span
                        className="text-interface-text mb-2 block font-medium break-all"
                        dir="auto"
                      >
                        {uploadFile?.name}
                      </span>
                      <span className="mb-2 block">
                        {uploadFile && formatBytes(uploadFile.size)}
                      </span>
                      {tRestore('uploadConfirmDescription')}
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>
                      {tRestore('uploadConfirmCancel')}
                    </AlertDialogCancel>
                    <AlertDialogAction
                      className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                      disabled={!uploadFile || !!invalidFile || blocked}
                      onClick={handleRestoreFromUpload}
                    >
                      {tRestore('uploadConfirmAction')}
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            </div>
          </div>
        </>
      )}

      <div className="settings__section">
        <h2 className="settings__section-title">{t('offlineRestoreTitle')}</h2>
        <p className="settings__section-description">
          {t('offlineRestoreDescription')}
        </p>
        <code className="bg-surface-alt text-interface-text block rounded-lg p-3 text-[13px] wrap-anywhere select-all">
          ./inkrill --data-dir ./data restore-snapshot backup.zip
        </code>
        <p className="settings__hint mt-2">
          <Trans
            t={t}
            i18nKey="offlineRestoreHint"
            components={{ executable: <code /> }}
            values={{ windowsExecutable: '.\\inkrill.exe' }}
          />
        </p>
      </div>
    </div>
  )
}
