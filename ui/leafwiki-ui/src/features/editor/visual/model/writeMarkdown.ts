import {
  formatMarkdownTableWidths,
  isMarkdownTableWidth,
  parseMarkdownTableWidths,
} from '@/lib/markdownTableWidths'
import { normalizeTextColor } from '@/lib/markdownTextColor'
import {
  alignmentMarker,
  parseAlignmentMarker,
} from '@/lib/markdownParagraphAlignment'
import type {
  BlockContent,
  Delete,
  ImageData,
  ListItem,
  PhrasingContent,
  Reference,
  Root,
  Table,
} from 'mdast'
import { gfmToMarkdown } from 'mdast-util-gfm'
import {
  defaultHandlers,
  toMarkdown,
  type Handle,
} from 'mdast-util-to-markdown'
import { type Mark, type Node } from 'prosemirror-model'
import { writeHighlight } from './highlightMarkers'
import { imageWidth, persistedInline } from './schema'
import { writeStyleSpan } from './textColorSpan'

interface SizedImageData extends ImageData {
  width?: string
}

type MarkedContent = Extract<PhrasingContent, { children: PhrasingContent[] }>

export class VisualMarkdownError extends Error {
  constructor(
    readonly reason: 'protected' | 'unrepresentable',
    options?: ErrorOptions,
  ) {
    super(reason, options)
    this.name = 'VisualMarkdownError'
  }
}

// A GFM strike has the same flanking rules as **. Use mdast's delimiter
// encoding for spaces, Chinese punctuation and adjacent nested markup, then
// replace just the outer markers. The stock GFM writer wraps with ~~ only.
const writeStrike: Handle & { peek?: () => string } = (
  node: Delete,
  parent,
  state,
  info,
) => {
  const wrapped = defaultHandlers.strong(
    { type: 'strong', children: node.children },
    parent,
    state,
    info,
  )
  return '~~' + wrapped.slice(2, -2) + '~~'
}
writeStrike.peek = () => '~'

