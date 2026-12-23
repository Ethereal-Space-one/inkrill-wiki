import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { DIALOG_VIDEO_PREVIEW } from '@/lib/registries'
import { useDialogsStore } from '@/stores/dialogs'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { usePreviewFocus } from './usePreviewFocus'

type Props = { src: string; filename: string }

export function VideoPreviewDialog({ src, filename }: Props) {
  const { t } = useTranslation('viewer')
  const focus = usePreviewFocus()
  const open = useDialogsStore((s) => s.dialogType === DIALOG_VIDEO_PREVIEW)
  const closeDialog = useDialogsStore((s) => s.closeDialog)
  const [failedSrc, setFailedSrc] = useState<string>()

  return (
    <Dialog open={open} onOpenChange={(isOpen) => !isOpen && closeDialog()}>
      <DialogContent
        {...focus}
        className="max-h-[95dvh] w-[95vw] overflow-y-auto [overflow-wrap:anywhere] sm:max-w-4xl"
      >
        <DialogHeader>
          <DialogTitle className="pr-6 break-words">{filename}</DialogTitle>
          <DialogDescription className="sr-only">
            {t('videoPreview.title')}
          </DialogDescription>
        </DialogHeader>
        {failedSrc === src ? (
          <p role="alert">{t('videoPreview.playbackFailed')}</p>
        ) : (
          <video
            controls
            playsInline
            preload="metadata"
            src={src}
            className="max-h-[70vh] w-full rounded-md bg-black"
            onError={() => setFailedSrc(src)}
          />
        )}
        <a
          href={src}
          download={filename}
          className="text-brand w-fit text-sm hover:underline"
        >
          {t('toc.downloadFile')}
        </a>
      </DialogContent>
    </Dialog>
  )
}
