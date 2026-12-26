import {
  AlertDialog,
  AlertDialogTrigger,
  AlertDialogContent,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
  AlertDialogAction,
} from '@/components/ui/alert-dialog'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { UserRoleBadge } from '@/features/users/UserRoleBadge'
import type { User } from '@/lib/api/users'
import { avatarUrl, checkAvatar } from '@/lib/api/avatar'
import { mapApiError } from '@/lib/api/errors'
import { formatBytes } from '@/lib/config'
import { useAvatarStore } from '@/stores/avatar'
import { useConfigStore } from '@/stores/config'
import { useSessionStore } from '@/stores/session'
import { TrashIcon, UploadIcon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

function AvatarPreview({
  src,
  user,
  children,
}: React.PropsWithChildren<{
  src: string
  user: Pick<User, 'username' | 'role'>
}>) {
  const { t } = useTranslation('settings')
  const [attempt, setAttempt] = useState(0)
  const [preview, setPreview] = useState('idle')
  const [check, setCheck] = useState<Awaited<ReturnType<typeof checkAvatar>>>()

  useEffect(() => {
    if (preview !== 'error') return
    const controller = new AbortController()
    void checkAvatar(src, controller.signal).then((result) => {
      if (!controller.signal.aborted) setCheck(result)
    })
    return () => controller.abort()
  }, [src, preview])

  return (
    <>
      <div className="flex min-w-0 flex-[1_1_14rem] items-center gap-4">
        <Avatar key={attempt} className="size-14 sm:size-16">
          <AvatarImage
            src={src}
            alt={user.username}
            className="object-cover"
            onLoadingStatusChange={setPreview}
          />
          <AvatarFallback className="bg-primary text-primary-foreground text-2xl font-medium">
            {Array.from(user.username)[0]?.toUpperCase()}
          </AvatarFallback>
        </Avatar>
        <div className="min-w-0 space-y-1">
          <div className="text-foreground text-xl font-semibold wrap-anywhere">
            {user.username}
          </div>
          <UserRoleBadge role={user.role} />
        </div>
      </div>
      {(preview === 'loaded' || check === 'present') && children}
      {check === 'unknown' && (
        <Button
          type="button"
          variant="outline"
          className="h-auto max-w-full whitespace-normal"
          onClick={() => {
            setPreview('idle')
            setCheck(undefined)
            setAttempt((current) => current + 1)
          }}
        >
          {t('account.avatar.retryCheck')}
        </Button>
      )}
    </>
  )
}

export function AvatarPanel() {
  const { t } = useTranslation('settings')
  const user = useSessionStore((s) => s.user)
  const { avatarVersion, isLoading, uploadAvatar, deleteAvatar } =
    useAvatarStore()
  const maxAvatarUploadSizeBytes = useConfigStore(
    (s) => s.maxAvatarUploadSizeBytes,
  )
  const avatarAllowedExts = useConfigStore((s) => s.avatarAllowedExts)

  const fileInputRef = useRef<HTMLInputElement>(null)

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return

    try {
      await uploadAvatar(file)
      toast.success(t('account.avatar.uploadSuccess'))
    } catch (err) {
      toast.error(mapApiError(err, t('account.avatar.uploadFailed')).message)
    }
  }

  const handleDelete = async () => {
    try {
      await deleteAvatar()
      toast.success(t('account.avatar.deleteSuccess'))
    } catch (err) {
      toast.error(mapApiError(err, t('account.avatar.deleteFailed')).message)
    }
  }

  if (!user) return null
  const src = avatarUrl(user.id, avatarVersion)

  return (
    <div data-testid="account-avatar-panel">
      <div className="flex flex-wrap items-center gap-3">
        <AvatarPreview key={src} src={src} user={user}>
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                className="h-auto min-h-9 max-w-full py-1.5 whitespace-normal sm:min-h-8"
                disabled={isLoading}
              >
                <TrashIcon aria-hidden />
                {t('account.avatar.deleteButton')}
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent className="max-w-[min(26rem,94vw)] rounded-lg">
              <AlertDialogTitle>
                {t('account.avatar.deleteButton')}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {t('account.avatar.removePrompt')}
              </AlertDialogDescription>
              <AlertDialogFooter>
                <AlertDialogCancel>
                  {t('unsavedChangesDialog.cancelButton', { ns: 'common' })}
                </AlertDialogCancel>
                <AlertDialogAction
                  onClick={handleDelete}
                  className="bg-destructive hover:bg-destructive/90"
                >
                  {t('account.avatar.deleteButton')}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </AvatarPreview>
        <input
          type="file"
          ref={fileInputRef}
          onChange={handleUpload}
          accept={avatarAllowedExts.join(',')}
          className="hidden"
          data-testid="account-avatar-file-input"
        />
        <Button
          variant="outline"
          className="h-auto min-h-9 max-w-full whitespace-normal"
          onClick={() => fileInputRef.current?.click()}
          disabled={isLoading}
        >
          <UploadIcon aria-hidden className="size-4" />
          {t('account.avatar.uploadButton')}
        </Button>
      </div>
      <p className="settings__hint mt-3">
        {t('account.avatar.hint', {
          exts: avatarAllowedExts
            .map((ext) => ext.replace('.', '').toUpperCase())
            .join(', '),
          size: formatBytes(maxAvatarUploadSizeBytes),
        })}
      </p>
    </div>
  )
}
