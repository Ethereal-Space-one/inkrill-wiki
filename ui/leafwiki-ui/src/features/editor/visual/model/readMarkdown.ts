import { normalizeMarkdownListIndentation } from '@/lib/normalizeMarkdownListIndentation'
import { getMarkdownTableWidths } from '@/lib/markdownTableWidths'
import { markdownAlignment } from '@/lib/markdownParagraphAlignment'
import { parseMarkdown } from '@/lib/parseMarkdown'
import type { Definition, PhrasingContent, RootContent } from 'mdast'
import { Mark, type Node } from 'prosemirror-model'
import type { Point } from 'unist'
import { visit } from 'unist-util-visit'
import { highlightCode, parseHighlightMarkers } from './highlightMarkers'
import { imageWidth, visualSchema } from './schema'
import { findStyleEnd, isUnderlineTag, readTextColorTag } from './textColorSpan'

export type SourceRange = { from: number; to: number }
export type SourceBlock = SourceRange & {
  node: Node
  tableEnd?: number
  alignmentEnd?: number
}
type SourceKind =
  | 'smartsheet'
  | 'plantuml'
  | 'mermaid'
  | 'math'
  | 'html'
  | 'reference'
  | 'special'
type PositionedBlock = SourceRange & { ast: RootContent }

class ProtectedSource {
  constructor(readonly kind: SourceKind) {}
}

const { nodes, marks } = visualSchema
const unknownInline = /==[^=\n]*==|=[\w-]+=[^\n]*==|(?:^|\n)[ \t]*:{3,}/
const widthSyntax = /^\s*\{width=([^}]*)\}/

// The preview accepts narrow indents on list markers. Its normalization only
// moves leading spaces, so positions can be mapped back without rewriting them.
export function readMarkdown(
  markdown: string,
  protectedId: (from: number) => string,
  onBlock?: (
    block: SourceBlock,
    ast: RootContent,
    offset: (point: Point) => number,
  ) => void,
) {
  const bom = markdown.startsWith('\uFEFF') ? 1 : 0
  const source = markdown.slice(bom).replace(/\r(?!\n)/g, '\n')
  const normalized = normalizeMarkdownListIndentation(source)
  const tree = parseMarkdown(normalized)
  const lines = source.split('\n')
  const offsets = lineOffsets(lines, bom)
  const normalizedLines = normalized.split('\n')
  const normalizedOffsets = lineOffsets(normalizedLines, 0)
  const originalEnd = ({ line, offset }: Point) => {
    const index = line - 1
    const delta = normalizedLines[index].length - lines[index].length
    return (
      offsets[index] + Math.max(0, offset! - normalizedOffsets[index] - delta)
    )
  }
  const positioned: PositionedBlock[] = tree.children.map((ast) => ({
    ast,
    from: offsets[ast.position!.start.line - 1],
    to: originalEnd(ast.position!.end),
  }))
  const referenceSource = positioned.filter(
    ({ ast }) => ast.type === 'definition' || ast.type === 'footnoteDefinition',
  )
  const definitions = new Map<string, Definition>()
  visit(tree, 'definition', (def) => {
    if (!definitions.has(def.identifier)) definitions.set(def.identifier, def)
  })
  const blocks: SourceBlock[] = []
  const directives = directiveRanges(lines, offsets, positioned)
  if (normalized.includes('==')) parseHighlightMarkers(tree)
  let index = 0
  let directiveIndex = 0
  const protect = (from: number, to: number, kind: SourceKind) =>
    nodes.protected_block.create({
      id: protectedId(from),
      kind,
      source: markdown.slice(from, to),
    })

  while (index < positioned.length) {
    const current = positioned[index++]
    const { from } = current
    let { to } = current
    let tableEnd: number | undefined
    let alignmentEnd: number | undefined
    let node: Node
    const directive = directives[directiveIndex]
    if (directive && directive.from < to) {
      while (directives[directiveIndex]?.from < to) {
        to = Math.max(to, directives[directiveIndex++].to)
        while (positioned[index]?.from < to)
          to = Math.max(to, positioned[index++].to)
      }
      node = protect(from, to, 'special')
    } else {
      try {
        const widths =
          current.ast.type === 'table'
            ? getMarkdownTableWidths(current.ast, positioned[index]?.ast)
            : null
        const align = markdownAlignment(current.ast, positioned[index]?.ast)
        node = readBlock(current.ast, definitions, widths, align)
        // A Wiki link must be a complete run of literal text. Preserve
        // escaped brackets and labels spanning formatting as source instead
        // of activating a literal link or silently losing a real one.
        const raw = markdown.slice(from, to)
        if (
          node.type !== nodes.code_block &&
          (raw.includes(']]') || raw.includes('&')) &&
          node.textContent.includes('[[')
        ) {
          const wiki = /\[\[[^\]\n]+\]\]/g
          const links = raw.match(wiki) ?? []
          const editable: string[] = []
          node.descendants((child) => {
            if (child.isText && child.text?.includes('[['))
              editable.push(...(child.text.match(wiki) ?? []))
          })
          if (
            links.length !== editable.length ||
            links.some((link, i) => link !== editable[i])
          )
            throw new ProtectedSource('special')
        }
        if (widths) {
          tableEnd = to
          to = positioned[index++].to
        }
        if (align) {
          alignmentEnd = to
          to = positioned[index++].to
        }
      } catch (error) {
        if (!(error instanceof ProtectedSource)) throw error
        node = protect(from, to, error.kind)
      }
    }
    const block = { from, to, node, tableEnd, alignmentEnd }
    blocks.push(block)
    onBlock?.(block, current.ast, originalEnd)
  }
  return { blocks, referenceSource }
}

