import { Button } from '@/components/ui/button'
import { versionAssetSrc } from '@/lib/assetSrc'
import {
  ChevronLeft,
  ChevronRight,
  Download,
  GalleryHorizontal,
  Images,
  VideoOff,
} from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type {
  MediaBlockValue,
  MediaItem,
} from '../collaboration/MediaBlockSource'
import { MarkdownImage } from './MarkdownImage'
import './MediaBlockPreview.css'

type Props = {
  value: MediaBlockValue
  path?: string
  resolveAssetUrl?: (src: string) => string
}

function VideoPlayer({
  video,
  resolveAssetUrl,
}: Pick<Props, 'resolveAssetUrl'> & { video: MediaItem }) {
  const { t } = useTranslation('viewer')
  const { src, label } = video
  const url = useMemo(
    () => versionAssetSrc(resolveAssetUrl?.(src) ?? src),
    [resolveAssetUrl, src],
  )
  const [failed, setFailed] = useState<string>()
  return (
    <div data-testid="media-video" className="not-prose inkrill-player">
      {failed === url ? (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-2 rounded-xl border p-4 text-sm"
        >
          <VideoOff className="size-4" aria-hidden />
          {t('videoPreview.playbackFailed')}
        </div>
      ) : (
        <video
          key={url}
          controls
          playsInline
          preload="metadata"
          aria-label={label}
          src={url}
          onError={() => setFailed(url)}
        />
      )}
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-1 text-sm">
        <span className="text-muted-foreground min-w-0 wrap-anywhere">
          {label}
        </span>
        <a
          href={url}
          download={label}
          data-testid="media-download"
          onClick={(e) => e.stopPropagation()}
          className="inline-flex min-h-9 items-center gap-1.5 hover:underline"
        >
          <Download className="size-4" aria-hidden />
          {t('toc.downloadFile')}
        </a>
      </div>
    </div>
  )
}

function Gallery({
  images,
  resolveAssetUrl,
}: Pick<Props, 'resolveAssetUrl'> & { images: MediaItem[] }) {
  const { t } = useTranslation('editor')
  const strip = useRef<HTMLDivElement>(null)
  const [index, setIndex] = useState(0)
  const [all, setAll] = useState(false)
  const total = images.length
  const position = Math.min(index, total - 1)
  const showAll = all || total === 1
  function go(next: number) {
    const host = strip.current
    if (!host || next < 0 || next >= total) return
    host.scrollTo({ left: next * host.clientWidth })
  }
  return (
    <div
      role="group"
      aria-label={t('mediaBlock.carousel')}
      className="not-prose inkrill-gallery"
      data-testid="media-carousel"
    >
      <div
        className="inkrill-gallery-strip"
        data-testid="media-strip"
        data-all={showAll}
        ref={strip}
        dir="ltr"
        onScroll={(e) => {
          const host = e.currentTarget
          if (!showAll && host.clientWidth)
            setIndex(
              Math.max(0, Math.round(host.scrollLeft / host.clientWidth)),
            )
        }}
      >
        {images.map(({ src, label }, i) => (
          <div className="inkrill-gallery-slide" key={src + '-' + i}>
            <MarkdownImage
              src={src}
              alt={label}
              resolveAssetUrl={resolveAssetUrl}
            />
          </div>
        ))}
      </div>
      {total > 1 && (
        <div className="inkrill-gallery-controls mt-1 flex flex-wrap items-center justify-between gap-1">
          <Button
            type="button"
            variant="ghost"
            className="text-muted-foreground min-h-10 px-2 text-xs"
            data-testid="media-show-all"
            onClick={() => {
              setIndex(0)
              setAll(!all)
            }}
          >
            {all ? <GalleryHorizontal aria-hidden /> : <Images aria-hidden />}
            {t(all ? 'mediaBlock.carousel' : 'mediaBlock.showAll')}
          </Button>
          {!all && (
            <div className="flex items-center gap-1">
              <Button
                type="button"
                size="icon"
                className="size-10"
                variant="ghost"
                data-testid="media-prev"
                disabled={position === 0}
                aria-label={t('mediaBlock.previous')}
                onClick={() => go(position - 1)}
              >
                <ChevronLeft aria-hidden />
              </Button>
              <span
                className="text-muted-foreground text-xs tabular-nums"
                aria-live="polite"
                aria-atomic="true"
              >
                {position + 1} / {total}
              </span>
              <Button
                type="button"
                size="icon"
                className="size-10"
                variant="ghost"
                data-testid="media-next"
                disabled={position === total - 1}
                aria-label={t('mediaBlock.next')}
                onClick={() => go(position + 1)}
              >
                <ChevronRight aria-hidden />
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

export function MediaBlockPreview({ value, resolveAssetUrl }: Props) {
  return value.kind === 'video' ? (
    <VideoPlayer video={value.video} resolveAssetUrl={resolveAssetUrl} />
  ) : (
    <Gallery
      key={JSON.stringify(value.images)}
      images={value.images}
      resolveAssetUrl={resolveAssetUrl}
    />
  )
}
