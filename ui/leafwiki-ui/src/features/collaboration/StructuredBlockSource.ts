import {
  readLayoutBlock,
  writeLayoutBlock,
  type LayoutValue,
} from './LayoutBlockSource'
import {
  readDiagram,
  writeDiagram,
  isDiagramKind,
  type DiagramValue,
} from './DiagramSource'
import { readSheet, writeSheet, type Sheet } from '../smartsheet/model'
import type { Node } from 'prosemirror-model'
import { readVisualDraft } from '../editor/visual/model'
import { isProtected, sameProtectedSources } from './protectedMarkdown'

export const calloutTypes = ['info', 'success', 'warning', 'error'] as const
type CalloutType = (typeof calloutTypes)[number]
export type StructuredValue =
  TextBlockValue | LayoutValue | DiagramValue | Sheet
export type TextBlockValue = {
  kind: 'callout' | 'toggle'
  title: string
  body: string
  tone: CalloutType
  expanded: boolean
}

// Keep the renderer and the Markdown parser in agreement. Literal directives
// in a body can close the outer block. Legacy or nested forms stay available
// through the existing exact-source editor, never through a lossy form.
const nested = /^ {0,3}:::/m
const directive =
  /^:::(info|success|warning|error|collapsed|collapsible)(?: ([^\n]+))?\n([\s\S]+)\n:::$/
const invalidTitle = /[\r\n<>]/
const strongTitle = /^\*\*([^*\n]+)\*\*\n\n([\s\S]+)$/
const parsed = new WeakMap<Node, StructuredValue | null>()

export function hasImplicitTitle(value: TextBlockValue) {
  return (
    value.kind === 'callout' && !value.title && strongTitle.test(value.body)
  )
}

export function readStructured(node: Node): StructuredValue | undefined {
  if (
    !isProtected(node) ||
    !['special', 'mermaid', 'plantuml', 'smartsheet'].includes(node.attrs.kind)
  )
    return
  // ProseMirror nodes are immutable. Validate each directive once, including
  // unsupported ones so re-rendering a large legacy page stays inexpensive.
  const cached = parsed.get(node)
  if (cached !== undefined) return cached ?? undefined
  try {
    const value = parseStructured(node)
    parsed.set(node, value ? Object.freeze(value) : null)
    return value
  } catch {
    parsed.set(node, null)
    return
  }
}

function parseStructured(node: Node): StructuredValue | undefined {
  const source = String(node.attrs.source).replace(/\r\n/g, '\n')
  if (node.attrs.kind === 'smartsheet') return readSheet(source)
  if (node.attrs.kind !== 'special') return readDiagram(source)
  if (source.startsWith(':::inkrill-')) return readLayoutBlock(source)
  const match = directive.exec(source)
  if (!match || nested.test(match[3])) return
  const [, token, title, content] = match
  const toggle = token === 'collapsed' || token === 'collapsible'
  if (!toggle && title) return
  const header = !toggle && strongTitle.exec(content)
  const body = header ? header[2] : content
  const value: StructuredValue = {
    kind: toggle ? 'toggle' : 'callout',
    title: (header ? header[1] : title) ?? '',
    body,
    expanded: token === 'collapsible',
    tone: toggle ? 'info' : (token as CalloutType),
  }
  if (sourceFor(value) !== source) return
  // A directive is a single protected node to the outer parser. Inspect
  // its contents separately before making edit or delete available.
  if (readVisualDraft(content).doc.children.some(isProtected)) return
  return value
}

export function isTextBlock(value: StructuredValue): value is TextBlockValue {
  return value.kind === 'toggle' || value.kind === 'callout'
}

export function isDiagram(value: StructuredValue): value is DiagramValue {
  return isDiagramKind(value.kind)
}

function sourceFor(value: StructuredValue) {
  if (value.kind === 'smartsheet') return writeSheet(value)
  if (isDiagram(value)) return writeDiagram(value)
  if (!isTextBlock(value)) return writeLayoutBlock(value)
  const { kind, tone, expanded, title, body } = value
  if (!body.trim() || nested.test(body) || invalidTitle.test(title)) return
  if (kind === 'toggle') {
    if (!title.trim()) return
    return (
      ':::' +
      (expanded ? 'collapsible' : 'collapsed') +
      ' ' +
      title +
      '\n' +
      body +
      '\n:::'
    )
  }
  if (!calloutTypes.includes(tone) || title.includes('*')) return
  return (
    ':::' +
    tone +
    '\n' +
    (title ? '**' + title + '**\n\n' : '') +
    body +
    '\n:::'
  )
}

export function structuredNode(value: StructuredValue, newline = '\n') {
  const source = sourceFor(value)?.replaceAll('\n', newline)
  if (!source) return
  try {
    const { doc } = readVisualDraft(source)
    const block = doc.firstChild
    if (
      doc.childCount === 1 &&
      block &&
      block.attrs.source === source &&
      readStructured(block)
    )
      return block
  } catch {
    return
  }
}

// Used only for explicit inline recovery against the exact original. Keep
// every unrelated protected source, including repeats and malformed forms,
// byte-for-byte. A directive must parse as a standalone block too.
export function sameUnmanagedSources(before: string, after: string) {
  const reserved = (source: string) =>
    readVisualDraft(source).doc.children.filter((node) => {
      if (!isProtected(node)) return false
      const value = readStructured(node)
      // Recovery has no proof the author explicitly chose to replace an
      // existing code fence. Keep the same conflict check as raw Markdown.
      if (!value || isDiagram(value)) return true
      const newline = node.attrs.source.includes('\r\n') ? '\r\n' : '\n'
      return structuredNode(value, newline)?.attrs.source !== node.attrs.source
    })
  try {
    return sameProtectedSources(reserved(before), reserved(after))
  } catch {
    return false
  }
}