const options: NonNullable<Parameters<typeof toMarkdown>[1]> = {
  bullet: '-' as const,
  fences: true,
  rule: '-',
  extensions: [
    gfmToMarkdown({ stringLength: (cell) => Math.max(3, cell.length) }),
  ],
  join: [
    (previous, next) =>
      (previous.type === 'heading' || previous.type === 'paragraph') &&
      next.type === 'html' &&
      parseAlignmentMarker(next.value)
        ? 0
        : undefined,
    // After a quote is removed, its paragraph can otherwise be consumed
    // by the preceding block or become a setext heading before a rule.
    (previous, next, parent) => {
      if (parent.type !== 'listItem') return
      if (previous.type === 'paragraph' && next.type === 'thematicBreak')
        return 1
      if (
        next.type === 'paragraph' &&
        (previous.type === 'blockquote' ||
          previous.type === 'list' ||
          previous.type === 'table')
      )
        return 1
    },
    (previous, next) =>
      previous.type === 'table' &&
      next.type === 'html' &&
      parseMarkdownTableWidths(next.value)
        ? 0
        : undefined,
  ],
  handlers: {
    mark: writeHighlight,
    delete: writeStrike,
    textColor: writeStyleSpan,
    underline: writeStyleSpan,
    image: (...args: Parameters<typeof defaultHandlers.image>) => {
      const data = args[0].data as SizedImageData | undefined
      const image = defaultHandlers.image(...args)
      return data?.width ? `${image}{width=${data.width}}` : image
    },
    text: (...args: Parameters<typeof defaultHandlers.text>) =>
      defaultHandlers
        .text(...args)
        // Markdown escapes opening brackets in normal text. Restore only
        // complete Wiki links, leaving partial input and cell pipes escaped.
        .replace(
          /\\\[\\\[(?!\s)([^\][#|\n]+(?:\|[^\]\n]+)?)\]\]/g,
          (_, body: string) => '[[' + body.replace(/\\_/g, '_') + ']]',
        )
        // Bare autolinks are plain text in the visual model, and remain
        // autolinks in Markdown renderers that only recognize raw URLs.
        .replace(/(https?)\\:(?=\/\/)/gi, '$1:')
        .replace(/\b(www)\\\./gi, '$1.')
        .replace(/(?<=[+.\w-])\\@(?=[.\w-])/g, '@'),
  },
}

export function writeMarkdownBlock(
  node: Node,
  newline: string,
  alignLists: boolean,
  alternateMarker?: ')' | '+',
  alternateEmphasis = false,
): string {
  const root: Root = { type: 'root', children: writeBlocks(node) }
  return toMarkdown(root, {
    ...options,
    emphasis: alternateEmphasis ? '_' : '*',
    bullet: alternateMarker === '+' ? '+' : options.bullet,
    bulletOrdered: alternateMarker === ')' ? ')' : undefined,
    // Try wider markers and continuation indents for complex list edits.
    listItemIndent: alignLists ? 'tab' : 'one',
  })
    .slice(0, -1)
    .replaceAll('\n', newline)
}

function writeBlocks(node: Node): BlockContent[] {
  if (node.type.name === 'paragraph' || node.type.name === 'heading') {
    const { align } = node.attrs
    if (align === 'center' || align === 'right')
      return [writeBlock(node), { type: 'html', value: alignmentMarker(align) }]
  }
  if (node.type.name !== 'table') return [writeBlock(node)]
  const widths = visualTableWidths(node)
  const table = writeTable(node, widths)
  return widths.some(Boolean)
    ? [table, { type: 'html', value: formatMarkdownTableWidths(widths) }]
    : [table]
}

function writeBlock(node: Node): BlockContent {
  switch (node.type.name) {
    case 'paragraph': {
      const children = writeInline(node)
      // Keep an empty paragraph inside a quote or list as a real Markdown
      // paragraph. A whitespace entity round-trips as a blank editing row.
      if (!children.length) children.push({ type: 'text', value: ' ' })
      return { type: 'paragraph', children }
    }
    case 'heading':
      return {
        type: 'heading',
        depth: node.attrs.level,
        children: writeInline(node),
      }
    case 'blockquote':
      return {
        type: 'blockquote',
        children: node.children.flatMap(writeBlocks),
      }
    case 'horizontal_rule':
      return { type: 'thematicBreak' }
    case 'code_block':
      return {
        type: 'code',
        value: node.textContent,
        lang: node.attrs.language,
        meta: node.attrs.meta,
      }
    case 'bullet_list':
    case 'ordered_list': {
      const ordered = node.type.name === 'ordered_list'
      return {
        type: 'list',
        ordered,
        start: ordered ? node.attrs.order : null,
        spread: node.attrs.spread,
        children: node.children.map((item): ListItem => {
          const { checked, spread } = item.attrs
          const content =
            checked == null &&
            item.children[0].content.size === 0 &&
            item.childCount > 1
              ? item.children.slice(1)
              : item.children
          const children = content.flatMap(writeBlocks)
          return { type: 'listItem', checked, spread, children }
        }),
      }
    }
    default:
      throw new VisualMarkdownError('unrepresentable')
  }
}

function cellWidth(value: unknown): number {
  if (value == null) return 0
  if (
    !Array.isArray(value) ||
    value.length !== 1 ||
    !isMarkdownTableWidth(value[0])
  ) {
    throw new VisualMarkdownError('unrepresentable')
  }
  return value[0]
}

export function visualTableWidths(table: Node): number[] {
  return table.child(0).children.map((cell) => cellWidth(cell.attrs.colwidth))
}

function writeTable(table: Node, widths: number[]): Table {
  const align = table.child(0).children.map((cell) => cell.attrs.align)
  const children = table.children.map((row, i) => {
    if (row.childCount !== align.length)
      throw new VisualMarkdownError('unrepresentable')
    const children = row.children.map((cell, col) => {
      if (
        cell.type.name !== (i === 0 ? 'table_header' : 'table_cell') ||
        cell.attrs.colspan !== 1 ||
        cell.attrs.rowspan !== 1 ||
        cellWidth(cell.attrs.colwidth) !== widths[col] ||
        (cell.attrs.align != null && cell.attrs.align !== align[col])
      )
        throw new VisualMarkdownError('unrepresentable')
      return {
        type: 'tableCell' as const,
        children: writeInline(cell.child(0), true),
      }
    })
    return { type: 'tableRow' as const, children }
  })
  return { type: 'table', align, children }
}

function writeInline(parent: Node, inCell = false): PhrasingContent[] {
  const root: PhrasingContent[] = []
  const wrappers: { mark: Mark; syntax: MarkedContent }[] = []
  const inline = inCell ? parent.children : persistedInline(parent)
  for (const [index, node] of inline.entries()) {
    const applied = inlineMarks(
      inline,
      index,
      wrappers.map(({ mark }) => mark),
    )
    const firstDifferent = applied.findIndex(
      (mark, i) => !wrappers[i] || !mark.eq(wrappers[i].mark),
    )
    const shared = firstDifferent < 0 ? applied.length : firstDifferent
    wrappers.length = shared
    for (const mark of applied.slice(shared)) {
      const syntax = markSyntax(mark)
      const children = wrappers.at(-1)?.syntax.children ?? root
      children.push(syntax)
      wrappers.push({ mark, syntax })
    }
    const children = wrappers.at(-1)?.syntax.children ?? root
    if (node.isText) {
      const type = node.marks.some((mark) => mark.type.name === 'code')
        ? 'inlineCode'
        : 'text'
      children.push({ type, value: node.text! })
    } else if (node.type.name === 'image') {
      const { src, alt, title, width, reference } = node.attrs
      if (reference)
        children.push({
          type: 'imageReference',
          ...fullReference(reference),
          alt,
        })
      else {
        if (width && !imageWidth(width))
          throw new VisualMarkdownError('unrepresentable')
        const data: SizedImageData = width ? { width } : {}
        children.push({ type: 'image', url: src, alt, title, data })
      }
    } else if (node.type.name === 'hard_break') {
      children.push(
        inCell ? { type: 'html', value: '<br>' } : { type: 'break' },
      )
    } else {
      throw new VisualMarkdownError('unrepresentable')
    }
  }
  return root
}

function inlineMarks(inline: readonly Node[], index: number, open: Mark[]) {
  const marks = inline[index].marks.filter((mark) => mark.type.name !== 'code')
  const highlight = marks.find((mark) => mark.type.name === 'highlight')
  if (
    !highlight &&
    !(
      marks.some((mark) => mark.type.name === 'em') &&
      marks.some((mark) => mark.type.name === 'strong')
    )
  )
    return marks

  // Keep bold open around nested italic to avoid five adjacent asterisks.
  // A new highlight may extend beyond the current style. Order it by span
  // length so that an internal space never starts a new == highlight.
  const startingHighlight = highlight && !highlight.isInSet(open)
  const retained = open.filter(
    (mark) =>
      mark.isInSet(marks) && (!startingHighlight || mark.type.name === 'link'),
  )
  const added = marks.filter((mark) => !mark.isInSet(retained))
  let ordered = [...retained, ...added]
  if (added.length > 1) {
    const spans = added.map((mark) => {
      let end = index + 1
      while (inline[end] && mark.isInSet(inline[end].marks)) end++
      return { mark, end }
    })
    spans.sort((a, b) => b.end - a.end)
    ordered = [...retained, ...spans.map(({ mark }) => mark)]
  }
  const color = ordered.findIndex((mark) => mark.type.name === 'text_color')
  const link = ordered.findIndex((mark) => mark.type.name === 'link')
  if (color !== -1 && color < link) {
    const [span] = ordered.splice(color, 1)
    ordered.splice(link, 0, span)
  }
  return ordered
}

function fullReference(
  reference: Pick<Reference, 'identifier' | 'label'>,
): Reference {
  return { ...reference, referenceType: 'full' }
}

function markSyntax(mark: Mark): MarkedContent {
  const children: PhrasingContent[] = []
  switch (mark.type.name) {
    case 'underline':
      return { type: 'underline', children }
    case 'text_color': {
      const { color } = mark.attrs
      if (typeof color !== 'string' || normalizeTextColor(color) !== color) {
        throw new VisualMarkdownError('unrepresentable')
      }
      return { type: 'textColor', color, children }
    }
    case 'highlight':
      return {
        type: 'mark',
        data: { hProperties: { highlightCode: mark.attrs.code } },
        children,
      }
    case 'em':
      return { type: 'emphasis', children }
    case 'strong':
      return { type: 'strong', children }
    case 'strike':
      return { type: 'delete', children }
    case 'link': {
      const { href, title, reference } = mark.attrs
      return reference
        ? { type: 'linkReference', ...fullReference(reference), children }
        : { type: 'link', url: href, title, children }
    }
    default:
      throw new VisualMarkdownError('unrepresentable')
  }
}
