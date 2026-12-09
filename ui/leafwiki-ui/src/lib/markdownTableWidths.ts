import type { Table } from 'mdast'
import type { Position } from 'unist'

export const MIN_MARKDOWN_TABLE_WIDTH = 48
export const DEFAULT_MARKDOWN_TABLE_WIDTH = 80
export const MAX_MARKDOWN_TABLE_WIDTH = 4096

export function isMarkdownTableWidth(width: number) {
  return (
    Number.isInteger(width) &&
    width >= MIN_MARKDOWN_TABLE_WIDTH &&
    width <= MAX_MARKDOWN_TABLE_WIDTH
  )
}

export function parseMarkdownTableWidths(comment: string): number[] | null {
  const match = /^<!-- leafwiki:table-widths=([0-9,]+) -->$/.exec(
    comment.trim(),
  )
  if (!match) return null
  const values = match[1].split(',')
  const widths = values.map(Number)
  return widths.every(
    (width, index) =>
      String(width) === values[index] &&
      (width === 0 || isMarkdownTableWidth(width)),
  )
    ? widths
    : null
}

export function formatMarkdownTableWidths(widths: number[]): string {
  return `<!-- leafwiki:table-widths=${widths.join(',')} -->`
}

export function getMarkdownTableWidths(
  table: Table,
  next: { type: string; position?: Position; value?: unknown } | undefined,
): number[] | null {
  if (
    !table.position ||
    next?.type !== 'html' ||
    typeof next.value !== 'string' ||
    !next.position ||
    next.position.start.line !== table.position.end.line + 1 ||
    next.position.end.line !== next.position.start.line
  ) {
    return null
  }
  const widths = parseMarkdownTableWidths(next.value)
  return widths?.length === table.children[0]?.children.length ? widths : null
}
