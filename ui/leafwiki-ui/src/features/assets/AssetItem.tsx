import { Button } from '@/components/ui/button'
import { deleteAsset, renameAsset } from '@/lib/api/assets'
import { mapApiError } from '@/lib/api/errors'
import {
  assetExtension,
  encodeAssetPath,
  formatAssetMarkdown,
  isImageAsset,
} from '@/lib/assetMarkdown'
import {
  AUDIO_EXTENSIONS,
  PDF_EXTENSIONS,
  VIDEO_EXTENSIONS,
} from '@/lib/config'
import { withBasePath } from '@/lib/routePath'
import { createHotkeyDefinition } from '@/lib/shortcuts/shortcutCatalog'
import { HotKeyDefinition, useHotKeysStore } from '@/stores/hotkeys'
import { Check, FileText, Link2, Pencil, Play, X } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { AssetPickerMode } from './AssetManager'
import { AssetPreviewTooltip } from './AssetPreviewTooltip'
import { DeleteAssetButton } from './DeleteAssetButton'

type Props = {
  pageId: string
  filename: string
  mode?: AssetPickerMode
  editingFilename: string | null
  setEditingFilename: (filename: string | null) => void
  onAssetVersionChange?: () => void
  onReload: () => void
  onInsert: (md: string) => void
  onFilenameChange?: (before: string, after: string) => void
}

