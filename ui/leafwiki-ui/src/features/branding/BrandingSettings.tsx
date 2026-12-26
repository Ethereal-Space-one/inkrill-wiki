import { Button } from '@/components/ui/button'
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
import { useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useSetTitle } from '../viewer/setTitle'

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
  const [draft, setDraft] = useState<string>()
  const localSiteName = draft ?? siteName
  const name = localSiteName.trim()
  const canSave = !saving && !isLoading && !!name && name !== siteName

  const logoInputRef = useRef<HTMLInputElement>(null)
  const faviconInputRef = useRef<HTMLInputElement>(null)

  useLayoutEffect(() => {
    loadBranding()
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
      setDraft(undefined)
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
              onChange={(e) => setDraft(e.target.value)}
              placeholder={t('siteName.placeholder')}
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <output
              htmlFor="siteName"
              className="text-brand min-w-0 flex-1 basis-40 text-base font-semibold break-words"
              aria-label={t('preview')}
            >
              {name || '—'}
            </output>
            <div className="settings__actions">
              <Button type="submit" disabled={!canSave}>
                {saving ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <SaveIcon className="mr-2 h-4 w-4" />
                )}
                {t('save')}
              </Button>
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
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-destructive hover:text-destructive hover:bg-destructive/10 ml-auto h-auto min-h-10 max-w-full py-1.5 whitespace-normal"
                  onClick={handleLogoDelete}
                  disabled={isLoading || saving}
                >
                  <TrashIcon aria-hidden />
                  {t('logo.deleteButton')}
                </Button>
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
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-destructive hover:text-destructive hover:bg-destructive/10 ml-auto h-auto min-h-10 max-w-full py-1.5 whitespace-normal"
                  onClick={handleFaviconDelete}
                  disabled={isLoading || saving}
                >
                  <TrashIcon aria-hidden />
                  {t('favicon.deleteButton')}
                </Button>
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
