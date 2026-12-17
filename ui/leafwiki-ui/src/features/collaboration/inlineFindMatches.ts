import type { Node } from 'prosemirror-model'
import type { EditorState } from 'prosemirror-state'

export type Hit = { from: number; to: number }

// Match within a single text run. Never silently flatten mixed formatting,
// edit a link destination or enter protected source and generated controls.
export function matches(doc: Node, query: string, matchCase: boolean) {
  const hits: Hit[] = []
  if (!query) return hits
  const pattern = new RegExp(
    query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
    matchCase ? 'gu' : 'giu',
  )
  doc.descendants((node, pos) => {
    if (node.isAtom && !node.isText) return false
    if (!node.isText) return
    for (const match of node.text!.matchAll(pattern)) {
      const from = pos + match.index
      hits.push({ from, to: from + match[0].length })
    }
  })
  return hits
}

export function replaceMatches(
  state: EditorState,
  doc: Node,
  hits: Hit[],
  value: string,
) {
  if (doc !== state.doc || !hits.length) return
  const tr = state.tr
  for (let index = hits.length - 1; index >= 0; index--) {
    const { from, to } = hits[index]
    const original = state.doc.nodeAt(from)
    if (!original?.isText) return
    if (value)
      tr.replaceWith(from, to, state.schema.text(value, original.marks))
    else tr.delete(from, to)
  }
  return tr.docChanged ? tr : undefined
}
