import type { Node } from 'prosemirror-model'
import type { Transaction } from 'prosemirror-state'
import { readVisualDraft, visualSchema } from '../editor/visual/model'

import { readSheet } from '../smartsheet/model'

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

// Only a valid sheet at its original protected position may change. A copy
// with the same ID makes a changed sheet ambiguous. Leave all other protected
// Markdown (including unsupported sheet versions) subject to exact comparison.
export function compatibleSources(
  before: readonly Node[],
  after: readonly Node[],
) {
  if (sameProtectedSources(before, after)) return true
  if (before.length !== after.length) return false
  const seen = new Set<string>()
  const changed = new Set<string>()
  for (const [i, node] of before.entries()) {
    const next = after[i]
    if (node.attrs.kind !== next.attrs.kind) return false
    const differs = node.attrs.source !== next.attrs.source
    if (node.attrs.kind !== 'smartsheet') {
      if (differs) return false
      continue
    }
    const sheet = readSheet(node.attrs.source)
    if (!sheet) {
      if (differs) return false
      continue
    }
    if (differs) {
      if (readSheet(next.attrs.source)?.id !== sheet.id) return false
      changed.add(sheet.id)
    }
    if (seen.has(sheet.id) && changed.has(sheet.id)) return false
    seen.add(sheet.id)
  }
  return true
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
    !compatibleSources(retained, draft.doc.children.filter(isProtected))
  )
    return draft

  // The visual writer keeps protection metadata in a WeakMap keyed by node.
  // With matching references and protected order, retain exact nodes so
  // a peer editing sheet B does not invalidate local undo in sheet A.
  let index = 0
  const blocks = draft.blocks.map((block) => {
    if (!isProtected(block.node)) return block
    const previous = retained[index++]
    return previous.attrs.source === block.node.attrs.source
      ? { ...block, node: previous }
      : block
  })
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
