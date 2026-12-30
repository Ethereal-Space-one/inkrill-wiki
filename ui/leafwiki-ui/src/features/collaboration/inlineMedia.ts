import { versionAssetSrc } from '@/lib/assetSrc'
import { DIALOG_IMAGE_PREVIEW } from '@/lib/registries'
import { stripBasePath, withBasePath } from '@/lib/routePath'
import i18n from '@/lib/i18n'
import {
  pageLinkTarget,
  toWikiLookupPath,
  resolveWikiLinkPath,
} from '@/lib/wikiPath'
import { useDialogsStore } from '@/stores/dialogs'
import { useTreeStore } from '@/stores/tree'
import { fromMarkdown } from 'mdast-util-from-markdown'
import { gfmFromMarkdown } from 'mdast-util-gfm'
import { gfm } from 'micromark-extension-gfm'
import type { Node } from 'prosemirror-model'
import { Decoration, type NodeViewConstructor } from 'prosemirror-view'
import { visit } from 'unist-util-visit'
import { imageWidth } from '../editor/visual/model/schema'
import { safeVisualUrl } from '../editor/visual/visualInput'
import { isPdfSrc } from '../preview/previewHelpers'
import { tokenAttributes } from './inlineTokenSyntax'

const protocols = ['http:', 'https:']

export const inlineImage: NodeViewConstructor = ({ attrs }, view) => {
  const doc = view.dom.ownerDocument
  const src = attrs.src.trim()
  const safe = safeVisualUrl(src, protocols) && !src.includes('\\')
  if (!safe || isPdfSrc(src)) {
    const dom = doc.createElement('span')
    dom.textContent = attrs.alt || src.split('/').pop()
    if (safe) dom.dataset.inlineLink = src
    return { dom }
  }
  const dom = doc.createElement('img')
  dom.src = versionAssetSrc(src)
  dom.alt = attrs.alt
  if (attrs.title) dom.title = attrs.title
  dom.draggable = false
  dom.style.width = imageWidth(attrs.width ?? '') ?? ''
  return { dom }
}

type Target = { from: number; to: number; href: string }
const cached = new WeakMap<Node, Target[]>()

