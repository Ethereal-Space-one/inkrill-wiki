import { resolveWikiLinkPath, toWikiLookupPath } from '@/lib/wikiPath'
import { useTreeStore } from '@/stores/tree'

function inlinePageId(href: string, source: string) {
  const tree = useTreeStore.getState()
  if (href.startsWith('[[') && href.endsWith(']]')) {
    const title = href.slice(2, -2).split('|')[0].trim()
    const pages = tree.getPagesByTitle(title)
    if (pages.length === 1) return pages[0].id
    if (pages.length > 1 || !title.includes('/')) return
    href = '/' + title.replace(/^\/+/, '')
  }
  if (!href || /^(?:[a-z][\w+.-]*:|\/\/|#|\?|\/?assets\/)/i.test(href)) return
  const path = resolveWikiLinkPath(source, href)
  return tree.getPageByPath(toWikiLookupPath(path))?.id
}

// Titles and link captions are not unique. If the source changed, or the
// reference is ambiguous, leave the reader on the source page without a jump.
export function findReference(
  root: HTMLElement,
  source: string,
  targetId: string,
) {
  for (const link of root.querySelectorAll<HTMLElement>(
    'a[data-page-link-id], .live-editor [data-inline-link]',
  )) {
    const id =
      link.dataset.pageLinkId ??
      inlinePageId(link.dataset.inlineLink ?? '', source)
    if (id !== targetId) continue
    const range = document.createRange()
    range.selectNodeContents(link)
    return range
  }
  return null
}

// Match the indexed destination, never a repeated link caption. A stale
// entry must not send an editor to a different link or an invisible editor.
export function findMissingReference(root: HTMLElement, target: string) {
  for (const link of root.querySelectorAll<HTMLElement>('[data-broken-link]')) {
    if (link.closest('[hidden]')) continue
    const dest = link.dataset.brokenLink
    if (dest !== target) continue
    const range = document.createRange()
    range.selectNodeContents(link)
    return range
  }
  return null
}
