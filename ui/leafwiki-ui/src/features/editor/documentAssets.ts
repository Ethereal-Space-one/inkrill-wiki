import { uploadAssetWithProgress } from '@/features/assets/uploadAssetWithProgress'
import { mapApiError } from '@/lib/api/errors'
import { formatAssetMarkdown, isEmbeddableAsset } from '@/lib/assetMarkdown'
import { formatBytes } from '@/lib/config'
import { useConfigStore } from '@/stores/config'
import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

export function useDocumentAssetUpload(pageId: string) {
  const { t } = useTranslation('editor')
  const maxBytes = useConfigStore((s) => s.maxAssetUploadSizeBytes)

  return useCallback(
    async (file: File) => {
      if (maxBytes > 0 && file.size > maxBytes) {
        toast.error(
          t('markdownEditor.fileTooLarge', { maxSize: formatBytes(maxBytes) }),
        )
        return
      }

      try {
        const result = await uploadAssetWithProgress(pageId, file)
        return formatAssetMarkdown(
          result.file,
          file.name,
          isEmbeddableAsset(file.name, file.type),
        )
      } catch (err) {
        console.error('Upload failed', err)
        toast.error(
          mapApiError(
            err,
            t('markdownEditor.uploadErrorFallback', { filename: file.name }),
          ).message,
        )
      }
    },
    [maxBytes, pageId, t],
  )
}

export function useDocumentAssetUploadFeedback() {
  const { t } = useTranslation(['editor', 'assets'])

  return useCallback(
    (filename: string, inserted: boolean) => {
      if (inserted) {
        toast.success(t('markdownEditor.uploadedToast', { filename }))
      } else {
        toast.info(
          t('manager.uploadedWithoutInsert', { ns: 'assets', filename }),
        )
      }
    },
    [t],
  )
}

export function getClipboardFiles(
  clipboardData: Pick<DataTransfer, 'files' | 'items'> | null | undefined,
): File[] {
  if (clipboardData?.files?.length) return Array.from(clipboardData.files)

  const files: File[] = []
  for (const item of Array.from(clipboardData?.items ?? [])) {
    if (item.kind !== 'file') continue
    const file = item.getAsFile()
    if (file) files.push(file)
  }
  return files
}
