import { useConfigStore } from '@/stores/config'
import { createElement, lazy, type ReactNode } from 'react'
import { useShallow } from 'zustand/react/shallow'
import type {
  DocumentEditorHandle,
  DocumentEditorProps,
} from './documentEditor'
import MarkdownEditor from './MarkdownEditor'

export const markdownEditorMode = 'markdown'

export type EditorMode = {
  id: string
  label: string
  available?: (config: ReturnType<typeof useConfigStore.getState>) => boolean
  render: (
    props: DocumentEditorProps,
    connect: (handle: DocumentEditorHandle | null) => void,
  ) => ReactNode
}

export const sourceEditorMode: EditorMode = {
  id: markdownEditorMode,
  label: 'mode.markdown',
  render: (props, connect) =>
    createElement(MarkdownEditor, {
      pageId: props.pageId,
      initialValue: props.initialValue,
      historyBridge: props.historyBridge,
      onChange: props.onChange,
      ref: connect,
    }),
}

const VisualEditor = lazy(() => import('@/lib/registries/VisualDocumentEditor'))
const visual: EditorMode = {
  id: 'visual',
  label: 'mode.visual',
  available: (config) => config.enableVisualEditor,
  render: (props, connect) =>
    createElement(VisualEditor, { ...props, ref: connect }),
}

const modes = [visual, sourceEditorMode]

export function useEditorModes(): EditorMode[] {
  return useConfigStore(
    useShallow((config) =>
      modes.filter((mode) => mode.available?.(config) ?? true),
    ),
  )
}
