import { formatMarkdownTableWidths } from '@/lib/markdownTableWidths'
import { alignmentMarker } from '@/lib/markdownParagraphAlignment'
import type { Node } from 'prosemirror-model'
import {
  readMarkdown,
  type SourceBlock,
  type SourceRange,
} from './readMarkdown'
import { persistedInline, visualSchema } from './schema'
import {
  VisualMarkdownError,
  visualTableWidths,
  writeMarkdownBlock,
} from './writeMarkdown'

export { VisualMarkdownError, visualSchema }

export type VisualDraft = {
  readonly doc: Node
  readonly markdown: string
  readonly blocks: readonly SourceBlock[]
}

const { nodes } = visualSchema
const protectedContext = new WeakMap<Node, readonly string[]>()
let nextDraftId = 0

export function readVisualDraft(markdown: string): VisualDraft {
  const id = nextDraftId++
  const { blocks, referenceSource } = readMarkdown(
    markdown,
    (from) => `${id}:${from}`,
  )
  const references = referenceSource.map(({ from, to }) =>
    markdown.slice(from, to),
  )
  const content = blocks.length
    ? blocks.map(({ node }) => node)
    : nodes.paragraph.create()
  const doc = nodes.doc.create(null, content)
  blocks.forEach(({ node }) => {
    if (node.type === nodes.protected_block)
      protectedContext.set(node, references)
  })
  return { doc, markdown, blocks }
}

export function writeVisualDraft(draft: VisualDraft, editedDoc: Node): string {
  return compose(draft, editedDoc).markdown
}

// Keep the last validated source ranges local to the editor session. The
// original draft is still the source of truth for preserving imported bytes.
export function createVisualDraftWriter(
  draft: VisualDraft,
  editedBlocks?: WeakSet<Node>,
) {
  let previous = draft
  return (doc: Node) => {
    const result = compose(draft, doc, previous, editedBlocks)
    // Enter at the end creates a temporary paragraph with no source range.
    // Keep the last aligned snapshot until that paragraph gets its first text.
    if (
      doc.childCount === result.blocks.length ||
      result.markdown !== previous.markdown
    )
      previous = { ...result, doc }
    return result.markdown
  }
}

export function getProtectedBlockRange(
  draft: VisualDraft,
  editedDoc: Node,
  id: string,
): SourceRange | null {
  const index = editedDoc.children
    .filter(isProtected)
    .findIndex((node) => node.attrs.id === id)
  if (index < 0) return null
  try {
    const { blocks } = compose(draft, editedDoc)
    const range = blocks.filter(({ node }) => isProtected(node))[index]
    return range ? { from: range.from, to: range.to } : null
  } catch (error) {
    if (error instanceof VisualMarkdownError) return null
    throw error
  }
}

export function getProtectedBlockPreview(node: Node): string | null {
  const references = protectedContext.get(node)
  if (!references || node.attrs.kind === 'reference') return null
  return [node.attrs.source, ...references].join('\n\n')
}

function isProtected(node: Node): boolean {
  return node.type === nodes.protected_block
}

function isTransientParagraph(node: Node): boolean {
  return (
    node.type === nodes.paragraph &&
    node.children.every(
      (child) =>
        child.type === nodes.hard_break ||
        (child.isText && !child.text?.trim()),
    )
  )
}

// Restrict local validation to one standalone line of prose, or a split
// or join of two such lines. Markdown syntax (even inline "==") can affect
// other blocks, so check both the old and new bytes before parsing locally.
const prose = /^\p{L}[\p{L}\p{M}\p{N} ,.!?;:，。！？、；：“”‘’（）《》…—-]*$/u

