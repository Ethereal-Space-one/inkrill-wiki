import type { AssetPickerMode } from '../assets/AssetManager'
import { useRef, type ClipboardEvent, type DragEvent } from 'react'
import { TextSelection, type EditorState } from 'prosemirror-state'
import { DIALOG_ASSET_MANAGER } from '@/lib/registries'
import { useDialogsStore } from '@/stores/dialogs'
import {
  getClipboardFiles,
  useDocumentAssetUpload,
  useDocumentAssetUploadFeedback,
} from '../editor/documentAssets'
import { clipboardTemplate } from './livePaste'
import { markdownSlice } from '../editor/visual/visualInput'
import { hasTableSpans } from '../editor/visual/visualTablePaste'
import {
  commandTarget,
  dispatchInline,
  type CommandSession,
} from './inlineCommandActions'

export function useInlineAssets(
  pageId: string,
  session: { current: CommandSession | null },
) {
  const upload = useDocumentAssetUpload(pageId)
  const notify = useDocumentAssetUploadFeedback()
  const renaming = useRef(false)

  function insert(origin: EditorState, markdown: string) {
    const view = commandTarget(session.current, origin)
    if (!view) return false
    try {
      const slice = markdownSlice(markdown)
      if (!slice.size) return false
      const tr = view.state.tr.replaceSelection(slice)
      return tr.docChanged && dispatchInline(view, tr.scrollIntoView())
    } catch {
      return false
    }
  }

  function picker(mode: AssetPickerMode) {
    const state = session.current?.commandView()?.state
    if (!state) return
    useDialogsStore.getState().openDialog(DIALOG_ASSET_MANAGER, {
      pageId,
      mode,
      isRenamingRef: renaming,
      onInsert: (markdown: string) => insert(state, markdown),
      onCloseFocus: () => session.current?.commandView()?.focus(),
    })
  }

  async function uploadFiles(files: File[], origin: EditorState) {
    const uploaded = []
    for (const file of files) {
      const text = await upload(file)
      if (text) uploaded.push({ file, text })
    }
    // If the user moved on or a collaborator changed the target, leave
    // the files in the manager instead of replacing a new selection.
    const inserted =
      uploaded.length > 0 &&
      insert(origin, uploaded.map((x) => x.text).join('\n\n'))
    for (const { file } of uploaded) notify(file.name, inserted)
  }

  return {
    picker,
    onPasteCapture(e: ClipboardEvent) {
      const data = e.clipboardData
      const files = getClipboardFiles(data)
      if (
        !files.length ||
        data.getData('text/plain') ||
        data.getData('text/markdown')
      )
        return
      const html = data.getData('text/html')
      if (
        html &&
        (hasTableSpans(html) ||
          clipboardTemplate(html).content.textContent.trim())
      )
        return
      e.preventDefault()
      e.stopPropagation()
      const view = session.current?.commandView()
      if (view) void uploadFiles(files, view.state)
    },
    onDragOverCapture(e: DragEvent) {
      if (e.dataTransfer.types.includes('Files')) e.preventDefault()
    },
    onDropCapture(e: DragEvent) {
      const files = Array.from(e.dataTransfer.files)
      if (!files.length) return
      e.preventDefault()
      e.stopPropagation()
      const view = session.current?.commandView()
      if (!view) return
      const point = view.posAtCoords({ left: e.clientX, top: e.clientY })
      if (!point) return
      view.dispatch(
        view.state.tr.setSelection(
          TextSelection.near(view.state.doc.resolve(point.pos)),
        ),
      )
      void uploadFiles(files, view.state)
    },
  }
}
