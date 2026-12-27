import type { Node } from 'prosemirror-model'
import { Plugin } from 'prosemirror-state'
import { Decoration, DecorationSet } from 'prosemirror-view'
import { TaskProgress } from '../../preview/taskProgress'
import { visualSchema } from './model'

const { ordered_list: orderedList, bullet_list: bulletList } =
  visualSchema.nodes

function blockDecorations(doc: Node) {
  const decorations: Decoration[] = []

  function visit(
    node: Node,
    contentStart: number,
    prefix: string,
    parentTasks?: TaskProgress<{ from: number; to: number }>,
  ) {
    const list = node.type === orderedList || node.type === bulletList
    const tasks =
      parentTasks ??
      (list ? new TaskProgress<{ from: number; to: number }>() : undefined)
    node.forEach((child, offset, index) => {
      const position = contentStart + offset
      // Previews have source line attributes. Mark just the blocks that need
      // the same spacing in the editor, without changing the document itself.
      const previous = index > 0 ? node.child(index - 1) : null
      if (
        previous?.type === visualSchema.nodes.heading ||
        previous?.type === visualSchema.nodes.horizontal_rule
      ) {
        decorations.push(
          Decoration.node(position, position + child.nodeSize, {
            'data-block-spacing': '',
          }),
        )
      }
      if (child.isLeaf || child.isTextblock) return
      if (list && typeof child.attrs.checked === 'boolean') {
        tasks?.add(
          { from: position, to: position + child.nodeSize },
          child.attrs.checked,
        )
      }
      let childPrefix = node.type === bulletList ? '' : prefix

      if (node.type === orderedList) {
        childPrefix += String(Number(node.attrs.order) + index)
        decorations.push(
          Decoration.node(position, position + child.nodeSize, {
            'data-ordered-number': childPrefix,
          }),
        )
        childPrefix += '.'
      }

      visit(child, position + 1, childPrefix, tasks)
    })
    if (!parentTasks && tasks?.first) {
      const { from, to } = tasks.first
      decorations.push(Decoration.node(from, to, tasks.attributes()))
    }
  }

  visit(doc, 0, '')
  return DecorationSet.create(doc, decorations)
}

export const visualBlockDecorations = new Plugin<DecorationSet>({
  state: {
    init: (_config, { doc }) => blockDecorations(doc),
    apply: (tr, previous) =>
      tr.docChanged ? blockDecorations(tr.doc) : previous,
  },
  props: {
    decorations(state) {
      return this.getState(state)
    },
  },
})
