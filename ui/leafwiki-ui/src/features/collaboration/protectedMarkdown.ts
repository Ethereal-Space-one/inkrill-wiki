import type { Node } from 'prosemirror-model'
import type { Transaction } from 'prosemirror-state'
import { readVisualDraft, visualSchema } from '../editor/visual/model'

export function isProtected(node: Node) {
  return node.type === visualSchema.nodes.protected_block
}

export function sameProtectedSources(
  before: readonly Node[],
  after: readonly Node[],
) {
  return (
    before.length === after.length &&
    before.every(
      (node, i) =>
        node.attrs.kind === after[i].attrs.kind &&
        node.attrs.source === after[i].attrs.source,
    )
  )
}

// Protect the original spelling, indentation and line endings, including
// repeated blocks. Offsets and parser-local identifiers are not persistent.
export function sameProtectedBlocks(...sources: string[]) {
  try {
    const [first, ...others] = sources.map((source) =>
      readVisualDraft(source).doc.children.filter(isProtected),
    )
    return others.every((blocks) => sameProtectedSources(first, blocks))
  } catch {
    return false
  }
}

export function readLiveDraft(markdown: string, previous?: Node) {
  const draft = readVisualDraft(markdown)
  if (!previous) return draft
  const retained = previous.children.filter(isProtected)
  if (
    !retained.length ||
    !sameProtectedSources(retained, draft.doc.children.filter(isProtected))
  )
    return draft

  // The visual writer keeps protection metadata in a WeakMap keyed by node.
  // Retain original objects only if ALL sources, including references, agree.
  // An authoritative history restore may replace them with a fresh set.
  let index = 0
  const blocks = draft.blocks.map((block) =>
    isProtected(block.node) ? { ...block, node: retained[index++] } : block,
  )
  const doc = draft.doc.type.create(
    null,
    blocks.map(({ node }) => node),
  )
  return { ...draft, blocks, doc }
}

export function touchesProtected(tr: Transaction) {
  // A drag can delete and reinsert the very same node. Check removed ranges
  // as well as the final document so an intact-looking move is refused.
  return tr.steps.some((step, i) => {
    let touched = false
    step.getMap().forEach((from, to) => {
      if (from === to) return
      tr.docs[i].nodesBetween(from, to, (node) => {
        if (isProtected(node)) touched = true
        return false
      })
    })
    return touched
  })
}

export function retainedProtected(before: Node, after: Node) {
  const expected = before.children.filter(isProtected)
  const actual = after.children.filter(isProtected)
  return (
    expected.length === actual.length &&
    expected.every((node, i) => node === actual[i])
  )
}
