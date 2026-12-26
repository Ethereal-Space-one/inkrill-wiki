import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import copy from 'copy-to-clipboard'
import { Copy } from 'lucide-react'
import { EditorView } from '@codemirror/view'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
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
  line,
  content,
}: {
  view: { current: EditorView | null }
  target?: BlockSourceTarget
  line?: number
  content: string
}) {
  const { t } = useTranslation('viewer')
  const positioned = useRef<EditorView | null>(null)
  useEffect(() => {
    if (!view.current || positioned.current === view.current) return
    positioned.current = view.current
    if (!target) {
      if (!line || line <= 1) return
      const doc = view.current.state.doc
      const anchor = doc.line(Math.min(line, doc.lines)).from
      view.current.dispatch({
        selection: { anchor },
        effects: EditorView.scrollIntoView(anchor, { y: 'start', yMargin: 12 }),
      })
      return
    }
    const range = target.resolve(content)
    if (!range) {
      toast.info(t('collaboration.sourceUnavailable'))
      return
    }
    view.current.dispatch({
      selection: { anchor: range.from, head: range.to },
      scrollIntoView: true,
    })
  }, [content, target, line, view, t])
  return null
}

export default function MarkdownSource({
  onCloseAutoFocus,
  base,
  initial,
  onDraft,
  target,
  line,
  dirtyRef,
  apply,
  close,
}: {
  base: Snapshot
  initial?: string
  onDraft: (input: string | undefined) => void
  onCloseAutoFocus?: (event: Event) => void
  target?: BlockSourceTarget
  line?: number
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
  async function copySource() {
    if (!view.current || composing.current || view.current.composing) {
      toast.info(t('collaboration.finishInput'))
      return
    }
    const text = view.current.state.doc.toString()
    const original =
      text === normalized ? base.content : restoreEndings(base.content, text)
    try {
      if (await copy(original ?? text)) {
        toast.success(t('collaboration.sourceCopied'))
        return
      }
    } catch {
      // The browser can reject clipboard access.
    }
    toast.error(t('collaboration.sourceCopyError'))
  }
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
        className="max-h-[96dvh] grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(5rem,1fr)_auto_auto] gap-3 overflow-y-auto p-4 sm:max-w-3xl sm:p-6"
        data-testid="live-source"
        onKeyDownCapture={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
            e.preventDefault()
            e.stopPropagation()
            submit()
          }
        }}
      >
        <div className="space-y-1 pr-6">
          <DialogTitle>{t('collaboration.source')}</DialogTitle>
          <DialogDescription>{t('collaboration.sourceHint')}</DialogDescription>
        </div>
        <div className="h-[55dvh] max-h-full min-w-0 overflow-auto">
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
          {(target || line) && (
            <SourceSelection
              line={line}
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
        <DialogFooter className="flex-row flex-wrap items-center justify-between gap-2 sm:justify-between sm:space-x-0">
          <Button
            type="button"
            variant="outline"
            data-testid="live-source-copy"
            onClick={copySource}
          >
            <Copy aria-hidden />
            {t('collaboration.copySource')}
          </Button>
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
