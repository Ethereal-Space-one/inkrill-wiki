import { Button } from '@/components/ui/button'
import { getAssets } from '@/lib/api/assets'
import { mapApiError } from '@/lib/api/errors'
import { formatAssetMarkdown, isImageAsset } from '@/lib/assetMarkdown'
import { formatBytes } from '@/lib/config'
import { useConfigStore } from '@/stores/config'
import { UploadCloud } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { AssetItem } from './AssetItem'
import { uploadAssetWithProgress } from './uploadAssetWithProgress'

export type AssetPickerMode = 'image' | 'attachment' | 'files'

type Props = {
  pageId: string
  mode?: AssetPickerMode
  onInsert: (md: string) => boolean
  onFilenameChange?: (before: string, after: string) => void
  onAssetVersionChange?: () => void
  isRenamingRef: React.RefObject<boolean>
}

export function AssetManager({
  pageId,
  mode,
  onInsert,
  onFilenameChange,
  onAssetVersionChange,
  isRenamingRef,
}: Props) {
  const { t } = useTranslation('assets')
  const [assets, setAssets] = useState<string[]>([])
  const [loading, setLoading] = useState(true)
  const [loadFailed, setLoadFailed] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const loadRequest = useRef(0)
  const [isDragging, setIsDragging] = useState(false)
  const [isHovered, setIsHovered] = useState(false)
  const [editingFilename, setEditingFilename] = useState<string | null>(null)
  const [uploadCount, setUploadCount] = useState(0)
  const maxAssetUploadSizeBytes = useConfigStore(
    (s) => s.maxAssetUploadSizeBytes,
  )

  const handleSetEditingFilename = (filename: string | null) => {
    isRenamingRef.current = !!filename
    setEditingFilename(filename)
  }

  const loadAssets = useCallback(
    async (showLoading = false) => {
      const request = ++loadRequest.current
      if (showLoading) setLoading(true)
      try {
        const result = await getAssets(pageId)
        if (request !== loadRequest.current) return
        setLoadFailed(false)
        setAssets(result)
      } catch {
        if (request === loadRequest.current) setLoadFailed(true)
      } finally {
        if (request === loadRequest.current) setLoading(false)
      }
    },
    [pageId],
  )

  useEffect(() => {
    loadAssets(true)
    return () => {
      loadRequest.current += 1
    }
  }, [pageId, loadAssets])

  const handleUploadFile = async (file: File) => {
    if (mode === 'image' && !isImageAsset(file.name, file.type)) {
      toast.error(t('manager.imageOnly'))
      return
    }
    if (maxAssetUploadSizeBytes > 0 && file.size > maxAssetUploadSizeBytes) {
      toast.error(
        t('manager.fileTooLarge', {
          maxSize: formatBytes(maxAssetUploadSizeBytes),
        }),
      )
      return
    }

    setUploadCount((count) => count + 1)

    try {
      const result = await uploadAssetWithProgress(pageId, file)
      toast.success(t('manager.fileUploaded', { filename: file.name }))
      return { name: file.name, path: result.file }
    } catch (err) {
      console.error('Upload failed', err)
      toast.error(mapApiError(err, t('manager.uploadErrorFallback')).message)
    } finally {
      setUploadCount((count) => count - 1)
    }
  }

  const uploadFiles = async (files: File[]) => {
    const uploaded = (await Promise.all(files.map(handleUploadFile))).filter(
      (file) => file !== undefined,
    )
    if (!uploaded.length) return

    onAssetVersionChange?.()
    if (!mode || mode === 'files') {
      await loadAssets(false)
      return
    }

    const markdown = uploaded
      .map(({ path, name }) =>
        formatAssetMarkdown(path, name, mode === 'image'),
      )
      .join('')
    if (!onInsert(markdown)) {
      for (const { name: filename } of uploaded) {
        toast.info(t('manager.uploadedWithoutInsert', { filename }))
      }
      await loadAssets(false)
    }
  }

  const handleUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? [])
    if (fileInput.current) fileInput.current.value = ''
    await uploadFiles(files)
  }

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setIsDragging(false)
    await uploadFiles(Array.from(e.dataTransfer.files ?? []))
  }

  const dropzoneClassName = [
    'asset-manager__dropzone',
    isDragging
      ? 'asset-manager__dropzone--dragging'
      : isHovered
        ? 'asset-manager__dropzone--hover'
        : '',
  ]
    .filter(Boolean)
    .join(' ')

  const choices =
    mode === 'image' ? assets.filter((path) => isImageAsset(path)) : assets

  return (
    <div className="asset-manager">
      {!mode && (
        <div className="asset-manager__title">{t('manager.title')}</div>
      )}

      <div
        data-testid="asset-upload-dropzone"
        role="button"
        tabIndex={0}
        onDragOver={(e) => {
          e.preventDefault()
          setIsDragging(true)
        }}
        onDragEnter={() => setIsDragging(true)}
        onDragLeave={() => {
          setIsDragging(false)
          setIsHovered(false)
        }}
        onDrop={handleDrop}
        onMouseEnter={() => setIsHovered(true)}
        onMouseLeave={() => setIsHovered(false)}
        onClick={(e) => {
          if (e.target !== fileInput.current) fileInput.current?.click()
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            fileInput.current?.click()
          }
        }}
        className={dropzoneClassName}
      >
        <UploadCloud className="asset-manager__dropzone-icon" size={20} />
        <p className="asset-manager__dropzone-text">
          {t(
            mode && mode !== 'files'
              ? 'manager.pickerDropzone'
              : 'manager.dropzoneText',
          )}
        </p>
        {maxAssetUploadSizeBytes > 0 && (
          <p className="asset-manager__dropzone-text">
            {t('manager.maxFileSize', {
              maxSize: formatBytes(maxAssetUploadSizeBytes),
            })}
          </p>
        )}
        <input
          type="file"
          ref={fileInput}
          onChange={handleUpload}
          className="hidden"
          accept={mode === 'image' ? 'image/*' : undefined}
          multiple
        />
        {uploadCount > 0 && (
          <div role="status" className="asset-manager__dropzone-uploading">
            {t('manager.uploading', { count: uploadCount })}
          </div>
        )}
      </div>

      <div className="asset-manager__list-container max-h-[45dvh]">
        {loading ? (
          <p className="asset-manager__loading">{t('manager.loading')}</p>
        ) : loadFailed ? (
          <div
            role="alert"
            className="flex items-center justify-between gap-2 text-sm"
          >
            {t('manager.loadFailed')}
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-testid="asset-retry"
              onClick={() => void loadAssets(true)}
            >
              {t('manager.retry')}
            </Button>
          </div>
        ) : choices.length === 0 ? (
          <p className="asset-manager__empty">
            {t(mode === 'image' ? 'manager.noImages' : 'manager.empty')}
          </p>
        ) : (
          <ul className="asset-manager__list custom-scrollbar">
            {choices.map((filename) => (
              <AssetItem
                key={filename}
                filename={filename}
                mode={mode}
                editingFilename={editingFilename}
                setEditingFilename={handleSetEditingFilename}
                pageId={pageId}
                onReload={loadAssets}
                onAssetVersionChange={onAssetVersionChange}
                onInsert={(markdown) => {
                  if (!onInsert(markdown))
                    toast.error(t('manager.insertMissed'))
                }}
                onFilenameChange={onFilenameChange}
              />
            ))}
          </ul>
        )}
      </div>

      {!mode && <p className="asset-manager__tip">{t('manager.tip')}</p>}
    </div>
  )
}
