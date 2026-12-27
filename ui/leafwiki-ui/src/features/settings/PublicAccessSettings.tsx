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
import { Button, buttonVariants } from '@/components/ui/button'
import { mapApiError } from '@/lib/api/errors'
import { useConfigStore } from '@/stores/config'
import { Globe, Loader2, Lock } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useSetTitle } from '../viewer/setTitle'

export default function PublicAccessSettings() {
  const { t } = useTranslation('publicAccess')
  useSetTitle({ title: t('pageTitle') })

  const publicAccess = useConfigStore((s) => s.publicAccess)
  const authDisabled = useConfigStore((s) => s.authDisabled)
  const envManaged = useConfigStore((s) => s.publicAccessEnvManaged)
  const setPublicAccess = useConfigStore((s) => s.setPublicAccess)

  const [target, setTarget] = useState<boolean | null>(null)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  const apply = async (enabled: boolean) => {
    setError('')
    setSaving(true)
    try {
      await setPublicAccess(enabled)
      setTarget(null)
      toast.success(enabled ? t('enabledToast') : t('disabledToast'))
    } catch (err) {
      const { message } = mapApiError(err, t('updateError'))
      setError(message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="settings" data-testid="public-access-settings">
      <h1 className="settings__title">{t('pageTitle')}</h1>
      <div className="settings__section">
        <div className="mb-4 flex items-start gap-3">
          <div className="bg-background text-foreground grid size-11 shrink-0 place-items-center rounded-xl">
            {authDisabled || publicAccess ? (
              <Globe size={21} aria-hidden />
            ) : (
              <Lock size={21} aria-hidden />
            )}
          </div>
          <div>
            <h2 className="settings__section-title mb-1">
              {t('sectionTitle')}
            </h2>
            <p
              className="text-foreground text-sm leading-relaxed"
              role="status"
            >
              {authDisabled
                ? t('noAuth')
                : publicAccess
                  ? t('statusOn')
                  : t('statusOff')}
            </p>
          </div>
        </div>
        {!authDisabled && (
          <p className="settings__section-description border-surface-border border-t pt-4">
            {t('sectionDescription')}
          </p>
        )}
        <div className="settings__field">
          {authDisabled ? null : envManaged ? (
            <div
              className="settings__notice"
              data-testid="public-access-env-managed"
            >
              <strong>{t('envManagedTitle')}</strong>
              <span>{t('envManagedDescription')}</span>
            </div>
          ) : (
            <AlertDialog
              open={target !== null}
              onOpenChange={(open) => {
                if (saving) return
                setError('')
                setTarget(open ? !publicAccess : null)
              }}
            >
              <AlertDialogTrigger asChild>
                <Button
                  variant="outline"
                  className="h-auto max-w-full whitespace-normal"
                  data-testid={
                    publicAccess
                      ? 'public-access-disable'
                      : 'public-access-enable'
                  }
                >
                  {publicAccess ? <Lock aria-hidden /> : <Globe aria-hidden />}
                  {publicAccess ? t('disableButton') : t('enableButton')}
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>
                    {target ? t('confirmTitle') : t('disableTitle')}
                  </AlertDialogTitle>
                  <AlertDialogDescription>
                    {target ? t('confirmDescription') : t('disableDescription')}
                  </AlertDialogDescription>
                </AlertDialogHeader>
                {error && (
                  <p
                    className="bg-error-bg text-error rounded-xl p-3 text-sm"
                    role="alert"
                  >
                    {error}
                  </p>
                )}
                <AlertDialogFooter>
                  <AlertDialogCancel disabled={saving}>
                    {t('cancel')}
                  </AlertDialogCancel>
                  <AlertDialogAction
                    disabled={saving}
                    className={buttonVariants({
                      variant: 'destructive',
                      className: 'h-auto max-w-full whitespace-normal',
                    })}
                    onClick={(event) => {
                      event.preventDefault()
                      if (target !== null) void apply(target)
                    }}
                    data-testid="public-access-confirm"
                  >
                    {saving && (
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    )}
                    {target ? t('confirmAction') : t('disableButton')}
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          )}
        </div>
      </div>
    </div>
  )
}