export function AssetItem({
  pageId,
  filename,
  mode,
  editingFilename,
  setEditingFilename,
  onReload,
  onInsert,
  onFilenameChange,
  onAssetVersionChange,
}: Props) {
  const { t } = useTranslation('assets')
  const assetPath = filename.startsWith('/assets/')
    ? filename
    : filename.startsWith('assets/')
      ? `/${filename}`
      : `/assets/${filename}`
  const assetUrl = withBasePath(encodeAssetPath(assetPath))
  const ext = assetExtension(filename)
  const isImage = isImageAsset(filename)
  const isAudio = AUDIO_EXTENSIONS.includes(ext)
  const isVideo = VIDEO_EXTENSIONS.includes(ext)
  const isPdf = PDF_EXTENSIONS.includes(ext)
  const isPlayableMedia = isAudio || isVideo
  const isEmbeddable = isImage || isPdf
  const baseName = filename.split('/').pop() ?? filename
  const suffixAt = baseName.lastIndexOf('.')
  const stem = suffixAt > 0 ? baseName.slice(0, suffixAt) : baseName
  const suffix = baseName.slice(stem.length)
  const isEditing = editingFilename === filename
  const registerHotkey = useHotKeysStore((s) => s.registerHotkey)
  const unregisterHotkey = useHotKeysStore((s) => s.unregisterHotkey)

  const [newName, setNewName] = useState(stem)

  const handleRename = useCallback(async () => {
    try {
      if (!newName.trim()) return
      const newFilename = newName.trim() + suffix
      if (newFilename === baseName) {
        setEditingFilename(null)
        return
      }

      await renameAsset(pageId, baseName, newFilename)
      setEditingFilename(null)
      toast.success(t('item.renameSuccess'))
      onFilenameChange?.(baseName, newFilename)
      onAssetVersionChange?.()
      onReload()
    } catch (err: unknown) {
      toast.error(mapApiError(err, t('item.renameErrorFallback')).message)
    }
  }, [
    pageId,
    baseName,
    newName,
    suffix,
    onReload,
    onFilenameChange,
    onAssetVersionChange,
    setEditingFilename,
    t,
  ])

  const handleDelete = async () => {
    try {
      await deleteAsset(pageId, baseName)
      toast.success(t('item.deleteSuccess'))
      onReload()
      onAssetVersionChange?.()
      return true
    } catch (err) {
      toast.error(mapApiError(err, t('item.deleteErrorFallback')).message)
      return false
    }
  }

  const handleInsertMarkdown = () => {
    if (isEditing) return
    const embed = mode === 'image' || (!mode && isEmbeddable)
    onInsert(formatAssetMarkdown(filename, baseName, embed))
  }

  const handleInsertLink = () => {
    if (isEditing) return
    onInsert(formatAssetMarkdown(filename, baseName, false))
  }

  const handleInsertPlayer = () => {
    if (isEditing || !isPlayableMedia) return
    const url = encodeAssetPath(filename)
    onInsert(
      isAudio
        ? `<audio controls src="${url}"></audio>\n`
        : `<video controls preload="metadata" src="${url}"></video>\n`,
    )
  }

  // hotkeys for rename
  useEffect(() => {
    if (!isEditing) return

    const enterHotkey: HotKeyDefinition = createHotkeyDefinition(
      'asset.rename.confirm',
      handleRename,
    )

    const escapeHotkey: HotKeyDefinition = createHotkeyDefinition(
      'asset.rename.cancel',
      () => {
        setEditingFilename(null)
        setNewName(stem)
      },
    )
    registerHotkey(enterHotkey)
    registerHotkey(escapeHotkey)

    return () => {
      unregisterHotkey(enterHotkey)
      unregisterHotkey(escapeHotkey)
    }
  }, [
    isEditing,
    stem,
    registerHotkey,
    unregisterHotkey,
    handleRename,
    setEditingFilename,
  ])

  return (
    <li
      className="group asset-item"
      onDoubleClick={(event) => {
        if (
          event.target instanceof Element &&
          !event.target.closest('button,input,[role="alertdialog"]')
        )
          handleInsertMarkdown()
      }}
      data-testid="asset-item"
    >
      <div className="flex min-w-0 flex-1 items-center gap-1">
        {isImage ? (
          <AssetPreviewTooltip url={assetUrl} name={baseName}>
            <img
              src={assetUrl}
              alt={baseName}
              className="asset-item__preview-image"
            />
          </AssetPreviewTooltip>
        ) : (
          <AssetPreviewTooltip url={assetUrl} name={baseName}>
            <div className="asset-item__preview-file">
              <FileText size={18} />
            </div>
          </AssetPreviewTooltip>
        )}

        {isEditing ? (
          <input
            autoFocus
            data-allow-hotkeys="Enter"
            aria-label={t('item.rename')}
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            className="asset-item__filename--editing-input"
          />
        ) : (
          <span title={baseName} className="asset-item__filename">
            {baseName}
          </span>
        )}
      </div>

      <div className="asset-item__actions">
        {mode ? (
          <>
            <Button
              variant="outline"
              size="sm"
              onClick={handleInsertMarkdown}
              data-testid="asset-insert-default-button"
            >
              {t(
                mode === 'image' ? 'item.insertImage' : 'item.insertAttachment',
              )}
            </Button>
            {mode === 'files' && (
              <DeleteAssetButton name={baseName} onDelete={handleDelete} />
            )}
          </>
        ) : isEditing ? (
          <>
            <Button
              variant="outline"
              size="icon"
              className="asset-item__action-button asset-item__action-button--save"
              disabled={!newName.trim()}
              onClick={handleRename}
              title={t('item.save')}
            >
              <Check size={16} />
            </Button>
            <Button
              variant="outline"
              size="icon"
              className="asset-item__action-button asset-item__action-button--cancel"
              onClick={() => {
                setEditingFilename(null)
                setNewName(stem)
              }}
              title={t('item.cancel')}
            >
              <X size={16} />
            </Button>
          </>
        ) : (
          <>
            {isEmbeddable && (
              <Button
                variant="outline"
                size="icon"
                className="asset-item__action-button"
                onClick={(e) => {
                  e.stopPropagation()
                  handleInsertLink()
                }}
                title={
                  isImage ? t('item.insertImageLink') : t('item.insertPdfLink')
                }
                data-testid="asset-insert-link-button"
              >
                <Link2 size={16} />
              </Button>
            )}
            {isPlayableMedia && (
              <Button
                variant="outline"
                size="icon"
                className="asset-item__action-button"
                onClick={(e) => {
                  e.stopPropagation()
                  handleInsertPlayer()
                }}
                title={
                  isAudio
                    ? t('item.insertAudioPlayer')
                    : t('item.insertVideoPlayer')
                }
                data-testid="asset-insert-player-button"
              >
                <Play size={16} />
              </Button>
            )}
            <Button
              variant="outline"
              size="icon"
              className="asset-item__action-button"
              onClick={(e) => {
                e.stopPropagation()
                handleInsertMarkdown()
              }}
              title={
                isImage
                  ? t('item.insertImage')
                  : isPdf
                    ? t('item.insertPdf')
                    : t('item.insertLink')
              }
              data-testid="asset-insert-default-button"
            >
              <FileText size={16} />
            </Button>
            <Button
              variant="outline"
              size="icon"
              className="asset-item__action-button"
              onClick={(e) => {
                e.stopPropagation()
                setNewName(stem)
                setEditingFilename(filename)
              }}
              title={t('item.rename')}
            >
              <Pencil size={16} />
            </Button>
            <DeleteAssetButton name={baseName} onDelete={handleDelete} />
          </>
        )}
      </div>
    </li>
  )
}