function lineOffsets(lines: string[], start: number): number[] {
  return lines.map((line) => {
    const offset = start
    start += line.length + 1
    return offset
  })
}

function directiveRanges(
  lines: string[],
  offsets: number[],
  blocks: PositionedBlock[],
) {
  const ranges: SourceRange[] = []
  let depth = 0
  let start = 0
  let index = 0
  lines.forEach((line, lineIndex) => {
    const offset = offsets[lineIndex]
    while (blocks[index]?.to < offset) index++
    const block = blocks[index]
    if (
      block?.from <= offset &&
      ['code', 'math', 'html'].includes(block.ast.type)
    )
      return
    if (/^ {0,3}:{3,}[ \t]*\S/.test(line) && !/^ {0,3}:{3,}\s*$/.test(line)) {
      if (depth++ === 0) start = offset
    } else if (depth > 0 && /^ {0,3}:{3,}\s*$/.test(line) && --depth === 0) {
      ranges.push({ from: start, to: offset + line.replace(/\r$/, '').length })
    }
  })
  return ranges
}

function readBlock(
  node: RootContent,
  definitions: Map<string, Definition>,
  widths: number[] | null = null,
  align: 'center' | 'right' | null = null,
): Node {
  switch (node.type) {
    case 'heading':
      return nodes.heading.create(
        { level: node.depth, align },
        readInline(node.children, definitions),
      )
    case 'paragraph':
      return nodes.paragraph.create(
        { align },
        readInline(node.children, definitions),
      )
    case 'blockquote': {
      const first = node.children[0]
      if (
        first?.type === 'paragraph' &&
        first.children[0]?.type === 'text' &&
        /^\[![\w-]+\](?:\s|$)/.test(first.children[0].value)
      ) {
        throw new ProtectedSource('special')
      }
      return nodes.blockquote.create(
        null,
        node.children.length
          ? readNestedBlocks(node.children, definitions, true)
          : nodes.paragraph.create(),
      )
    }
    case 'thematicBreak':
      return nodes.horizontal_rule.create()
    case 'code': {
      if (node.lang?.match(/^mermaid(?:=|$)/i))
        throw new ProtectedSource('mermaid')
      if (node.lang?.match(/^inkrill-smartsheet$/i))
        throw new ProtectedSource('smartsheet')
      if (node.lang?.match(/^plantuml$/i)) throw new ProtectedSource('plantuml')
      return nodes.code_block.create(
        { language: node.lang, meta: node.meta },
        node.value
          ? visualSchema.text(node.value.replace(/\r\n?/g, '\n'))
          : null,
      )
    }
    case 'list': {
      const type = node.ordered ? nodes.ordered_list : nodes.bullet_list
      return type.create(
        { order: node.start ?? 1, spread: node.spread ?? false },
        node.children.map((item) => {
          const children = readNestedBlocks(item.children, definitions)
          if (children[0]?.type !== nodes.paragraph)
            children.unshift(nodes.paragraph.create())
          return nodes.list_item.create(
            { checked: item.checked ?? null, spread: item.spread ?? false },
            children,
          )
        }),
      )
    }
    case 'table': {
      const columns = node.children[0].children.length
      if (node.children.some((row) => row.children.length > columns))
        throw new ProtectedSource('special')
      return nodes.table.create(
        null,
        node.children.map((row, i) => {
          const cellType = i === 0 ? nodes.table_header : nodes.table_cell
          return nodes.table_row.create(
            null,
            Array.from({ length: columns }, (_, col) => {
              const children = row.children[col]?.children ?? []
              // GFM tables occupy one source line per row. Only a plain br
              // can stand for an editable break; other HTML stays protected.
              const content = readInline(
                children.map((part) =>
                  part.type === 'html' && /^<br\s*\/?>$/i.test(part.value)
                    ? { type: 'break' as const }
                    : part,
                ),
                definitions,
              )
              return cellType.create(
                {
                  align: node.align?.[col] ?? null,
                  colwidth: widths?.[col] ? [widths[col]] : null,
                },
                nodes.paragraph.create(null, content),
              )
            }),
          )
        }),
      )
    }
    case 'definition':
    case 'footnoteDefinition':
      throw new ProtectedSource('reference')
    case 'math':
      throw new ProtectedSource('math')
    case 'html':
      throw new ProtectedSource('html')
    default:
      throw new ProtectedSource('special')
  }
}

