import { Button } from '@/components/ui/button'
import { getAssets } from '@/lib/api/assets'
import { formatAssetMarkdown, isImageAsset } from '@/lib/assetMarkdown'
import { formatBytes } from '@/lib/config'
import { useConfigStore } from '@/stores/config'
import { UploadCloud } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { AssetItem } from './AssetItem'
import {
  notifyUploaded,
  uploadAssetBatch,
  type UploadFailure,
  type UploadSummary,
} from './assetBatch'

export type AssetPickerMode = 'image' | 'attachment' | 'files'

export type ReferenceAction = 'locate' | 'unlink' | 'remove'

export type AssetReferences = {
  partial: boolean
  count: (path: string) => number
  kind: (
    path: string,
    index: number,
  ) => 'filename' | 'caption' | 'image' | 'block' | undefined
  isCurrent: () => boolean
  apply: (path: string, index: number, action: ReferenceAction) => boolean
}

type Props = {
  references?: AssetReferences
  pageId: string
  mode?: AssetPickerMode
  onInsert: (md: string) => boolean
  onFilenameChange?: (before: string, after: string) => void
  onAssetVersionChange?: () => void
  isRenamingRef: React.RefObject<boolean>
}

export function AssetManager({
  references,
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
  const [failed, setFailed] = useState<UploadFailure[]>([])
  const summary = useRef<UploadSummary | undefined>(undefined)
  const [uploadCount, setUploadCount] = useState(0)
  const [progress, setProgress] = useState(0)
  const [notice, setNotice] = useState('')
  const inserting = !!mode && mode !== 'files'
  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(''), 4000)
    return () => window.clearTimeout(timer)
  }, [notice])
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

  const uploadFiles = async (files: File[], otherFailures = failed.length) => {
    setNotice('')
    setProgress(0)
    setUploadCount((count) => count + files.length)
    const failures: UploadFailure[] = []
    const uploaded = await uploadAssetBatch(
      pageId,
      files,
      maxAssetUploadSizeBytes,
      mode === 'image',
      (failure) => failures.push(failure),
      inserting ? undefined : setProgress,
    )
    setUploadCount((count) => count - files.length)
    if (failures.length) setFailed((list) => [...list, ...failures])
    if (!uploaded.length) return

    onAssetVersionChange?.()
    let inserted = false
    // Keep the picker and its per-file retry controls open on partial failure.
    if (inserting && !failures.length && !otherFailures) {
      const markdown = uploaded
        .map(({ path, name }) =>
          formatAssetMarkdown(path, name, mode === 'image'),
        )
        .join('')
      inserted = onInsert(markdown)
    }
    summary.current = notifyUploaded(
      uploaded,
      inserting && !inserted,
      summary.current,
      // A toast obscures the first row and its destructive confirmation on
      // short screens. Keep late completions visible if the picker has closed.
      !inserting && fileInput.current?.isConnected ? setNotice : undefined,
    )
    if (!inserted) await loadAssets(false)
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
    'asset-manager__dropzone max-sm:p-2!',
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

  const uploading = uploadCount
    ? t('manager.uploading', { count: uploadCount })
    : ''
  const feedback = uploading ? `${uploading} ${progress}%` : notice

  return (
    <div className="asset-manager">
      {!inserting && (
        <span role="status" aria-atomic="true" className="sr-only">
          {uploading || notice}
        </span>
      )}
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
        {!inserting && feedback ? (
          <span
            aria-hidden="true"
            title={feedback}
            className="text-brand mb-2 h-5 max-w-full truncate text-xs font-medium"
          >
            {feedback}
          </span>
        ) : (
          <UploadCloud className="asset-manager__dropzone-icon" size={20} />
        )}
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
        {inserting && uploadCount > 0 && (
          <div role="status" className="asset-manager__dropzone-uploading">
            {uploading}
          </div>
        )}
      </div>

      {failed.map((failure, index) => (
        <div
          className="flex items-center gap-2 text-xs"
          role="alert"
          key={index}
        >
          <span className="text-error flex-1 [overflow-wrap:anywhere]">
            {failure.file.name} · {failure.message}
          </span>
          <Button
            size="sm"
            type="button"
            variant="outline"
            onClick={() => {
              setFailed((list) => list.filter((item) => item !== failure))
              if (failure.retry)
                void uploadFiles([failure.file], failed.length - 1)
            }}
          >
            {failure.retry ? t('manager.retry') : t('item.cancel')}
          </Button>
        </div>
      ))}
      {references?.partial && (
        <p className="text-muted text-xs">{t('item.partialWarning')}</p>
      )}
      <div className="asset-manager__list-container">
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
                references={references}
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
