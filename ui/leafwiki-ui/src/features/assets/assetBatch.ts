import { uploadAsset } from '@/lib/api/assets'
import { mapApiError } from '@/lib/api/errors'
import { isImageAsset } from '@/lib/assetMarkdown'
import { formatBytes } from '@/lib/config'
import i18n from '@/lib/i18n'
import { toast } from 'sonner'
import { uploadAssetWithProgress } from './uploadAssetWithProgress'

export type UploadedFile = { name: string; path: string; file: File }
export type UploadFailure = { file: File; message: string; retry: boolean }
export type UploadSummary = {
  time: number
  count: number
  id?: string | number
}
const t = i18n.getFixedT(null, 'assets')

// Process in order. This also gives repeated screenshot names deterministic
// suffixes. A paste at the same cursor may join the queue during an upload.
export async function uploadAssetBatch(
  pageId: string,
  files: File[],
  limit: number,
  imagesOnly: boolean,
  failed: (failure: UploadFailure) => void,
  onProgress?: (percent: number) => void,
  canContinue?: () => boolean,
) {
  const uploaded: UploadedFile[] = []
  let progress: string | number | undefined
  try {
    for (const [i, file] of files.entries()) {
      // A modal may close or lose its editing session during the previous request.
      if (canContinue && !canContinue()) break
      if (imagesOnly && !isImageAsset(file.name, file.type)) {
        failed({ file, message: t('manager.imageOnly'), retry: false })
        continue
      }
      if (limit > 0 && file.size > limit) {
        failed({
          file,
          message: t('manager.fileTooLarge', { maxSize: formatBytes(limit) }),
          retry: false,
        })
        continue
      }
      try {
        if (files.length > 1 && !onProgress) {
          progress = toast.loading(
            t('manager.batchProgress', { current: i + 1, total: files.length }),
            { id: progress },
          )
        }
        const result = onProgress
          ? await uploadAsset(pageId, file, (percent) =>
              onProgress(Math.floor((100 * i + percent) / files.length)),
            )
          : files.length > 1
            ? await uploadAsset(pageId, file)
            : await uploadAssetWithProgress(pageId, file)
        uploaded.push({
          file,
          path: result.file,
          name: result.file.split('/').pop() || file.name,
        })
      } catch (err) {
        failed({
          file,
          message: mapApiError(err, t('manager.uploadErrorFallback')).message,
          retry: true,
        })
      }
    }
  } finally {
    if (progress !== undefined) toast.dismiss(progress)
  }
  return uploaded
}

export function notifyUploaded(
  uploaded: UploadedFile[],
  missed: boolean,
  last?: UploadSummary,
  announce?: (message: string) => void,
) {
  if (!uploaded.length) return last
  const filename = uploaded[0].name
  if (missed) {
    toast.info(
      uploaded.length === 1
        ? t('manager.uploadedWithoutInsert', { filename })
        : t('manager.batchNotInserted', { count: uploaded.length }),
    )
    return
  }
  const time = Date.now()
  const recent = last && time - last.time < 3500 ? last : undefined
  const count = uploaded.length + (recent?.count ?? 0)
  const message =
    count === 1
      ? t('manager.fileUploaded', { filename })
      : t('manager.batchUploaded', { count })
  if (announce) {
    announce(message)
    return { time, count }
  }
  const id =
    recent?.id !== undefined
      ? toast.success(message, { id: recent.id })
      : toast.success(message)
  return { time, count, id }
}