function recheckParagraphs(
  previous: VisualDraft,
  edited: readonly Node[],
  markdown: string,
): SourceBlock[] | undefined {
  const { doc, blocks, markdown: before } = previous
  const change = edited.length - blocks.length
  if (doc.childCount !== blocks.length || Math.abs(change) > 1) return

  const index = edited.findIndex((node, i) => node !== doc.maybeChild(i))
  if (index < 0) return
  const oldEnd = index + (change < 0 ? 2 : 1)
  const newEnd = oldEnd + change
  if (oldEnd > blocks.length || newEnd > edited.length) return
  for (let i = newEnd; i < edited.length; i++) {
    if (edited[i] !== doc.child(i - change)) return
  }

  const from = blocks[index].from
  const to = blocks[oldEnd - 1].to
  const delta = markdown.length - before.length
  const end = to + delta
  const prefix = before.slice(0, from)
  const suffix = before.slice(to)
  if (
    end <= from ||
    (prefix && !/\r?\n\r?\n$/.test(prefix)) ||
    (suffix && !/^\r?\n\r?\n/.test(suffix)) ||
    !markdown.startsWith(prefix) ||
    !markdown.endsWith(suffix)
  )
    return

  for (let i = index; i < oldEnd; i++) {
    const block = blocks[i]
    if (
      block.node.type !== nodes.paragraph ||
      !prose.test(before.slice(block.from, block.to))
    )
      return
  }
  const text = markdown.slice(from, end)
  const lines = text.split(/\r?\n\r?\n/)
  if (
    lines.length !== newEnd - index ||
    !lines.every((line) => prose.test(line))
  )
    return
  const parsed = readMarkdown(text, String).blocks
  if (
    parsed.length !== lines.length ||
    parsed.some(
      ({ node }, i) =>
        node.type !== nodes.paragraph || !sameBlock(edited[index + i], node),
    )
  )
    return

  const result = blocks.slice(0, index)
  for (const block of parsed) {
    result.push({
      node: block.node,
      from: from + block.from,
      to: from + block.to,
    })
  }
  for (let i = oldEnd; i < blocks.length; i++) {
    const block = blocks[i]
    if (!delta) {
      result.push(block)
      continue
    }
    const shifted = { ...block, from: block.from + delta, to: block.to + delta }
    if (block.tableEnd !== undefined) shifted.tableEnd = block.tableEnd + delta
    if (block.alignmentEnd !== undefined)
      shifted.alignmentEnd = block.alignmentEnd + delta
    result.push(shifted)
  }
  return result
}

function compose(
  draft: VisualDraft,
  editedDoc: Node,
  previous?: VisualDraft,
  editedBlocks?: WeakSet<Node>,
): Omit<VisualDraft, 'doc'> {
  if (draft.doc.eq(editedDoc)) return draft
  const original = new Map(draft.blocks.map((block) => [block.node, block]))
  const edited = editedDoc.children.filter(
    (node) => original.has(node) || !isTransientParagraph(node),
  )
  // Only the specific originals explicitly replaced by a structured block
  // command may be absent. Reordered or unparsed nodes are still rejected.
  const expected = draft.blocks
    .filter(
      ({ node }) =>
        isProtected(node) &&
        (!editedBlocks?.has(node) || edited.includes(node)),
    )
    .map(({ node }) => node)
  const actual = edited.filter(isProtected)
  const existingSet = new Set(expected)
  const retained = actual.filter((node) => existingSet.has(node))
  if (
    retained.length !== expected.length ||
    expected.some((node, i) => node !== retained[i]) ||
    new Set(actual).size !== actual.length ||
    actual.some((node) => !protectedContext.has(node))
  )
    throw new VisualMarkdownError('protected')
  if (
    draft.blocks.length === edited.length &&
    draft.blocks.every(({ node }, i) => node.eq(edited[i]))
  )
    return draft

  try {
    const assigned = assignSourceSlots(draft.blocks, edited)
    for (const [widen, alignLists, alternateEmphasis] of [
      [false, false],
      [false, true],
      [true, false],
      [true, true],
      // Crossing bold and italic at punctuation can join their asterisks
      // into a different run. Try distinct markers before rejecting the edit.
      [true, true, true],
    ]) {
      const markdown = stitch(
        draft,
        assigned,
        original,
        widen,
        alignLists,
        alternateEmphasis,
      )
      const local =
        previous && !widen && !alignLists
          ? recheckParagraphs(previous, edited, markdown)
          : undefined
      if (local) return { markdown, blocks: local }
      const { blocks } = readMarkdown(markdown, String)
      if (
        blocks.length === edited.length &&
        blocks.every(({ node }, i) => sameBlock(edited[i], node))
      ) {
        return { markdown, blocks }
      }
    }
  } catch (error) {
    if (error instanceof VisualMarkdownError) throw error
    throw new VisualMarkdownError('unrepresentable', { cause: error })
  }
  throw new VisualMarkdownError('unrepresentable')
}

