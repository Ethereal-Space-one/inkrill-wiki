import type { Transaction } from 'prosemirror-state'
import type { Node as ProseMirrorNode } from 'prosemirror-model'
import type {
  EditorView,
  NodeView,
  NodeViewConstructor,
} from 'prosemirror-view'
import { getProtectedBlockRange, type VisualDraft } from './model'

export type VisualWidget =
  | { kind: 'image'; target: HTMLElement; node: ProseMirrorNode }
  | {
      kind: 'protected'
      target: HTMLElement
      node: ProseMirrorNode
      openSource(): void
    }

let nextTaskId = 0

export function visualNodeViews(
  draft: VisualDraft,
  addWidget: (widget: VisualWidget) => () => void,
  openSource: (from: number, to: number) => void,
  reportFailure: () => void,
  dispatchFormat: (tr: Transaction) => boolean,
): Record<string, NodeViewConstructor> {
  return {
    image(node, view) {
      const target = view.dom.ownerDocument.createElement('span')
      target.className = 'visual-editor__image'
      return widgetView(target, addWidget({ kind: 'image', node, target }))
    },
    protected_block(node, view) {
      const target = view.dom.ownerDocument.createElement('section')
      target.className = 'visual-editor__protected'
      return widgetView(
        target,
        addWidget({
          kind: 'protected',
          node,
          target,
          openSource() {
            const range = getProtectedBlockRange(
              draft,
              view.state.doc,
              node.attrs.id,
            )
            if (range) openSource(range.from, range.to)
            else reportFailure()
          },
        }),
      )
    },
    list_item: (node, view, getPos) =>
      taskItem(node, view, getPos, dispatchFormat),
  }
}

function widgetView(dom: HTMLElement, destroy: () => void): NodeView {
  dom.contentEditable = 'false'
  return {
    dom,
    destroy,
    ignoreMutation: () => true,
    stopEvent(event) {
      return (
        event.target instanceof Element &&
        !!event.target.closest('button, a, audio, video, iframe')
      )
    },
  }
}

export function taskItem(
  node: ProseMirrorNode,
  view: EditorView,
  getPos: () => number | undefined,
  dispatchFormat: (tr: Transaction) => boolean,
): NodeView {
  const dom = view.dom.ownerDocument.createElement('li')
  const checkbox = dom.appendChild(dom.ownerDocument.createElement('input'))
  checkbox.type = 'checkbox'
  checkbox.contentEditable = 'false'
  const contentDOM = dom.appendChild(dom.ownerDocument.createElement('div'))

  function render(item: ProseMirrorNode) {
    const { checked } = item.attrs
    checkbox.hidden = checked === null
    checkbox.checked = checked === true
    dom.classList.toggle('visual-editor__task', checked !== null)
  }

  checkbox.addEventListener('mousedown', (event) => event.preventDefault())
  checkbox.addEventListener('change', () => {
    const position = getPos()
    if (position === undefined) return
    const accepted = dispatchFormat(
      view.state.tr.setNodeMarkup(position, undefined, {
        ...node.attrs,
        checked: checkbox.checked,
      }),
    )
    render(node)
    // Only a successful local completion pulses, never a reload or peer edit.
    if (
      accepted &&
      checkbox.checked &&
      window.matchMedia?.('(prefers-reduced-motion: no-preference)').matches
    ) {
      checkbox.animate?.(
        [
          {
            boxShadow:
              '0 0 0 1px color-mix(in srgb, var(--color-brand) 32%, transparent)',
          },
          { boxShadow: '0 0 0 6px transparent' },
        ],
        { duration: 230, easing: 'ease-out' },
      )
    }
  })
  // The editable text alongside the checkbox is its accessible label.
  const label = `visual-task-${nextTaskId++}`
  contentDOM.id = label
  checkbox.setAttribute('aria-labelledby', label)
  render(node)
  return {
    dom,
    contentDOM,
    update(item) {
      if (item.type !== node.type) return false
      node = item
      render(node)
      return true
    },
    ignoreMutation: (mutation) => !contentDOM.contains(mutation.target),
    stopEvent: (event) => event.target === checkbox,
  }
}
