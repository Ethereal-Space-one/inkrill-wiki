import { DIALOG_LINK_INSERT } from '@/lib/registries'
import { useDialogsStore } from '@/stores/dialogs'
import type { EditorState } from 'prosemirror-state'
import type { EditorView } from 'prosemirror-view'
import { toast } from 'sonner'
import { selectedLinkHref, visualLink } from '../editor/visual/visualLink'
import { dispatchInline } from './inlineCommandActions'

export function openInlineLink(
  current: () => EditorView | undefined,
  state: EditorState,
  rejected: string,
) {
  const { from, to } = state.selection
  useDialogsStore.getState().openDialog(DIALOG_LINK_INSERT, {
    selectedText: state.doc.textBetween(from, to, '\n'),
    selectedHref: selectedLinkHref(state),
    onInsertLink(text: string, href: string) {
      // A change of document, selection or permission invalidates the old target.
      const view = current()
      const tr = view?.state === state && visualLink(state, text, href)
      if (!view || !tr || !dispatchInline(view, tr)) toast.error(rejected)
    },
    onCloseFocus: () => current()?.focus(),
  })
}
