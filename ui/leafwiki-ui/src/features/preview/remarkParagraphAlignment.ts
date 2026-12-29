import type { Root } from 'mdast'
import { visit } from 'unist-util-visit'
import { markdownAlignment } from '@/lib/markdownParagraphAlignment'

export function remarkParagraphAlignment() {
  return (tree: Root) => {
    visit(tree, ['paragraph', 'heading'], (node, index, parent) => {
      if (
        index == null ||
        !parent ||
        (node.type !== 'paragraph' && node.type !== 'heading')
      )
        return
      const align = markdownAlignment(node, parent.children[index + 1])
      if (!align) return
      const data = (node.data ??= {})
      data.hProperties = { ...data.hProperties, style: `text-align: ${align}` }
    })
  }
}
