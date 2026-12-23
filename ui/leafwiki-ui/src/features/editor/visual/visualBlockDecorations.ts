import type { Node } from 'prosemirror-model'
import { Plugin } from 'prosemirror-state'
import { Decoration, DecorationSet } from 'prosemirror-view'
import { visualSchema } from './model'

const { ordered_list: orderedList, bullet_list: bulletList } =
  visualSchema.nodes

function blockDecorations(doc: Node) {
  const decorations: Decoration[] = []

  function visit(node: Node, contentStart: number, prefix: string) {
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

      visit(child, position + 1, childPrefix)
    })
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