// Bare URLs and Wiki titles stay editable as plain text. Keep decorations
// outside the document and reuse the GFM parser only on changed text runs.
function plainLinks(node: Node) {
  const existing = cached.get(node)
  if (existing) return existing
  const text = node.text!
  const targets: Target[] = []
  for (const match of text.matchAll(
    /\[\[(\S[^\]|#\n]*?)(?:\|[^\]\n]+?)?\]\]/g,
  )) {
    targets.push({
      from: match.index,
      to: match.index + match[0].length,
      href: match[0],
    })
  }
  if (/(?:https?:\/\/|www\.|@)/i.test(text)) {
    const root = fromMarkdown(text, {
      extensions: [gfm()],
      mdastExtensions: [gfmFromMarkdown()],
    })
    visit(root, 'link', (link) => {
      const from = link.position?.start.offset
      const to = link.position?.end.offset
      if (
        from === undefined ||
        to === undefined ||
        from !== link.children[0]?.position?.start.offset ||
        targets.some((x) => x.from < to && x.to > from)
      )
        return
      targets.push({ from, to, href: link.url })
    })
  }
  cached.set(node, targets)
  return targets
}

function linkAttributes(href: string, source: string) {
  const attrs: Record<string, string> = { 'data-inline-link': href }
  const wiki = href.startsWith('[[') && href.endsWith(']]')
  const destination = wiki ? wikiHref(href) : href
  const tree = useTreeStore.getState()
  if (!tree.tree && !Object.keys(tree.byPath).length) return attrs
  let missing: string | null = null
  if (destination.startsWith('wikilink-notfound:') && wiki) {
    missing = 'wikilink:' + href.slice(2, -2).split('|')[0].trim()
  } else {
    const path = pageLinkTarget(source, destination)
    if (path && !tree.getPageByPath(toWikiLookupPath(path))) missing = path
  }
  if (missing) {
    attrs['data-broken-link'] = missing
    attrs.title = i18n.t('missingTarget', {
      ns: 'brokenLinks',
      target: missing.replace(/^wikilink:/, ''),
    })
  }
  return attrs
}

export function inlineLinks(
  doc: Node,
  source = stripBasePath(location.pathname) ?? location.pathname,
) {
  const decorations: Decoration[] = []
  doc.descendants((node, pos, parent) => {
    if (parent?.type.spec.code || !node.isInline) return
    const { link, code } = node.type.schema.marks
    const explicit = link.isInSet(node.marks)
    if (explicit) {
      const href = explicit.attrs.href
      if (safeVisualUrl(href, [...protocols, 'mailto:']))
        decorations.push(
          Decoration.inline(
            pos,
            pos + node.nodeSize,
            (!explicit.attrs.title && tokenAttributes(href)) ||
              linkAttributes(href, source),
          ),
        )
    } else if (node.isText && !code.isInSet(node.marks)) {
      for (const { from, to, href } of plainLinks(node)) {
        decorations.push(
          Decoration.inline(pos + from, pos + to, linkAttributes(href, source)),
        )
      }
    }
  })
  return decorations
}

function wikiHref(source: string) {
  const title = source.slice(2, -2).split('|')[0].trim()
  const matches = useTreeStore.getState().getPagesByTitle(title)
  if (matches.length === 1) return '/' + matches[0].path
  if (!matches.length && title.includes('/'))
    return '/' + title.replace(/^\/+/, '')
  return (
    (matches.length ? 'wikilink-ambiguous:' : 'wikilink-notfound:') +
    encodeURIComponent(title)
  )
}

// The reader owns in-app navigation, broken links and disambiguation. A
// modified click must compute the same destination for a native new tab.
export function inlineDestination(source: string) {
  if (source.startsWith('[[') && source.endsWith(']]')) {
    source = wikiHref(source)
    if (source.startsWith('wikilink-')) return { href: source }
  }
  const href = source.trim()
  if (href.includes('\\') || !safeVisualUrl(href, [...protocols, 'mailto:']))
    return
  if (/^(https?:|mailto:|\/\/|#)/i.test(href)) {
    return { href, tab: new URL(href, window.location.href).href }
  }
  const path = stripBasePath(location.pathname) ?? location.pathname
  const dest = href.startsWith('assets/') ? '/' + href : href
  const route = resolveWikiLinkPath(path, dest)
  const { search, hash } = new URL(href, location.href)
  const tab = withBasePath(route) + search + hash
  if (new URL(tab, location.href).origin !== location.origin) return
  return { href, tab }
}

export function clickInlineMedia(
  event: MouseEvent,
  show: (href: string, anchor: HTMLElement) => void,
) {
  const target = event.target
  if (
    !(target instanceof Element) ||
    event.defaultPrevented ||
    event.button !== 0 ||
    event.altKey
  )
    return false
  const modified = event.ctrlKey || event.metaKey || event.shiftKey
  const anchor = target.closest<HTMLElement>('[data-inline-link]')
  if (anchor?.dataset.inlineLink) {
    const link = inlineDestination(anchor.dataset.inlineLink)
    if (!link) return false
    event.preventDefault()
    if (modified && link.tab)
      window.open(link.tab, '_blank', 'noopener,noreferrer')
    else show(link.href, anchor)
    return true
  }
  if (
    target instanceof HTMLImageElement &&
    safeVisualUrl(target.src, protocols)
  ) {
    event.preventDefault()
    if (modified) window.open(target.src, '_blank', 'noopener,noreferrer')
    else
      useDialogsStore
        .getState()
        .openDialog(DIALOG_IMAGE_PREVIEW, { src: target.src, alt: target.alt })
    return true
  }
  return false
}
