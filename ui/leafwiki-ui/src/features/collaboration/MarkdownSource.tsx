import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import type { EditorView } from '@codemirror/view'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog'
import MarkdownCodeEditor from '../editor/MarkdownCodeEditor'
import { buildLineDiff } from '../history/lineDiff'
import { sameProtectedBlocks } from './protectedMarkdown'
import type { Snapshot } from './session'
import type { BlockSourceTarget } from './InlineBlocksViews'

// CodeMirror uses LF internally. A small correction must not rewrite the
// untouched lines of an imported document with mixed line endings.
function restoreEndings(original: string, edited: string) {
  const breaks = original.match(/\r\n?|\n/g) ?? []
  const first = breaks[0] ?? '\n'
  if (breaks.every((e) => e === first)) return edited.replaceAll('\n', first)
  const diff = buildLineDiff(original.replace(/\r\n?/g, '\n'), edited)
  if (diff.tooLarge) return
  return diff.lines
    .filter((l) => l.newLineNumber != null)
    .map((line, i, lines) => {
      if (i === lines.length - 1) return line.value
      return line.value + (breaks[(line.oldLineNumber ?? i + 1) - 1] ?? first)
    })
    .join('')
}

// The modal portal mounts its children after MarkdownSource's first effect.
// Resolve the selected block next to the editor, after its view is available.
function SourceSelection({
  view,
  target,
  content,
}: {
  view: { current: EditorView | null }
  target: BlockSourceTarget
  content: string
}) {
  const { t } = useTranslation('viewer')
  const positioned = useRef<EditorView | null>(null)
  useEffect(() => {
    if (!view.current || positioned.current === view.current) return
    positioned.current = view.current
    const range = target.resolve(content)
    if (!range) {
      toast.info(t('collaboration.sourceUnavailable'))
      return
    }
    view.current.dispatch({
      selection: { anchor: range.from, head: range.to },
      scrollIntoView: true,
    })
  }, [content, target, view, t])
  return null
}

export default function MarkdownSource({
  onCloseAutoFocus,
  base,
  initial,
  onDraft,
  target,
  dirtyRef,
  apply,
  close,
}: {
  base: Snapshot
  initial?: string
  onDraft: (input: string | undefined) => void
  onCloseAutoFocus?: (event: Event) => void
  target?: BlockSourceTarget
  dirtyRef: { current: boolean }
  apply: (markdown: string) => boolean
  close: () => void
}) {
  const { t } = useTranslation(['viewer', 'common'])
  const view = useRef<EditorView | null>(null)
  const composing = useRef(false)
  const [error, setError] = useState('')
  const normalized = base.content.replace(/\r\n?/g, '\n')
  // CodeMirror may still be composing when edit rights are withdrawn.
  // Read its last document before the editor's own cleanup.
  const captureOnExit = useEffectEvent(() => {
    const text = view.current?.state.doc.toString()
    if (text !== undefined) onDraft(text !== normalized ? text : undefined)
  })
  useLayoutEffect(() => () => captureOnExit(), [])
  useEffect(() => {
    dirtyRef.current = initial !== undefined && initial !== normalized
    function warn(event: BeforeUnloadEvent) {
      if (!dirtyRef.current && !composing.current) return
      event.preventDefault()
      event.returnValue = true
    }
    window.addEventListener('beforeunload', warn)
    return () => {
      window.removeEventListener('beforeunload', warn)
      dirtyRef.current = false
    }
  }, [dirtyRef, initial, normalized])
  function submit() {
    if (!view.current || composing.current || view.current.composing) {
      toast.info(t('collaboration.finishInput'))
      return
    }
    const next = restoreEndings(base.content, view.current.state.doc.toString())
    if (next === undefined) return setError(t('collaboration.rejected'))
    if (
      next !== base.content &&
      !sameProtectedBlocks(base.content, next) &&
      !window.confirm(t('collaboration.sourceProtected'))
    )
      return
    if (next !== base.content && !apply(next))
      return setError(t('collaboration.sourceUnavailable'))
    close()
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (
          !open &&
          !composing.current &&
          (!dirtyRef.current ||
            window.confirm(t('common:unsavedChangesDialog.description')))
        )
          close()
      }}
    >
      <DialogContent
        onCloseAutoFocus={onCloseAutoFocus}
        aria-describedby={undefined}
        className="sm:max-w-3xl"
        data-testid="live-source"
        onKeyDownCapture={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
            e.preventDefault()
            e.stopPropagation()
            submit()
          }
        }}
      >
        <DialogTitle>{t('collaboration.source')}</DialogTitle>
        <div className="h-[55dvh] min-w-0 overflow-auto">
          <MarkdownCodeEditor
            initialValue={initial ?? normalized}
            resetKey={base.version}
            editorViewRef={view}
            composingRef={composing}
            onChange={(text) => {
              dirtyRef.current = text !== normalized
              onDraft(dirtyRef.current ? text : undefined)
            }}
          />
          {target && (
            <SourceSelection
              target={target}
              view={view}
              content={base.content}
            />
          )}
        </div>
        {error && (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button
            type="button"
            data-testid="live-source-apply"
            onClick={submit}
          >
            {t('collaboration.applySource')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
