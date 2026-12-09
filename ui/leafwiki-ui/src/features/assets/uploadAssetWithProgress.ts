import { uploadAsset } from '@/lib/api/assets'
import i18next from '@/lib/i18n'
import { toast } from 'sonner'

export async function uploadAssetWithProgress(pageId: string, file: File) {
  const uploadMessage = (percent: number) =>
    i18next.t('manager.fileUploadProgress', {
      ns: 'assets',
      filename: file.name,
      percent,
    })
  const id = toast.loading(uploadMessage(0))

  try {
    return await uploadAsset(pageId, file, (percent) => {
      toast.loading(uploadMessage(percent), { id })
    })
  } finally {
    toast.dismiss(id)
  }
}
