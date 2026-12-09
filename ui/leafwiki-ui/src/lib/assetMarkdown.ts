import {
  IMAGE_EXTENSIONS,
  PDF_EXTENSIONS,
  VIDEO_EXTENSIONS,
} from '@/lib/config'

export function assetExtension(filename: string) {
  return filename.split('.').pop()?.toLowerCase() ?? ''
}

export function isImageAsset(filename: string, mimeType = '') {
  return (
    mimeType.startsWith('image/') ||
    IMAGE_EXTENSIONS.includes(assetExtension(filename))
  )
}

export function isVideoAsset(filename: string) {
  return VIDEO_EXTENSIONS.includes(assetExtension(filename))
}

export function isEmbeddableAsset(filename: string, mimeType = '') {
  return (
    isImageAsset(filename, mimeType) ||
    mimeType === 'application/pdf' ||
    PDF_EXTENSIONS.includes(assetExtension(filename))
  )
}

// Asset APIs return literal disk paths. Delimiters in a filename belong to
// the asset path, including any percent signs in imported filenames.
export function encodeAssetPath(path: string) {
  return path.replace(/[%?#()[\]<>&"|\\\p{White_Space}\p{Cc}]/gu, (char) => {
    if (char === '(') return '%28'
    if (char === ')') return '%29'
    return encodeURIComponent(char)
  })
}

export function escapeAssetLabel(label: string) {
  return label.replace(/[\r\n]/g, ' ').replace(/[[\]\\*_~`<>&|]/g, '\\$&')
}

export function formatAssetMarkdown(
  path: string,
  label: string,
  embed: boolean,
) {
  return `${embed ? '!' : ''}[${escapeAssetLabel(label)}](${encodeAssetPath(path)})\n`
}
