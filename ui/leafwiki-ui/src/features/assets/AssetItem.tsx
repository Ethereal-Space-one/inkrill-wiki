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
import { useDialogsStore } from '@/stores/dialogs'
import { createHotkeyDefinition } from '@/lib/shortcuts/shortcutCatalog'
import { HotKeyDefinition, useHotKeysStore } from '@/stores/hotkeys'
import { Check, FileText, Link2, Pencil, Play, X } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type {
  AssetPickerMode,
  AssetReferences,
  ReferenceAction,
} from './AssetManager'
import { AssetPreviewTooltip } from './AssetPreviewTooltip'
import { DeleteAssetButton } from './DeleteAssetButton'

type Props = {
  pageId: string
  filename: string
  mode?: AssetPickerMode
  references?: AssetReferences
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
  references,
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

  const count = references?.count(assetPath) ?? 0
  const [selected, setSelected] = useState(0)
  const reference = references?.kind(assetPath, selected)
  function applyReference(action: ReferenceAction) {
    if (!references?.apply(assetPath, selected, action)) {
      toast.error(t('item.outdated'))
      return
    }
    useDialogsStore.getState().closeDialog()
    if (action === 'remove') toast.success(t('item.removed'))
    if (action === 'unlink') toast.success(t('item.unlinked'))
  }

  const handleDelete = async () => {
    if (references && !references.isCurrent()) {
      toast.error(t('item.outdated'))
      return false
    }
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
      className={
        references
          ? 'group asset-item flex-wrap! gap-y-1! py-2!'
          : 'group asset-item'
      }
      onDoubleClick={(event) => {
        if (
          event.target instanceof Element &&
          !event.target.closest('button,input,select,[role="alertdialog"]')
        )
          handleInsertMarkdown()
      }}
      data-testid="asset-item"
    >
      <div
        className={
          references
            ? 'flex min-w-0 flex-1 basis-40 items-center gap-2'
            : 'flex min-w-0 flex-1 items-center gap-1'
        }
      >
        {isImage ? (
          <AssetPreviewTooltip url={assetUrl} name={baseName}>
            <img
              loading="lazy"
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
          <div className="min-w-0">
            <bdi title={baseName} className="asset-item__filename block">
              {baseName}
            </bdi>
            {references && (
              <div
                data-testid="asset-reference-count"
                className="text-muted text-xs"
              >
                {count
                  ? t('item.references', { count })
                  : t(references.partial ? 'item.unknown' : 'item.unused')}
              </div>
            )}
          </div>
        )}
      </div>

      <div
        className={
          references
            ? 'asset-item__actions ml-auto max-w-full flex-wrap! gap-1!'
            : 'asset-item__actions'
        }
      >
        {mode ? (
          <>
            {mode === 'files' && reference && (
              <div className="flex flex-wrap items-center justify-end gap-1">
                {count > 1 && (
                  <select
                    aria-label={t('item.chooseReference')}
                    className="bg-surface border-surface-border h-8 rounded border text-sm"
                    value={selected}
                    onChange={(event) =>
                      setSelected(Number(event.currentTarget.value))
                    }
                  >
                    {Array.from({ length: count }, (_, i) => (
                      <option key={i} value={i}>
                        {i + 1}/{count}
                      </option>
                    ))}
                  </select>
                )}
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  data-testid="asset-locate-reference"
                  onClick={() => applyReference('locate')}
                >
                  {t('item.locate')}
                </Button>
                {reference === 'block' && (
                  <span className="text-muted-foreground text-xs">
                    {t('layoutBlocks.inBlock', { ns: 'editor' })}
                  </span>
                )}
                {reference !== 'image' && reference !== 'block' && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    data-testid="asset-unlink-reference"
                    onClick={() => applyReference('unlink')}
                  >
                    {t('item.unlink')}
                  </Button>
                )}
                {reference !== 'caption' && reference !== 'block' && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    data-testid="asset-remove-reference"
                    onClick={() => applyReference('remove')}
                  >
                    {t('item.remove')}
                  </Button>
                )}
              </div>
            )}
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
              <DeleteAssetButton
                name={baseName}
                references={count}
                partial={references?.partial}
                onDelete={handleDelete}
              />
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
