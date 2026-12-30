import {
  readLayoutBlock,
  type LayoutValue,
} from '../collaboration/LayoutBlockSource'
import { normalizeMarkdownBlocks } from './normalizeMarkdownBlocks'

// Use the same source for document headings and the reader. Card headings
// belong to the card and must not consume IDs allocated to the outer page.
export function prepareLayoutMarkdown(content: string) {
  if (!content.includes(':::inkrill-')) return
  const blocks = new Map<number, LayoutValue>()
  const source = normalizeMarkdownBlocks(content, (raw, line) => {
    const value = readLayoutBlock(raw)
    if (!value) return false
    blocks.set(line, value)
    return true
  })
  if (blocks.size) return { source, blocks }
}