// Immutable nodes left behind by ProseMirror serve as anchors. Replacing blocks
// only between those anchors keeps independently edited regions independent.
function assignSourceSlots(
  source: readonly SourceBlock[],
  edited: readonly Node[],
): Node[][] {
  const slots: Node[][] = Array.from(
    { length: Math.max(1, source.length) },
    () => [],
  )
  const slotByNode = new Map(source.map(({ node }, i) => [node, i]))
  let oldIndex = 0
  let newIndex = 0
  const assign = (oldEnd: number, newEnd: number) => {
    for (let i = newIndex; i < newEnd; i++) {
      const slot = Math.max(0, Math.min(oldIndex + i - newIndex, oldEnd - 1))
      slots[slot].push(edited[i])
    }
  }
  edited.forEach((node, i) => {
    const anchor = slotByNode.get(node)
    if (anchor === undefined || anchor < oldIndex) return
    assign(anchor, i)
    slots[anchor].push(node)
    oldIndex = anchor + 1
    newIndex = i + 1
  })
  assign(source.length, edited.length)
  return slots
}

function stitch(
  draft: VisualDraft,
  assigned: Node[][],
  original: Map<Node, SourceBlock>,
  widen: boolean,
  alignLists: boolean,
  alternateEmphasis = false,
) {
  const { markdown, blocks } = draft
  const newline = markdown.match(/\r\n|\n|\r/)?.[0] ?? '\n'
  const chunks: string[] = []
  let cursor = 0
  let gap = ''
  let previous:
    { source?: SourceBlock; slot: number; listMarker?: string } | undefined
  assigned.forEach((slotNodes, i) => {
    const slot = blocks[i]
    const separator = markdown.slice(cursor, slot?.from ?? markdown.length)
    cursor = slot?.to ?? markdown.length
    // Separators belonging to consumed blocks should not migrate to the next
    // block or the end of the file when their content is joined into a list.
    if (!slotNodes.length && previous && !separator.trim()) return
    gap += separator
    slotNodes.forEach((node) => {
      const source =
        original.get(node) ?? (slot?.node.eq(node) ? slot : undefined)
      if (previous) {
        if (!gap) gap = newline + newline
        if (widen && (!source || !previous.source || previous.slot + 1 !== i)) {
          const breaks = gap.match(/\r\n|\n|\r/g)?.length ?? 0
          gap = newline.repeat(Math.max(0, 2 - breaks)) + gap
        }
      } else if (!slot && /[ \t]$/.test(gap)) {
        gap += newline
      }
      // A transient blank paragraph is omitted from Markdown. Adjacent lists
      // then need different markers to keep their boundaries.
      const ordered = node.type === nodes.ordered_list
      const bulleted = node.type === nodes.bullet_list
      const alternate =
        ordered && previous?.listMarker === '.'
          ? ')'
          : bulleted && previous?.listMarker === '-'
            ? '+'
            : undefined
      const written = source
        ? markdown.slice(source.from, source.to)
        : isProtected(node)
          ? node.attrs.source
          : (alignSource(markdown, slot, node, newline) ??
            resizeTableSource(markdown, slot, node, newline) ??
            writeMarkdownBlock(
              node,
              newline,
              alignLists,
              alternate,
              alternateEmphasis,
            ))
      chunks.push(gap, written)
      gap = ''
      previous = {
        source,
        slot: i,
        listMarker: ordered
          ? /^[ \t]*\d+([.)])(?:\s|$)/.exec(written)?.[1]
          : bulleted
            ? /^[ \t]*([-+*])(?:\s|$)/.exec(written)?.[1]
            : undefined,
      }
    })
  })
  return chunks.join('') + gap + markdown.slice(cursor)
}

