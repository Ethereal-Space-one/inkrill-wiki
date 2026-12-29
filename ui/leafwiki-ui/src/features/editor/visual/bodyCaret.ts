import type { Node } from 'prosemirror-model'
import { Selection, TextSelection } from 'prosemirror-state'
import type { EditorView } from 'prosemirror-view'

function startsWithTitle(doc: Node) {
  const first = doc.firstChild
  return (
    first?.type === doc.type.schema.nodes.heading && first.attrs.level === 1
  )
}

// A bare H1 is also a real Markdown block. Give the browser a separate
// caret target below it, just like the temporary paragraph after Enter.
// Keep this out of the parsed source spans and the undo stack.
export function withBodyLine(doc: Node) {
  if (doc.childCount !== 1 || !startsWithTitle(doc)) return doc
  return doc.type.create(null, [
    doc.firstChild!,
    doc.type.schema.nodes.paragraph.create(),
  ])
}

export function focusDocumentBody(
  view: EditorView,
  generated = false,
): boolean {
  if (
    view.isDestroyed ||
    !view.editable ||
    view.composing ||
    view.dom.closest('[hidden]')
  )
    return false
  const { doc, tr } = view.state
  const title = startsWithTitle(doc) ? doc.firstChild : null
  // Backspace can remove the temporary line while editing.
  if (title && doc.childCount === 1)
    tr.insert(title.nodeSize, doc.type.schema.nodes.paragraph.create())
  const selection = Selection.findFrom(
    tr.doc.resolve(title?.nodeSize ?? 0),
    1,
    true,
  )
  if (!selection) return false
  if (generated && title) tr.setMeta('liveGeneratedHeading', true)
  view.dispatch(tr.setSelection(selection).setMeta('addToHistory', false))
  view.focus()
  return view.hasFocus()
}

// Only claim a plain click on the unused area of a title-only editor.
// In particular leave text, drag selections, and native touch gestures alone.
export function clickBelowTitle(view: EditorView, event: MouseEvent) {
  if (
    event.target !== view.dom ||
    event.button !== 0 ||
    event.shiftKey ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    !view.state.selection.empty
  )
    return false
  const { doc } = view.state
  if (!startsWithTitle(doc) || doc.childCount > 2) return false
  if (
    doc.childCount === 2 &&
    (doc.lastChild!.type !== doc.type.schema.nodes.paragraph ||
      doc.lastChild!.content.size !== 0)
  )
    return false
  const title = view.dom.firstElementChild
  if (!title || event.clientY < title.getBoundingClientRect().bottom)
    return false
  return focusDocumentBody(view)
}

// On refocus Chrome can leave the native caret at the start of the document
// until after the first keystroke. Only repair a missed plain mouse click
// when the hit test and the actual paragraph agree on a different block.
export function restoreClickedCaret(view: EditorView, event: MouseEvent) {
  if (
    event.defaultPrevented ||
    event.detail !== 1 ||
    event.button !== 0 ||
    event.shiftKey ||
    event.ctrlKey ||
    event.altKey ||
    event.metaKey ||
    ('pointerType' in event && event.pointerType !== 'mouse') ||
    !(event.target instanceof HTMLElement) ||
    !view.hasFocus() ||
    !(view.state.selection instanceof TextSelection)
  )
    return false
  const line = event.target.closest('p,h1,h2,h3,h4,h5,h6')
  const native = view.dom.ownerDocument.getSelection()
  if (
    !line ||
    !native?.isCollapsed ||
    !view.dom.contains(native.anchorNode) ||
    line.contains(native.anchorNode)
  )
    return false
  const hit = view.posAtCoords({ left: event.clientX, top: event.clientY })
  if (!hit) return false
  const pos = view.state.doc.resolve(hit.pos)
  if (!pos.parent.isTextblock || view.nodeDOM(pos.before()) !== line)
    return false
  view.dispatch(
    view.state.tr
      .setSelection(TextSelection.create(view.state.doc, pos.pos))
      .setMeta('addToHistory', false),
  )
  view.focus()
  return true
}
