import { Component, Suspense, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type {
  DocumentEditorHandle,
  DocumentEditorProps,
} from './documentEditor'
import type { EditorMode } from './editorModes'
import { usePageEditorStore } from './pageEditorStore'

type Props = Omit<DocumentEditorProps, 'initialValue'> & {
  mode: EditorMode
  connect: (handle: DocumentEditorHandle | null) => void
  onError: () => void
}

class ModeErrorBoundary extends Component<
  { onError: () => void; children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch() {
    this.props.onError()
  }

  render() {
    return this.state.failed ? null : this.props.children
  }
}

export function EditorModeSurface({ mode, connect, onError, ...props }: Props) {
  const { t } = useTranslation('editor')
  // Each mode starts from the live draft without replacing the page session.
  const [initialValue] = useState(() => usePageEditorStore.getState().content)

  return (
    <ModeErrorBoundary onError={onError}>
      <Suspense fallback={<p role="status">{t('mode.loading')}</p>}>
        {mode.render({ ...props, initialValue }, connect)}
      </Suspense>
    </ModeErrorBoundary>
  )
}
