import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { getAssets, listPageAttachments } from '@/lib/api/assets'
import { normalizeAssetSrc } from '@/lib/assetSrc'
import { IMAGE_EXTENSIONS, VIDEO_EXTENSIONS, formatBytes } from '@/lib/config'
import { useConfigStore } from '@/stores/config'
import {
  ArrowDown,
  ArrowUp,
  FileVideo,
  Images,
  Paperclip,
  Replace,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import { useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { uploadAssetBatch } from '../assets/assetBatch'
import {
  mediaItem,
  type MediaBlockValue,
  type MediaItem,
} from './MediaBlockSource'

type Props = {
  kind: MediaBlockValue['kind']
  pageId: string
  initial?: MediaBlockValue
  onApply: (value: MediaBlockValue | null) => boolean
  onClose: () => void
  onReturnFocus: () => void
  isCurrent: () => boolean
}

function FileName({ item, image }: { item: MediaItem; image: boolean }) {
  return (
    <>
      {image ? (
        <img
          className="size-10 shrink-0 rounded-md object-cover"
          loading="lazy"
          alt=""
          src={normalizeAssetSrc(item.src)}
        />
      ) : (
        <FileVideo className="size-5 shrink-0" aria-hidden />
      )}
      <span className="min-w-0 flex-1 text-start text-sm wrap-anywhere whitespace-normal">
        {item.label}
      </span>
    </>
  )
}

export function MediaBlockDialog({
  kind,
  pageId,
  initial,
  onApply,
  onClose,
  onReturnFocus,
  isCurrent,
}: Props) {
  const { t } = useTranslation('editor')
  const { t: assets } = useTranslation('assets')
  const limit = useConfigStore((s) => s.maxAssetUploadSizeBytes)
  const [items, setItems] = useState<MediaItem[]>(() =>
    initial?.kind === 'carousel'
      ? initial.images
      : initial
        ? [initial.video]
        : [],
  )
  // Moves keep the original objects. Selecting a replacement (even one
  // with the same path) creates a new object and requires a fresh lookup.
  const [originals] = useState(() => new Set(items))
  const checking = useRef(false)
  const active = useRef(true)
  useLayoutEffect(() => {
    active.current = true
    return () => {
      active.current = false
      checking.current = false
    }
  }, [])
  function close() {
    active.current = false
    checking.current = false
    onClose()
  }
  const [replace, setReplace] = useState<number>()
  const [choices, setChoices] = useState<MediaItem[]>()
  const [loading, setLoading] = useState(false)
  const [progress, setProgress] = useState<number>()
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const image = kind === 'carousel'
  const canAddMany = image && replace === undefined
  const busy = loading || progress !== undefined
  const types = image ? IMAGE_EXTENSIONS : VIDEO_EXTENSIONS
  const Icon = image ? Images : FileVideo
  const stale = t('visual.targetChanged')
  function resetChoice() {
    setError('')
    setReplace(undefined)
    setChoices(undefined)
  }
  function move(index: number, delta: number) {
    const next = items.slice()
    next.splice(index + delta, 0, ...next.splice(index, 1))
    setItems(next)
    setError('')
  }
  function pick(files: MediaItem[]) {
    if (!isCurrent()) {
      setError(stale)
      return
    }
    if (replace !== undefined) {
      setItems(items.map((item, i) => (i === replace ? files[0] : item)))
    } else if (image) setItems([...items, ...files])
    else setItems([files[0]])
    resetChoice()
  }
  async function library() {
    if (choices) {
      setChoices(undefined)
      return
    }
    if (!isCurrent()) {
      setError(stale)
      return
    }
    setError('')
    setLoading(true)
    try {
      const files = listPageAttachments(await getAssets(pageId))
      if (!active.current) return
      if (!isCurrent()) {
        setError(stale)
        return
      }
      setChoices(
        files.flatMap(({ url, name }) => mediaItem(url, name, image) ?? []),
      )
    } catch {
      setError(assets('manager.loadFailed'))
    } finally {
      setLoading(false)
    }
  }
  async function upload(files: File[]) {
    if (!files.length || busy) return
    if (!isCurrent()) {
      setError(stale)
      return
    }
    if (
      (!canAddMany && files.length > 1) ||
      files.some(
        (f) => !types.includes(f.name.split('.').pop()?.toLowerCase() ?? ''),
      )
    ) {
      setError(t('mediaBlock.supported', { types: types.join(', ') }))
      return
    }
    setProgress(0)
    setChoices(undefined)
    setError('')
    const errors: string[] = []
    try {
      const result = await uploadAssetBatch(
        pageId,
        files,
        limit,
        image,
        ({ file, message }) => errors.push(file.name + ' · ' + message),
        setProgress,
        () => active.current && isCurrent(),
      )
      if (!active.current) return
      if (!isCurrent()) {
        setError(stale)
        return
      }
      const uploaded = result.flatMap(
        ({ path, name }) => mediaItem(path, name, image) ?? [],
      )
      if (uploaded.length) pick(uploaded)
      if (uploaded.length !== result.length)
        errors.push(assets('manager.insertMissed'))
      if (errors.length) setError(errors.join('\n'))
    } finally {
      setProgress(undefined)
    }
  }
  async function commit(value: MediaBlockValue | null) {
    if (busy || checking.current) return
    if (!isCurrent()) {
      setError(stale)
      return
    }
    const additions = value ? items.filter((item) => !originals.has(item)) : []
    if (additions.length) {
      checking.current = true
      setLoading(true)
      setChoices(undefined)
      setError('')
      try {
        // The library may have changed in another tab since selection or
        // upload. Do not rely on the viewer's session attachment cache.
        const files = listPageAttachments(await getAssets(pageId))
        if (!checking.current) return
        const available = new Set(
          files.map(({ url, name }) => mediaItem(url, name, image)?.src),
        )
        const missing = additions.find((item) => !available.has(item.src))
        if (missing) {
          setError(t('mediaBlock.missing', { name: missing.label }))
          return
        }
      } catch {
        if (checking.current)
          setError(assets('manager.loadFailed') + ' ' + assets('manager.retry'))
        return
      } finally {
        checking.current = false
        setLoading(false)
      }
    }
    if (!isCurrent() || !onApply(value)) setError(stale)
    else close()
  }
  const label = t('mediaBlock.' + kind)
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close()
      }}
    >
      <DialogContent
        className="w-[calc(100%-1.5rem)] max-w-md gap-3 rounded-2xl p-4 sm:p-5"
        data-testid="media-dialog"
        onCloseAutoFocus={(e) => {
          e.preventDefault()
          onReturnFocus()
        }}
        aria-describedby={undefined}
      >
        <DialogTitle className="flex items-center gap-2 pe-7 text-base">
          <Icon className="size-4" aria-hidden />
          {label}
        </DialogTitle>
        {confirm ? (
          <p role="alert" className="text-sm">
            {t('mediaBlock.deleteHint')}
          </p>
        ) : (
          <>
            {replace !== undefined ? (
              <div className="bg-surface-alt flex min-w-0 items-center gap-2 rounded-xl border p-2">
                <span className="text-muted-foreground text-xs">
                  {t('mediaBlock.replace')}
                </span>
                <FileName item={items[replace]} image={image} />
                <Button
                  type="button"
                  size="icon"
                  className="size-9 shrink-0"
                  variant="ghost"
                  disabled={busy}
                  onClick={resetChoice}
                  aria-label={t('structured.cancel')}
                >
                  <X aria-hidden />
                </Button>
              </div>
            ) : (
              items.length > 0 && (
                <ol className="grid max-h-[36dvh] min-w-0 gap-1 overflow-y-auto overscroll-contain">
                  {items.map((item, i) => (
                    <li
                      key={item.src + '-' + i}
                      data-testid="media-item"
                      className="flex min-w-0 flex-wrap items-center gap-1 rounded-xl border p-1.5"
                    >
                      <div className="flex min-w-[min(8rem,100%)] flex-1 items-center gap-2 px-0.5">
                        <FileName item={item} image={image} />
                      </div>
                      <div className="ms-auto flex items-center">
                        {image &&
                          ([-1, 1] as const).map((delta) => {
                            const Arrow = delta < 0 ? ArrowUp : ArrowDown
                            const help = t(
                              delta < 0 ? 'mediaBlock.up' : 'mediaBlock.down',
                            )
                            return (
                              <Button
                                type="button"
                                key={delta}
                                size="icon"
                                className="size-9"
                                variant="ghost"
                                data-testid={
                                  delta < 0 ? 'media-up' : 'media-down'
                                }
                                disabled={
                                  busy ||
                                  i + delta < 0 ||
                                  i + delta >= items.length
                                }
                                aria-label={help + ' · ' + item.label}
                                title={help}
                                onClick={() => move(i, delta)}
                              >
                                <Arrow aria-hidden />
                              </Button>
                            )
                          })}
                        {image && (
                          <Button
                            type="button"
                            size="icon"
                            className="size-9"
                            variant="ghost"
                            disabled={busy}
                            data-testid="media-replace"
                            aria-label={
                              t('mediaBlock.replace') + ' · ' + item.label
                            }
                            title={t('mediaBlock.replace')}
                            onClick={() => {
                              resetChoice()
                              setReplace(i)
                            }}
                          >
                            <Replace aria-hidden />
                          </Button>
                        )}
                        <Button
                          type="button"
                          size="icon"
                          className="size-9"
                          variant="ghost"
                          disabled={busy}
                          data-testid="media-remove"
                          aria-label={
                            assets('item.remove') + ' · ' + item.label
                          }
                          title={assets('item.remove')}
                          onClick={() => {
                            resetChoice()
                            setItems(items.filter((_, j) => i !== j))
                          }}
                        >
                          <X aria-hidden />
                        </Button>
                      </div>
                    </li>
                  ))}
                </ol>
              )
            )}
            <div className="flex flex-wrap gap-2">
              <input
                type="file"
                ref={input}
                hidden
                disabled={busy}
                multiple={canAddMany}
                accept={types.map((type) => '.' + type).join(',')}
                onChange={(e) => {
                  const files = Array.from(e.target.files ?? [])
                  e.target.value = ''
                  void upload(files)
                }}
              />
              <Button
                type="button"
                variant="outline"
                className="min-h-10 flex-1"
                data-testid="media-upload"
                disabled={busy}
                onClick={() => input.current?.click()}
              >
                <Upload aria-hidden />
                {progress !== undefined
                  ? progress + '%'
                  : t(
                      !image && items.length
                        ? 'mediaBlock.replace'
                        : 'mediaBlock.upload',
                    )}
              </Button>
              <Button
                type="button"
                variant="outline"
                className="min-h-10 flex-1"
                data-testid="media-library"
                aria-expanded={!!choices}
                disabled={busy}
                onClick={() => void library()}
              >
                <Paperclip aria-hidden />
                {t('mediaBlock.library')}
              </Button>
            </div>
            {loading && (
              <p role="status" className="text-muted-foreground text-sm">
                {assets('manager.loading')}
              </p>
            )}
            {choices &&
              (choices.length ? (
                <div className="grid max-h-[30dvh] min-w-0 gap-1 overflow-y-auto overscroll-contain rounded-xl border p-1">
                  {choices.map((item) => (
                    <button
                      type="button"
                      key={item.src}
                      data-testid="media-option"
                      className="hover:bg-accent focus-visible:bg-accent flex min-h-10 min-w-0 items-center gap-3 rounded-lg p-1.5"
                      onClick={() => pick([item])}
                    >
                      <FileName item={item} image={image} />
                    </button>
                  ))}
                </div>
              ) : (
                <p role="status" className="text-muted-foreground text-sm">
                  {t('mediaBlock.empty')}
                </p>
              ))}
            <p className="text-muted-foreground text-xs leading-relaxed">
              {t('mediaBlock.keep')}{' '}
              {limit > 0 &&
                assets('manager.maxFileSize', { maxSize: formatBytes(limit) })}
            </p>
          </>
        )}
        {error && (
          <p
            role="alert"
            className="text-destructive text-sm wrap-anywhere whitespace-pre-line"
          >
            {error}
          </p>
        )}
        <div className="flex flex-wrap items-center justify-end gap-2">
          {initial && !confirm && (
            <Button
              type="button"
              size="icon"
              variant="ghost"
              className="text-destructive me-auto size-10"
              data-testid="structured-delete"
              disabled={busy}
              aria-label={t('structured.remove')}
              title={t('structured.remove')}
              onClick={() => {
                setConfirm(true)
                resetChoice()
              }}
            >
              <Trash2 aria-hidden />
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            className="min-h-10"
            data-testid="structured-cancel"
            onClick={() => (confirm ? setConfirm(false) : close())}
          >
            {t('structured.cancel')}
          </Button>
          {confirm ? (
            <Button
              type="button"
              variant="destructive"
              data-testid="structured-confirm-delete"
              className="min-h-10"
              onClick={() => commit(null)}
            >
              {t('structured.confirm')}
            </Button>
          ) : (
            <Button
              type="button"
              className="min-h-10"
              data-testid="structured-apply"
              disabled={!items.length || busy || replace !== undefined}
              onClick={() =>
                commit(
                  image
                    ? { kind: 'carousel', images: items }
                    : { kind: 'video', video: items[0] },
                )
              }
            >
              {t(initial ? 'structured.save' : 'structured.insert')}
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