// A change of alignment alone must not respell Setext headings, links,
// emphasis, hard breaks or other legacy Markdown within the block.
function alignSource(
  markdown: string,
  source: SourceBlock | undefined,
  node: Node,
  newline: string,
) {
  if (
    !source ||
    (node.type !== nodes.paragraph && node.type !== nodes.heading) ||
    source.node.type !== node.type ||
    source.node.attrs.level !== node.attrs.level ||
    source.node.attrs.align === node.attrs.align ||
    !source.node.content.eq(node.content)
  )
    return
  const raw = markdown.slice(source.from, source.alignmentEnd ?? source.to)
  const { align } = node.attrs
  return align === 'center' || align === 'right'
    ? raw + newline + alignmentMarker(align)
    : raw
}

export function resizeTableSource(
  markdown: string,
  source: SourceBlock | undefined,
  table: Node,
  newline: string,
): string | undefined {
  if (
    table.type !== nodes.table ||
    source?.node.type !== nodes.table ||
    source.node.childCount !== table.childCount ||
    !source.node.children.every((row, rowIndex) => {
      const nextRow = table.child(rowIndex)
      return (
        row.childCount === nextRow.childCount &&
        row.children.every((cell, columnIndex) => {
          const next = nextRow.child(columnIndex)
          return (
            cell.type === next.type &&
            cell.attrs.align === next.attrs.align &&
            cell.attrs.rowspan === next.attrs.rowspan &&
            cell.attrs.colspan === next.attrs.colspan &&
            cell.content.eq(next.content)
          )
        })
      )
    })
  ) {
    return undefined
  }
  const widths = visualTableWidths(table)
  const body = markdown.slice(source.from, source.tableEnd ?? source.to)
  return widths.some(Boolean)
    ? body + newline + formatMarkdownTableWidths(widths)
    : body
}

function sameBlock(expected: Node, parsed: Node): boolean {
  if (expected.eq(parsed)) return true
  if (expected.type !== parsed.type) return false
  if (isProtected(expected))
    return (
      expected.attrs.source === parsed.attrs.source &&
      expected.attrs.kind === parsed.attrs.kind
    )
  if (expected.isTextblock && expected.type !== nodes.code_block) {
    return (
      expected.attrs.level === parsed.attrs.level &&
      expected.attrs.align === parsed.attrs.align &&
      inlineSignature(expected) === inlineSignature(parsed)
    )
  }
  const applicable = Object.keys(expected.attrs).filter(
    (key) =>
      key !== 'spread' &&
      !(
        key === 'align' &&
        expected.type === nodes.table_cell &&
        expected.attrs.align == null
      ),
  )
  if (
    applicable.some((key) => {
      const a = expected.attrs[key]
      const b = parsed.attrs[key]
      return key === 'colwidth'
        ? JSON.stringify(a) !== JSON.stringify(b)
        : a !== b
    })
  )
    return false
  if (expected.isText) return false
  return (
    expected.childCount === parsed.childCount &&
    expected.children.every((child, i) => sameBlock(child, parsed.child(i)))
  )
}

function inlineSignature(node: Node): string {
  const signature: unknown[] = []
  let whitespace = false
  for (const child of persistedInline(node)) {
    if (
      !child.isText ||
      child.marks.some((mark) => mark.type.name === 'code')
    ) {
      if (whitespace && signature.length) signature.push(' ')
      whitespace = false
      signature.push(child.toJSON())
      continue
    }
    const marks = child.marks.map((mark) => mark.toJSON())
    for (const value of child.text!) {
      if (/[ \t\r\n]/.test(value)) {
        whitespace = true
        continue
      }
      if (whitespace && signature.length) signature.push(' ')
      whitespace = false
      signature.push([value, marks])
    }
  }
  return JSON.stringify(signature)
}
