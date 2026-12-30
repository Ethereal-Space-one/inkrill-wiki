import type { Node } from 'prosemirror-model'
import type { EditorView, NodeViewConstructor } from 'prosemirror-view'
import { useCallback, useState } from 'react'
import { readVisualDraft } from '../editor/visual/model'
import { isProtected } from './protectedMarkdown'

export type BlockSourceTarget = {
  resolve(markdown: string): { from: number; to: number } | null
}

export type InlineBlock = { key: number; target: HTMLElement } & (
  | {
      kind: 'code'
      read: () => string
      subscribe: (notify: () => void) => () => void
    }
  | {
      kind: 'protected'
      node: Node
      source: BlockSourceTarget
      view: EditorView
    }
)

export type RegisterInlineBlock = (widget: InlineBlock) => () => void

// The view owns every mount point. React owns only its non-editable children.
export function useInlineBlocks() {
  const [blocks, setBlocks] = useState<InlineBlock[]>([])
  const onBlock = useCallback<RegisterInlineBlock>((block) => {
    setBlocks((current) => [...current, block])
    return () =>
      setBlocks((current) => current.filter((item) => item !== block))
  }, [])
  return { blocks, onBlock }
}

function sourceFor(view: EditorView, node: Node): BlockSourceTarget {
  return {
    resolve(markdown) {
      if (view.isDestroyed || !view.editable) return null
      // Re-evaluate the ordinal after flushing, never search for raw text.
      // Several protected blocks can have identical contents. Their parser
      // IDs and raw offsets are local to one particular draft.
      const index = view.state.doc.children.filter(isProtected).indexOf(node)
      if (index < 0) return null
      const block = readVisualDraft(markdown).blocks.filter((b) =>
        isProtected(b.node),
      )[index]
      if (
        !block ||
        block.node.attrs.source !== node.attrs.source ||
        block.node.attrs.kind !== node.attrs.kind
      )
        return null
      const offset = (end: number) =>
        markdown.slice(0, end).replace(/\r\n/g, '\n').length
      return { from: offset(block.from), to: offset(block.to) }
    },
  }
}

let nextKey = 0
export function inlineBlockViews(
  register?: RegisterInlineBlock,
): Record<string, NodeViewConstructor> {
  if (!register) return {}
  return {
    protected_block(node, view) {
      const target = view.dom.ownerDocument.createElement('section')
      target.className = 'live-protected'
      target.dataset.protectedKind = node.attrs.kind
      target.contentEditable = 'false'
      return {
        dom: target,
        destroy: register({
          kind: 'protected',
          key: nextKey++,
          node,
          target,
          source: sourceFor(view, node),
          view,
        }),
        ignoreMutation: () => true,
        stopEvent: (e) =>
          e.target instanceof Element &&
          !!e.target.closest(
            'button,a,video,audio,details,summary,[data-testid="smart-sheet"]',
          ),
      }
    },
    code_block(node, view) {
      const doc = view.dom.ownerDocument
      const dom = doc.createElement('div')
      dom.className = 'markdown-code-block live-code'
      const target = dom.appendChild(doc.createElement('div'))
      target.className =
        'markdown-code-block__actions live-block-tools not-prose print:hidden'
      target.contentEditable = 'false'
      const pre = dom.appendChild(doc.createElement('pre'))
      pre.className = 'custom-scrollbar'
      const contentDOM = pre.appendChild(doc.createElement('code'))
      let notify: (() => void) | undefined
      return {
        dom,
        contentDOM,
        destroy: register({
          kind: 'code',
          key: nextKey++,
          target,
          read: () => node.textContent,
          subscribe(listener) {
            notify = listener
            return () => {
              notify = undefined
            }
          },
        }),
        update(next) {
          if (!next.sameMarkup(node)) return false
          if (node !== next) {
            node = next
            notify?.()
          }
          return true
        },
        ignoreMutation: (m) =>
          m.type !== 'selection' && target.contains(m.target),
        stopEvent: (e) =>
          e.target instanceof Element && target.contains(e.target),
      }
    },
  }
}
