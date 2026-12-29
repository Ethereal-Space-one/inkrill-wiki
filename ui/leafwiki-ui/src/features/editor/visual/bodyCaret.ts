import type { Node } from 'prosemirror-model'
import { Selection } from 'prosemirror-state'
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
