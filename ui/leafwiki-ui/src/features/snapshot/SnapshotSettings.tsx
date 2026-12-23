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
import { snapshotDownloadUrl } from '@/lib/api/snapshot'
import { ApiLocalizedError, mapApiError } from '@/lib/api/errors'
import { getRestoreStatus } from '@/lib/api/restore'
import {
  AlertTriangle,
  Download,
  FileUp,
  HardDriveDownload,
  History,
  Loader2,
  Trash2,
} from 'lucide-react'
import { useDateTimeFormat } from '@/lib/useDateTimeFormat'
import { useEffect, useRef, useState } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useSnapshotStore } from '@/stores/snapshot'
import {
  RestoreStatusUnconfirmedError,
  useRestoreStore,
} from '@/stores/restore'
import { signInAfterRestore } from '../auth/restoreLoginNotice'
import { useSetTitle } from '../viewer/setTitle'

export default function SnapshotSettings() {
  const { t } = useTranslation('snapshot')
  const { formatDateTime } = useDateTimeFormat()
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
  const uploadInputRef = useRef<HTMLInputElement>(null)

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
      <h1 className="settings__title">{t('pageTitle')}</h1>
      <p className="settings__section-description">{t('pageDescription')}</p>
      <p className="settings__section-description">{t('restoreImpact')}</p>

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

      <div className="settings__section">
        <h2 className="settings__section-title">{t('sectionTitle')}</h2>
        <p className="settings__section-description">
          {t('sectionDescription')}
        </p>

        <div className="settings__preview">
          <span className="settings__preview-label">{t('statusLabel')}</span>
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
        </div>

        {(isLoading || enabled) && (
          <>
            <div className="settings__preview">
              <span className="settings__preview-label">
                {t('retentionLabel')}
              </span>
              <span className="text-interface-text text-sm">
                {retentionCount > 0
                  ? t('retentionValue', { count: retentionCount })
                  : t('retentionUnlimited')}
              </span>
            </div>

            <div className="settings__preview">
              <span className="settings__preview-label">
                {t('lastBackupLabel')}
              </span>
              <span className="text-interface-text text-sm">
                {isLoading ? (
                  <span className="text-muted flex items-center gap-2">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    {t('loading')}
                  </span>
                ) : isRunning ? (
                  <span className="text-muted flex items-center gap-2">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    {t('running')}
                  </span>
                ) : (
                  formatDateTime(lastSnapshotAt ?? undefined) || t('never')
                )}
              </span>
            </div>

            {!isLoading && lastError && (
              <div className="settings__preview border-error/20 bg-error/5">
                <span className="settings__preview-label">
                  {t('lastErrorLabel')}
                </span>
                <span className="text-error text-sm">{lastError}</span>
              </div>
            )}

            {!isLoading && !lastError && lastPruneError && (
              <div className="settings__preview border-warning/20 bg-warning/5">
                <span className="settings__preview-label">
                  {t('lastPruneErrorLabel')}
                </span>
                <span className="text-warning text-sm">{lastPruneError}</span>
              </div>
            )}
          </>
        )}

        {!isLoading && !statusError && !enabled && (
          <p className="settings__hint">{t('hintDisabled')}</p>
        )}
      </div>

      {!isLoading && enabled && (
        <>
          <div className="settings__section">
            <h2 className="settings__section-title">
              {t('manualSectionTitle')}
            </h2>
            <p className="settings__section-description">
              {t('manualSectionDescription')}
            </p>
            <div className="settings__actions">
              <Button
                onClick={handleTrigger}
                disabled={blocked || isListLoading}
              >
                {isTriggering ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <HardDriveDownload className="mr-2 h-4 w-4" />
                )}
                {isTriggering ? t('creating') : t('createNow')}
              </Button>
            </div>
          </div>

          <div className="settings__section">
            <h2 className="settings__section-title">{t('listSectionTitle')}</h2>
            <p className="settings__section-description">
              {t('listSectionDescription', {
                restoreButton: tRestore('restoreButton'),
                uploadSectionTitle: tRestore('uploadSectionTitle'),
              })}
            </p>

            <p className="settings__hint">{t('checkScope')}</p>
            <Button
              variant="outline"
              size="sm"
              disabled={isListLoading || pending}
              onClick={() => {
                if (isRunning) void loadStatus()
                void loadList()
              }}
            >
              {t('refreshList')}
            </Button>
            {isListLoading ? (
              <Loader2 className="text-muted h-4 w-4 animate-spin" />
            ) : listFailed ? (
              <p role="alert" className="text-error text-sm">
                {t('listError')}
              </p>
            ) : snapshots.length === 0 ? (
              <p className="settings__hint">{t('listEmpty')}</p>
            ) : (
              <div className="flex flex-col gap-2">
                {snapshots.map((snap) => (
                  <div key={snap.id} className="settings__preview flex-wrap">
                    <div className="flex min-w-0 flex-col">
                      {snap.archiveIssue ? (
                        <>
                          <span className="text-sm font-medium break-all">
                            {snap.id}
                          </span>
                          <span className="text-warning text-sm">
                            {t(`issue.${snap.archiveIssue}`, {
                              defaultValue: t('issue.unavailable'),
                            })}
                          </span>
                        </>
                      ) : (
                        <>
                          <span className="text-interface-text text-sm font-medium">
                            {formatDateTime(snap.createdAt) || snap.id}
                          </span>
                          <span className="text-muted text-xs">
                            {formatBytes(snap.sizeBytes)}
                          </span>
                        </>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {snap.archiveIssue ? (
                        <Button variant="outline" size="sm" disabled>
                          {t('download')}
                        </Button>
                      ) : (
                        <Button variant="outline" size="sm" asChild>
                          <a href={snapshotDownloadUrl(snap.id)} download>
                            <Download className="mr-2 h-3.5 w-3.5" />
                            {t('download')}
                          </a>
                        </Button>
                      )}
                      <AlertDialog>
                        <AlertDialogTrigger asChild>
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={blocked || Boolean(snap.archiveIssue)}
                          >
                            {restoringId === snap.id ? (
                              <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <History className="mr-2 h-3.5 w-3.5" />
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
                              <span
                                className="text-interface-text mb-2 block font-medium break-all"
                                dir="auto"
                              >
                                {snap.id}
                              </span>
                              <span className="mb-2 block">
                                {!snap.archiveIssue &&
                                  [
                                    formatDateTime(snap.createdAt),
                                    formatBytes(snap.sizeBytes),
                                  ]
                                    .filter(Boolean)
                                    .join(' · ')}
                              </span>
                              {tRestore('restoreConfirmDescription')}
                            </AlertDialogDescription>
                          </AlertDialogHeader>
                          <AlertDialogFooter>
                            <AlertDialogCancel>
                              {tRestore('restoreConfirmCancel')}
                            </AlertDialogCancel>
                            <AlertDialogAction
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
                            variant="outline"
                            size="sm"
                            disabled={
                              blocked ||
                              (Boolean(snap.archiveIssue) &&
                                snap.archiveIssue !== 'missing' &&
                                snap.archiveIssue !== 'size_mismatch')
                            }
                            className="text-error hover:bg-error/10"
                          >
                            {deletingId === snap.id ? (
                              <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Trash2 className="mr-2 h-3.5 w-3.5" />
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
                              <span
                                className="text-interface-text mb-2 block font-medium break-all"
                                dir="auto"
                              >
                                {snap.id}
                              </span>
                              <span className="mb-2 block">
                                {!snap.archiveIssue &&
                                  [
                                    formatDateTime(snap.createdAt),
                                    formatBytes(snap.sizeBytes),
                                  ]
                                    .filter(Boolean)
                                    .join(' · ')}
                              </span>
                              {t('deleteConfirmDescription')}
                            </AlertDialogDescription>
                          </AlertDialogHeader>
                          <AlertDialogFooter>
                            <AlertDialogCancel>
                              {t('deleteConfirmCancel')}
                            </AlertDialogCancel>
                            <AlertDialogAction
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
          </div>

          <div className="settings__section">
            <h2 className="settings__section-title">
              {tRestore('uploadSectionTitle')}
            </h2>
            <p className="settings__section-description">
              {tRestore('uploadSectionDescription')}
            </p>

            <div className="settings__preview flex-wrap" role="status">
              <span className="settings__preview-label">
                {tRestore('currentFileLabel')}
              </span>
              {uploadFile ? (
                <span
                  className="settings__preview-filename break-all"
                  dir="auto"
                >
                  {uploadFile.name}
                </span>
              ) : (
                <span className="settings__preview-placeholder">
                  {tRestore('noFileSelected')}
                </span>
              )}
            </div>

            {invalidFile && (
              <p role="alert" className="text-error mb-3 text-sm">
                {t('invalidFile')}
              </p>
            )}
            <div className="settings__actions flex-wrap">
              <input
                type="file"
                ref={uploadInputRef}
                disabled={blocked}
                accept=".zip"
                className="hidden"
                onChange={(e) => {
                  setUploadFile(e.target.files?.[0] ?? null)
                }}
              />
              <Button
                variant="outline"
                disabled={blocked}
                onClick={() => uploadInputRef.current?.click()}
              >
                <FileUp className="mr-2 h-4 w-4" />
                {tRestore('uploadSelectButton')}
              </Button>

              {uploadFile && (
                <Button
                  variant="ghost"
                  disabled={blocked}
                  onClick={() => {
                    setUploadFile(null)
                    if (uploadInputRef.current)
                      uploadInputRef.current.value = ''
                  }}
                >
                  {t('clearFile')}
                </Button>
              )}
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button disabled={!uploadFile || !!invalidFile || blocked}>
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
                    <AlertDialogAction onClick={handleRestoreFromUpload}>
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
        <code className="text-interface-text block overflow-x-auto text-sm">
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
