import { parseMarkdown } from '@/lib/parseMarkdown'
import { visit } from 'unist-util-visit'
import { createHeadlineIdAllocator } from './rehypeLineNumber'

export type TocEntry = {
  level: 1 | 2 | 3
  text: string
  id: string
}

export function extractTocEntries(markdown: string): TocEntry[] {
  // Use the editor's Markdown grammar so that quoted, Setext and indented
  // headings consume the same IDs as in the document, but code fences do not.
  if (!/[#=-]/.test(markdown)) return []
  const entries: TocEntry[] = []
  const allocateId = createHeadlineIdAllocator()
  visit(parseMarkdown(markdown), 'heading', (heading) => {
    let text = ''
    visit(heading, (node) => {
      if (
        node.type === 'text' ||
        node.type === 'inlineCode' ||
        node.type === 'inlineMath'
      )
        text += node.value
    })
    text = text.trim()
    const id = allocateId(text)
    const level = heading.depth
    if (id && (level === 1 || level === 2 || level === 3))
      entries.push({ level, text, id })
  })
  return entries
}
