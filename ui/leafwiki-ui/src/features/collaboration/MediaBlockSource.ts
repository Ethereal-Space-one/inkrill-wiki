import {
  encodeAssetPath,
  escapeAssetLabel,
  isImageAsset,
  isVideoAsset,
} from '@/lib/assetMarkdown'

export type MediaItem = { src: string; label: string }
export type MediaBlockValue =
  | { kind: 'carousel'; images: MediaItem[] }
  | { kind: 'video'; video: MediaItem }

// Only allow page attachments. Recheck the decoded path so a hand-edited
// destination cannot turn the reader into a remote player or leave /assets/.
function safeItem(item: MediaItem, image: boolean) {
  if (!item.label.trim() || /[\p{Cc}]/u.test(item.label)) return false
  const match = /^\/?assets\/([^/]+)\/([^/]+)$/.exec(item.src)
  if (!match || /[\s?#\\()[\]<>"|]/.test(item.src)) return false
  try {
    const parts = match.slice(1).map((part) => decodeURIComponent(part))
    if (
      parts.some(
        (part) => part === '.' || part === '..' || /[/\\\p{Cc}]/u.test(part),
      )
    )
      return false
    return image ? isImageAsset(parts[1]) : isVideoAsset(parts[1])
  } catch {
    return false
  }
}

export function mediaItem(path: string, name: string, image: boolean) {
  const item = { src: encodeAssetPath(path), label: name }
  return safeItem(item, image) ? item : undefined
}

// Ordinary image/link Markdown remains useful in other readers, when
// copying a page with attachments, and in the raw source view.
export function writeMediaBlock(value: MediaBlockValue) {
  const image = value.kind === 'carousel'
  const items = image ? value.images : [value.video]
  if (!items.length || items.some((item) => !safeItem(item, image))) return
  const body = items
    .map(
      ({ src, label }) =>
        (image ? '!' : '') + '[' + escapeAssetLabel(label) + '](' + src + ')',
    )
    .join('\n\n')
  return ':::inkrill-' + value.kind + '\n' + body + '\n:::'
}

export function readMediaBlock(source: string): MediaBlockValue | undefined {
  const match = /^:::inkrill-(carousel|video)\n([\s\S]+)\n:::$/.exec(source)
  if (!match) return
  const image = match[1] === 'carousel'
  const items: MediaItem[] = []
  for (const line of match[2].split('\n\n')) {
    const item = /^(!?)\[([^\n]+)\]\(([^()\n]+)\)$/.exec(line)
    if (!item || Boolean(item[1]) !== image) return
    items.push({ label: item[2].replace(/\\(.)/g, '$1'), src: item[3] })
  }
  if (!image && items.length !== 1) return
  const value: MediaBlockValue = image
    ? { kind: 'carousel', images: items }
    : { kind: 'video', video: items[0] }
  // Never open a simplified form for content that would lose data on save.
  return writeMediaBlock(value) === source ? value : undefined
}
