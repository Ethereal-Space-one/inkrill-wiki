import { Button } from '@/components/ui/button'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { mapApiError } from '@/lib/api/errors'
import { withBasePath } from '@/lib/routePath'
import { useBrandingStore } from '@/stores/branding'
import {
  ImageIcon,
  Loader2,
  SaveIcon,
  TrashIcon,
  UploadIcon,
} from 'lucide-react'
import { useContext, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useSetTitle } from '../viewer/setTitle'
import { SiteNameDraftContext } from './siteNameDraftContext'

function RemoveSiteImage({
  kind,
  disabled,
  remove,
}: {
  kind: 'logo' | 'favicon'
  disabled: boolean
  remove: () => Promise<void>
}) {
  const { t } = useTranslation('branding')
  const label = t(`${kind}.deleteButton`)
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="text-destructive hover:text-destructive hover:bg-destructive/10 ml-auto h-auto min-h-10 max-w-full py-1.5 whitespace-normal"
          disabled={disabled}
        >
          <TrashIcon aria-hidden />
          {label}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent className="max-w-[min(26rem,94vw)] rounded-lg">
        <AlertDialogTitle>{label}</AlertDialogTitle>
        <AlertDialogDescription>
          {t(`${kind}.removePrompt`)}
        </AlertDialogDescription>
        <AlertDialogFooter>
          <AlertDialogCancel>
            {t('unsavedChangesDialog.cancelButton', { ns: 'common' })}
          </AlertDialogCancel>
          <AlertDialogAction
            className="bg-destructive hover:bg-destructive/90"
            disabled={disabled}
            onClick={remove}
          >
            {label}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

export default function BrandingSettings() {
  const {
    siteName,
    logoFile,
    faviconFile,
    logoVersion,
    faviconVersion,
    isLoading,
    logoExts,
    maxLogoSize,
    faviconExts,
    maxFaviconSize,
    loadBranding,
    updateBranding,
    uploadLogo,
    uploadFavicon,
    deleteLogo,
    deleteFavicon,
  } = useBrandingStore()

  const { t } = useTranslation('branding')

  useSetTitle({ title: t('pageTitle') })

  const [failure, setFailure] = useState<{
    field: 'name' | 'logo' | 'favicon'
    message: string
  }>()
  const problem = (field: 'name' | 'logo' | 'favicon') =>
    failure?.field === field && (
      <p
        role="alert"
        className="bg-error-bg text-error mt-3 rounded-xl p-3 text-sm"
      >
        {failure.message}
      </p>
    )
  const [saving, setSaving] = useState(false)
  const standalone = useState<string>()
  const [draft, setDraft] = useContext(SiteNameDraftContext) ?? standalone
  const localSiteName = draft ?? siteName
  const name = localSiteName.trim()
  const changed = localSiteName !== siteName
  const canSave = !saving && !isLoading && !!name && name !== siteName

  const logoInputRef = useRef<HTMLInputElement>(null)
  const faviconInputRef = useRef<HTMLInputElement>(null)

  useLayoutEffect(() => {
    // A save may still be in flight after a round trip between sections.
    if (!useBrandingStore.getState().isLoading) void loadBranding()
  }, [loadBranding])

  const handleLogoDelete = async () => {
    setFailure(undefined)
    try {
      await deleteLogo()
      toast.success(t('toast.logoDeleted'))
    } catch (err) {
      setFailure({
        field: 'logo',
        message: mapApiError(err, t('toast.logoDeleteFailed')).message,
      })
    }
  }

  const handleFaviconDelete = async () => {
    setFailure(undefined)
    try {
      await deleteFavicon()
      toast.success(t('toast.faviconDeleted'))
    } catch (err) {
      setFailure({
        field: 'favicon',
        message: mapApiError(err, t('toast.faviconDeleteFailed')).message,
      })
    }
  }

  const handleSave = async () => {
    if (!canSave) return
    setSaving(true)
    setFailure(undefined)
    try {
      await updateBranding({
        siteName: name,
      })
      setDraft((current) => (current === draft ? undefined : current))
      toast.success(t('toast.brandingSaved'))
    } catch (err) {
      setFailure({
        field: 'name',
        message: mapApiError(err, t('toast.brandingSaveFailed')).message,
      })
    } finally {
      setSaving(false)
    }
  }

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return

    setFailure(undefined)
    try {
      await uploadLogo(file)
      toast.success(t('toast.logoUploaded'))
    } catch (err) {
      setFailure({
        field: 'logo',
        message: mapApiError(err, t('toast.logoUploadFailed')).message,
      })
    }
  }

  const handleFaviconUpload = async (
    e: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return

    setFailure(undefined)
    try {
      await uploadFavicon(file)
      toast.success(t('toast.faviconUploaded'))
    } catch (err) {
      setFailure({
        field: 'favicon',
        message: mapApiError(err, t('toast.faviconUploadFailed')).message,
      })
    }
  }

  return (
    <>
      <div className="settings">
        <h1 className="settings__title">{t('pageTitle')}</h1>
        <form
          className="settings__section"
          onSubmit={(e) => {
            e.preventDefault()
            void handleSave()
          }}
        >
          <h2 className="settings__section-title">{t('siteName.title')}</h2>
          <p className="settings__section-description">
            {t('siteName.description')}
          </p>
          <div className="settings__field">
            <Label htmlFor="siteName">{t('siteName.label')}</Label>
            <Input
              id="siteName"
              className="mt-2"
              value={localSiteName}
              disabled={saving}
              onChange={(e) => {
                const next = e.target.value
                setDraft(next === siteName ? undefined : next)
                if (failure?.field === 'name') setFailure(undefined)
              }}
              placeholder={t('siteName.placeholder')}
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1 basis-40 text-sm">
              <span className="text-muted mr-2">
                {t(changed ? 'siteName.unsaved' : 'siteName.active')}
              </span>
              <output
                htmlFor="siteName"
                className="text-brand text-base font-semibold wrap-anywhere"
                aria-label={t('preview')}
              >
                {name || '—'}
              </output>
              {changed && (
                <p
                  className="text-muted mt-1 wrap-anywhere"
                  data-testid="branding-active-name"
                >
                  {t('siteName.active')} <bdi>{siteName}</bdi>
                </p>
              )}
            </div>
            <div className="settings__actions">
              <Button type="submit" disabled={!canSave}>
                {saving ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <SaveIcon className="mr-2 h-4 w-4" />
                )}
                {t('save')}
              </Button>
              {changed && (
                <Button
                  type="button"
                  variant="ghost"
                  disabled={saving || isLoading}
                  onClick={() => {
                    setDraft(undefined)
                    if (failure?.field === 'name') setFailure(undefined)
                  }}
                >
                  {t('siteName.discard')}
                </Button>
              )}
            </div>
          </div>
          {problem('name')}
        </form>
        <p className="settings__section-description">{t('instant')}</p>

        <div className="settings__section">
          <h2 className="settings__section-title">{t('logo.title')}</h2>
          <p className="settings__section-description">
            {t('logo.description')}
          </p>

          <div className="settings__preview flex-wrap">
            <span className="settings__preview-label">
              {t('logo.currentLabel')}
            </span>
            {logoFile ? (
              <>
                <img
                  src={`${withBasePath(`/branding/${logoFile}`)}?v=${logoVersion}`}
                  alt={t('logo.title')}
                  className="settings__preview-image max-w-full"
                />
                <RemoveSiteImage
                  kind="logo"
                  remove={handleLogoDelete}
                  disabled={isLoading || saving}
                />
              </>
            ) : (
              <span className="settings__preview-placeholder">
                {t('logo.noLogo')}
              </span>
            )}
          </div>

          {problem('logo')}
          <div className="settings__field mt-3">
            <Label className="mb-2 block" htmlFor="logo-upload">
              {t('logo.uploadLabel')}
            </Label>{' '}
            <input
              type="file"
              id="logo-upload"
              ref={logoInputRef}
              onChange={handleLogoUpload}
              accept={logoExts.map((ext) => `${ext}`).join(',')}
              className="hidden"
            />
            <Button
              variant="outline"
              onClick={() => logoInputRef.current?.click()}
              disabled={isLoading || saving}
            >
              <UploadIcon className="mr-2 h-4 w-4" />
              {t('logo.uploadButton')}
            </Button>
            <p className="settings__hint">
              {t('logo.hint', {
                exts: logoExts.map((ext) => ext.toUpperCase()).join(', '),
                size: (maxLogoSize / (1024 * 1024)).toFixed(1),
              })}
            </p>
          </div>
        </div>

        <div className="settings__section">
          <h2 className="settings__section-title">{t('favicon.title')}</h2>
          <p className="settings__section-description">
            {t('favicon.description')}
          </p>

          <div className="settings__preview flex-wrap">
            <span className="settings__preview-label">
              {t('favicon.currentLabel')}
            </span>
            {faviconFile ? (
              <>
                {' '}
                <img
                  src={`${withBasePath(`/branding/${faviconFile}`)}?v=${faviconVersion}`}
                  alt={t('favicon.title')}
                  className="settings__preview-favicon"
                />
                <RemoveSiteImage
                  kind="favicon"
                  remove={handleFaviconDelete}
                  disabled={isLoading || saving}
                />
              </>
            ) : (
              <span className="settings__preview-placeholder">
                {t('favicon.noFavicon')}
              </span>
            )}
          </div>

          {problem('favicon')}
          <div className="settings__field mt-3">
            <Label className="mb-2 block" htmlFor="favicon-upload">
              {t('favicon.uploadLabel')}
            </Label>
            <input
              type="file"
              id="favicon-upload"
              ref={faviconInputRef}
              onChange={handleFaviconUpload}
              accept={faviconExts.map((ext) => `${ext}`).join(',')}
              className="hidden"
            />
            <Button
              variant="outline"
              onClick={() => faviconInputRef.current?.click()}
              disabled={isLoading || saving}
            >
              <ImageIcon className="mr-2 h-4 w-4" />
              {t('favicon.uploadButton')}
            </Button>
            <p className="settings__hint">
              {t('favicon.hint', {
                exts: faviconExts.map((ext) => ext.toUpperCase()).join(', '),
                size: (maxFaviconSize / (1024 * 1024)).toFixed(1),
              })}
            </p>
          </div>
        </div>
      </div>
    </>
  )
}
