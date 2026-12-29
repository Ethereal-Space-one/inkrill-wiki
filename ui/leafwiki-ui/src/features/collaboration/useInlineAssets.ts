import type { AssetPickerMode } from '../assets/AssetManager'
import { useRef, type ClipboardEvent, type DragEvent } from 'react'
import { TextSelection, type EditorState } from 'prosemirror-state'
import { DIALOG_ASSET_MANAGER } from '@/lib/registries'
import { useDialogsStore } from '@/stores/dialogs'
import { getClipboardFiles } from '../editor/documentAssets'
import { useConfigStore } from '@/stores/config'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { formatAssetMarkdown, isEmbeddableAsset } from '@/lib/assetMarkdown'
import {
  notifyUploaded,
  uploadAssetBatch,
  type UploadSummary,
} from '../assets/assetBatch'
import { inlineAssetReferences } from './inlineAssetReferences'
import { inlineTargetStatus } from './inlineCommandTarget'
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
  const { t } = useTranslation('assets')
  const limit = useConfigStore((s) => s.maxAssetUploadSizeBytes)
  const pending = useRef<{ origin: EditorState; files: File[] } | null>(null)
  const summary = useRef<UploadSummary | undefined>(undefined)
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
    const original = session.current?.commandView()
    if (!original) return
    const { state } = original
    // File management and explicit reference actions work without a caret.
    // Never treat opening or closing the manager as choosing an insertion site.
    const placed = inlineTargetStatus(original) === 'ready'
    if (mode !== 'files' && !placed) return
    useDialogsStore.getState().openDialog(DIALOG_ASSET_MANAGER, {
      pageId,
      mode,
      references: inlineAssetReferences(state, () =>
        session.current?.commandView(),
      ),
      isRenamingRef: renaming,
      onInsert: (markdown: string) =>
        placed &&
        inlineTargetStatus(session.current?.commandView(), state) === 'ready' &&
        insert(state, markdown),
      onCloseFocus: () => {
        const view = session.current?.commandView()
        if (!view || view !== original) return
        if (!placed && (view.state === state || view.state.selection.empty))
          return
        view.focus()
        // ProseMirror ignores scroll requests while the picker owns focus.
        if (!view.state.selection.empty)
          view.dispatch(view.state.tr.scrollIntoView())
      },
    })
  }

  async function uploadFiles(files: File[], origin: EditorState) {
    if (pending.current?.origin === origin) {
      pending.current.files.push(...files)
      return
    }
    const owner = session.current
    const batch = { origin, files }
    pending.current = batch
    const uploaded = await uploadAssetBatch(
      pageId,
      files,
      limit,
      false,
      ({ file, message, retry }) => {
        toast.error(file.name + ' · ' + message, {
          duration: 12000,
          action: retry
            ? {
                label: t('manager.retry'),
                onClick: () => {
                  // The retry belongs to the original page and selection.
                  if (
                    owner &&
                    session.current === owner &&
                    owner.commandView()
                  ) {
                    void uploadFiles([file], origin)
                  } else toast.info(t('item.outdated'))
                },
              }
            : undefined,
        })
      },
    )
    if (pending.current === batch) pending.current = null
    if (!uploaded.length) return
    const markdown = uploaded
      .map(({ path, name, file }) =>
        formatAssetMarkdown(path, name, isEmbeddableAsset(name, file.type)),
      )
      .join('\n\n')
    const inserted = insert(origin, markdown)
    summary.current = notifyUploaded(uploaded, !inserted, summary.current)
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
