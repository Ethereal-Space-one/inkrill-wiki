import { isolateHistory } from '@codemirror/commands'
import type { EditorView } from '@codemirror/view'
import { ClipboardEvent, DragEvent, RefObject, useCallback } from 'react'
import {
  getClipboardFiles,
  useDocumentAssetUpload,
  useDocumentAssetUploadFeedback,
} from './documentAssets'

type Options = {
  editorViewRef: RefObject<EditorView | null>
  pageId: string
  onDocChange: (view: EditorView) => void
}

export function useEditorFileUpload({
  editorViewRef,
  pageId,
  onDocChange,
}: Options) {
  const uploadAsset = useDocumentAssetUpload(pageId)
  const notifyUpload = useDocumentAssetUploadFeedback()

  const uploadFiles = useCallback(
    async (files: File[], dropPos?: number) => {
      const origin = editorViewRef.current
      for (const [index, file] of files.entries()) {
        const markdown = await uploadAsset(file)
        if (!markdown) continue

        if (
          !origin ||
          editorViewRef.current !== origin ||
          origin.state.readOnly
        ) {
          notifyUpload(file.name, false)
          continue
        }

        // Only the first file uses the drop point. Later files follow the
        // cursor advanced by the previous insertion, just like pasted files.
        const from =
          index === 0 && dropPos !== undefined
            ? Math.min(dropPos, origin.state.doc.length)
            : origin.state.selection.main.from
        origin.dispatch({
          changes: { from, insert: markdown },
          selection: { anchor: from + markdown.length },
          annotations: isolateHistory.of('full'),
        })

        onDocChange(origin)
        origin.focus()
        notifyUpload(file.name, true)
      }
    },
    [editorViewRef, notifyUpload, onDocChange, uploadAsset],
  )

  const handlePaste = useCallback(
    async (event: ClipboardEvent<HTMLDivElement>) => {
      const files = getClipboardFiles(event.clipboardData)
      if (!files.length) return

      event.preventDefault()
      event.stopPropagation()
      await uploadFiles(files)
    },
    [uploadFiles],
  )

  const handleDrop = useCallback(
    async (event: DragEvent<HTMLDivElement>) => {
      const files = Array.from(event.dataTransfer?.files ?? [])
      if (!files.length) return

      event.preventDefault()
      event.stopPropagation()

      const view = editorViewRef.current
      const dropPos =
        view?.posAtCoords({ x: event.clientX, y: event.clientY }) ??
        view?.state.selection.main.from
      await uploadFiles(files, dropPos)
    },
    [editorViewRef, uploadFiles],
  )

  return { handlePaste, handleDrop }
}
