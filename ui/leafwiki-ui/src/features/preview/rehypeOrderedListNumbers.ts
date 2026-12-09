import type { Element, Root } from 'hast'

export function rehypeOrderedListNumbers() {
  return (root: Root) => {
    function visit(node: Root | Element, prefix: string) {
      const ordered = node.type === 'element' && node.tagName === 'ol'
      const unordered = node.type === 'element' && node.tagName === 'ul'
      let ordinal =
        ordered && typeof node.properties.start === 'number'
          ? node.properties.start
          : 1

      for (const child of node.children) {
        if (child.type !== 'element') continue
        if (ordered && child.tagName === 'li') {
          const number = prefix + ordinal++
          child.properties['data-ordered-number'] = number
          visit(child, number + '.')
        } else {
          visit(child, unordered ? '' : prefix)
        }
      }
    }

    visit(root, '')
  }
}
