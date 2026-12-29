import { stripBasePath } from '@/lib/routePath'
import type { Mark, Node } from 'prosemirror-model'
import {
  NodeSelection,
  TextSelection,
  type EditorState,
} from 'prosemirror-state'
import type { AssetReferences } from '../assets/AssetManager'
import { dispatchInline, type CommandSession } from './inlineCommandActions'
import { isProtected } from './protectedMarkdown'

type Hit = { from: number; to: number; link?: Mark }

// Disk paths from the API are literal. Decode the editor URL just once and
// match the complete local path, never another page's file with the same name.
function localPath(raw: string) {
  try {
    const url = new URL(raw, location.origin)
    if (url.origin !== location.origin) return
    const path = stripBasePath(url.pathname) ?? url.pathname
    if (path.startsWith('/assets/')) return decodeURIComponent(path)
  } catch {
    // A malformed link in an imported page is not an attachment.
  }
}

export function indexAssetReferences(doc: Node) {
  const hits = new Map<string, Hit[]>()
  let partial = false
  function add(raw: string, from: number, to: number, link?: Mark) {
    const path = localPath(raw)
    if (!path) {
      if (raw.includes('assets/')) partial = true
      return
    }
    const list = hits.get(path) ?? []
    const last = list.at(-1)
    // Bold and other marks may split a single link across text nodes.
    if (link && last?.to === from && last.link?.eq(link)) last.to = to
    else list.push({ from, to, link })
    hits.set(path, list)
  }
  doc.descendants((node, pos, parent) => {
    if (isProtected(node)) partial = true
    if (!node.isInline) return
    const to = pos + node.nodeSize
    const link = node.type.schema.marks.link.isInSet(node.marks)
    if (link) add(link.attrs.href, pos, to, link)
    else if (
      node.text?.includes('assets/') &&
      !parent?.type.spec.code &&
      !node.type.schema.marks.code.isInSet(node.marks)
    )
      partial = true
    if (node.type.name === 'image') add(node.attrs.src, pos, to)
  })
  return { hits, partial }
}

export function inlineAssetReferences(
  origin: EditorState,
  current: () => ReturnType<CommandSession['commandView']>,
): AssetReferences {
  const { hits, partial } = indexAssetReferences(origin.doc)
  const references = (path: string) =>
    hits.get(path.startsWith('/') ? path : '/' + path) ?? []
  const kind: AssetReferences['kind'] = (path, index) => {
    const hit = references(path)[index]
    if (!hit) return
    if (!hit.link) return 'image'
    // Only a bare, exact filename is a disposable label. Keep customised
    // captions (even if just styled), titled links and linked images intact.
    const node = origin.doc.nodeAt(hit.from)
    return node?.isText &&
      node.nodeSize === hit.to - hit.from &&
      node.marks.length === 1 &&
      !hit.link.attrs.title &&
      node.text === path.slice(path.lastIndexOf('/') + 1)
      ? 'filename'
      : 'caption'
  }
  return {
    partial,
    kind,
    count: (path) => references(path).length,
    isCurrent: () => current()?.state.doc === origin.doc,
    apply(path, index, action) {
      const view = current()
      const hit = references(path)[index]
      if (!view || view.state.doc !== origin.doc || !hit) return false
      const { from, to, link } = hit
      const tr = view.state.tr
      if (action === 'locate') {
        tr.setSelection(
          link
            ? TextSelection.create(tr.doc, from, to)
            : NodeSelection.create(tr.doc, from),
        )
      } else if (action === 'unlink' || kind(path, index) === 'caption') {
        if (!link) return false
        tr.removeMark(from, to, link)
      } else {
        tr.delete(from, to)
      }
      return dispatchInline(view, tr.scrollIntoView())
    },
  }
}
