import {
  DEFAULT_MARKDOWN_TABLE_WIDTH,
  getMarkdownTableWidths,
} from '@/lib/markdownTableWidths'
import type { Root as HtmlRoot } from 'hast'
import type { Root as MarkdownRoot } from 'mdast'
import { visit } from 'unist-util-visit'
import type { VFile } from 'vfile'

type TableWidthIndex = Map<number, number[]>

declare module 'vfile' {
  interface DataMap {
    markdownTableWidths: TableWidthIndex
  }
}

export function remarkCollectTableWidths() {
  return (tree: MarkdownRoot, file: VFile) => {
    const widthsByOffset = new Map<number, number[]>()
    visit(tree, 'table', (table, index, parent) => {
      const offset = table.position?.start.offset
      if (!parent || index === undefined || offset === undefined) return

      const widths = getMarkdownTableWidths(table, parent.children[index + 1])
      widthsByOffset.set(
        offset,
        widths ?? table.children[0].children.map(() => 0),
      )
    })
    file.data.markdownTableWidths = widthsByOffset
  }
}

export function rehypeApplyTableWidths() {
  return (tree: HtmlRoot, file: VFile) => {
    const widthsByOffset = file.data.markdownTableWidths
    if (!widthsByOffset?.size) return

    // Only tables claimed by the Markdown parser can get generated styles.
    // Raw HTML has already passed through the normal sanitizer.
    visit(tree, 'element', (table) => {
      const offset = table.position?.start.offset
      if (table.tagName !== 'table' || offset === undefined) return
      const widths = widthsByOffset.get(offset)
      if (!widths) return
      if (!widths.some((width) => width > 0)) {
        // Use the same minimum cell width as the live editor at screen
        // sizes. Keep print layout and user-provided HTML untouched.
        table.properties.dataMarkdownColumns = widths.length
        return
      }

      const minimum = widths.reduce(
        (total, width) => total + (width || DEFAULT_MARKDOWN_TABLE_WIDTH),
        0,
      )
      const sizing = widths.includes(0)
        ? `width:100%;min-width:${minimum}px`
        : `width:${minimum}px`
      table.properties.style = `max-width:none;table-layout:fixed;overflow-wrap:anywhere;${sizing}`
      table.children.unshift({
        type: 'element',
        tagName: 'colgroup',
        properties: {},
        children: widths.map((width) => ({
          type: 'element',
          tagName: 'col',
          properties: width ? { style: `width:${width}px` } : {},
          children: [],
        })),
      })
    })
  }
}
