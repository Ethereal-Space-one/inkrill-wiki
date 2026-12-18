import { Element } from 'hast'
import { Plugin } from 'unified'
import { visit } from 'unist-util-visit'

export function slugifyHeadline(text: string) {
  return text
    .normalize('NFKD')
    .replace(/[ßẞ]/g, 'ss')
    .toLowerCase()
    .replace(/\p{Mark}+/gu, '')
    .trim()
    .replace(/[^\p{Letter}\p{Number}\s-]/gu, '')
    .replace(/[\s_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

// A generated suffix can itself be a later heading ("A", "A", "A-1").
// Reserve every assigned ID in source order, including headings outside the TOC.
export function createHeadlineIdAllocator() {
  const nextSuffix = new Map<string, number>()
  return (text: string) => {
    const base = slugifyHeadline(text)
    if (!base) return ''
    let id = base
    let suffix = nextSuffix.get(base) ?? 1
    while (nextSuffix.has(id)) id = `${base}-${suffix++}`
    nextSuffix.set(base, suffix)
    if (id !== base) nextSuffix.set(id, 1)
    return id
  }
}

function getNodeText(node: Element): string {
  let text = ''

  visit(node, (child) => {
    if (child.type === 'text') {
      text += child.value
    }
  })

  return text
}

export const rehypeLineNumber: Plugin = () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (tree: any) => {
    const allocateId = createHeadlineIdAllocator()

    visit(tree, 'element', (node: Element) => {
      const line = node.position?.start?.line
      node.properties = node.properties || {}

      if (line && !('data-line' in node.properties)) {
        node.properties['data-line'] = String(line)
      }

      if (!/^h[1-6]$/.test(node.tagName) || 'id' in node.properties) {
        return
      }

      const id = allocateId(getNodeText(node))
      if (!id) return
      node.properties.id = id
      node.properties['data-leafwiki-generated-id'] = 'true'
    })
  }
}
