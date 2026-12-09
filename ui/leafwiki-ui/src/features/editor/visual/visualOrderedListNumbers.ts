import type { Node } from 'prosemirror-model'
import { Plugin } from 'prosemirror-state'
import { Decoration, DecorationSet } from 'prosemirror-view'
import { visualSchema } from './model'

const { ordered_list: orderedList, bullet_list: bulletList } =
  visualSchema.nodes

function listNumberDecorations(doc: Node) {
  const decorations: Decoration[] = []

  function visit(node: Node, contentStart: number, prefix: string) {
    node.forEach((child, offset, index) => {
      if (child.isLeaf || child.isTextblock) return
      const position = contentStart + offset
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

export const visualOrderedListNumbers = new Plugin<DecorationSet>({
  state: {
    init: (_config, { doc }) => listNumberDecorations(doc),
    apply: (tr, previous) =>
      tr.docChanged ? listNumberDecorations(tr.doc) : previous,
  },
  props: {
    decorations(state) {
      return this.getState(state)
    },
  },
})