function readNestedBlocks(
  children: RootContent[],
  definitions: Map<string, Definition>,
  quote = false,
): Node[] {
  const result: Node[] = []
  for (let index = 0; index < children.length; index++) {
    const child = children[index]
    if (
      quote &&
      child.type === 'paragraph' &&
      child.children.length === 1 &&
      child.children[0].type === 'text' &&
      child.children[0].value === ' '
    ) {
      result.push(nodes.paragraph.create())
      continue
    }
    const widths =
      child.type === 'table'
        ? getMarkdownTableWidths(child, children[index + 1])
        : null
    const align = markdownAlignment(child, children[index + 1])
    result.push(readBlock(child, definitions, widths, align))
    if (widths || align) index++
  }
  return result
}

function readInline(
  children: PhrasingContent[],
  definitions: Map<string, Definition>,
  applied: readonly Mark[] = Mark.none,
): Node[] {
  if (
    unknownInline.test(
      children
        .map((child) => (child.type === 'text' ? child.value : ' '))
        .join(''),
    )
  ) {
    throw new ProtectedSource('special')
  }
  const result: Node[] = []
  for (let i = 0; i < children.length; i++) {
    const child = children[i]
    switch (child.type) {
      case 'text':
        if (child.value)
          result.push(
            visualSchema.text(child.value.replace(/\r\n?/g, '\n'), applied),
          )
        break
      case 'break':
        result.push(nodes.hard_break.create(null, null, applied))
        break
      case 'inlineCode':
        if (child.value)
          result.push(
            visualSchema.text(
              child.value,
              marks.code.create().addToSet(applied),
            ),
          )
        break
      case 'mark':
        if (child.children.length === 0) throw new ProtectedSource('special')
        result.push(
          ...readInline(
            child.children,
            definitions,
            marks.highlight
              .create({ code: highlightCode(child) })
              .addToSet(applied),
          ),
        )
        break
      case 'emphasis':
      case 'strong':
      case 'delete': {
        const mark =
          marks[
            child.type === 'emphasis'
              ? 'em'
              : child.type === 'delete'
                ? 'strike'
                : 'strong'
          ]
        result.push(
          ...readInline(
            child.children,
            definitions,
            mark.create().addToSet(applied),
          ),
        )
        break
      }
      case 'link':
      case 'linkReference':
      case 'image':
      case 'imageReference': {
        const reference =
          'identifier' in child
            ? {
                identifier: child.identifier,
                label: child.label ?? child.identifier,
              }
            : null
        const target =
          'url' in child ? child : definitions.get(child.identifier)
        if (!target) throw new ProtectedSource('special')
        const title = target.title || null
        if ('children' in child) {
          if (child.children.length === 0) throw new ProtectedSource('special')
          // GFM links bare URLs when rendered. Their editable form is plain
          // text, including while a URL is being typed character by character.
          if (
            child.type === 'link' &&
            (!child.position ||
              child.position.start.offset ===
                child.children[0].position?.start.offset)
          ) {
            result.push(...readInline(child.children, definitions, applied))
            break
          }
          const mark = marks.link.create({ href: target.url, title, reference })
          result.push(
            ...readInline(child.children, definitions, mark.addToSet(applied)),
          )
        } else {
          const next = children[i + 1]
          const match =
            child.type === 'image' && next?.type === 'text'
              ? next.value.match(widthSyntax)
              : null
          const width = match && imageWidth(match[1])
          if (match && !width) throw new ProtectedSource('special')
          result.push(
            nodes.image.create(
              {
                src: target.url,
                alt: child.alt ?? '',
                title,
                width,
                reference,
              },
              null,
              applied,
            ),
          )
          if (match && next?.type === 'text') {
            i++
            const remaining = next.value
              .slice(match[0].length)
              .replace(/\r\n?/g, '\n')
            if (remaining) result.push(visualSchema.text(remaining, applied))
          }
        }
        break
      }
      case 'html': {
        const color = readTextColorTag(child.value)
        const underline = isUnderlineTag(child.value)
        if (!color && !underline) throw new ProtectedSource('html')
        const end = findStyleEnd(children, i, underline)
        if (end <= i + 1) throw new ProtectedSource('html')
        const style = underline
          ? marks.underline.create()
          : marks.text_color.create({ color })
        const content = readInline(
          children.slice(i + 1, end),
          definitions,
          style.addToSet(applied),
        )
        if (!content.length) throw new ProtectedSource('html')
        result.push(...content)
        i = end
        break
      }
      case 'inlineMath':
        throw new ProtectedSource('math')
      default:
        throw new ProtectedSource('special')
    }
  }
  return result
}
