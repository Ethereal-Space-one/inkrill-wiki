import type { Element, Root } from 'hast'
import { TaskProgress } from './taskProgress'

// GFM may wrap the checkbox in a paragraph in a loose list.
function taskValue(item: Element) {
  const classes = item.properties.className
  if (!Array.isArray(classes) || !classes.includes('task-list-item')) return
  const first = item.children.find((child) => child.type === 'element')
  const input =
    first?.tagName === 'p'
      ? first.children.find((child) => child.type === 'element')
      : first
  if (input?.tagName === 'input' && input.properties.type === 'checkbox')
    return !!input.properties.checked
}

export function rehypeOrderedListNumbers() {
  return (root: Root) => {
    function visit(
      node: Root | Element,
      prefix: string,
      parentTasks?: TaskProgress<Element>,
    ) {
      const ordered = node.type === 'element' && node.tagName === 'ol'
      const unordered = node.type === 'element' && node.tagName === 'ul'
      const tasks =
        parentTasks ??
        (ordered || unordered ? new TaskProgress<Element>() : undefined)
      let ordinal =
        ordered && typeof node.properties.start === 'number'
          ? node.properties.start
          : 1

      for (const child of node.children) {
        if (child.type !== 'element') continue
        if (tasks && child.tagName === 'li') {
          const checked = taskValue(child)
          if (checked !== undefined) tasks.add(child, checked)
        }
        if (ordered && child.tagName === 'li') {
          const number = prefix + ordinal++
          child.properties['data-ordered-number'] = number
          visit(child, number + '.', tasks)
        } else {
          visit(child, unordered ? '' : prefix, tasks)
        }
      }
      if (!parentTasks && tasks?.first) {
        const { properties } = tasks.first
        const attrs = tasks.attributes()
        if (properties.style)
          attrs.style = properties.style + '; ' + attrs.style
        Object.assign(properties, attrs)
      }
    }

    visit(root, '')
  }
}
