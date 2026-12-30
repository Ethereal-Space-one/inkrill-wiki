import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Trash2 } from 'lucide-react'
import type { EditorState } from 'prosemirror-state'
import type { Node } from 'prosemirror-model'
import type { EditorView } from 'prosemirror-view'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { Textarea } from '@/components/ui/textarea'
import { useResolvedDesignMode } from '@/useApplyDesignMode'
import {
  useMermaidInjector,
  type MermaidRenderError,
} from '../preview/useMermaidInjector'
import { PlantUmlPreview } from '../preview/PlantUmlPreview'
import { plantError, plantExample } from '../preview/PlantUmlSource'
import { GraphEditor } from './GraphEditor'
import { initialGraph } from './GraphSource'
import {
  writeDiagram,
  type DiagramKind,
  type DiagramValue,
} from './DiagramSource'
import { applyStructured } from './StructuredBlockCommands'
import { additionIcons } from './inlineAdditionCommands'
import type { CommandSession } from './inlineCommandActions'

type Props = {
  kind: DiagramKind
  view: EditorView
  state: EditorState
  onClose: () => void
} & (
  | { original: Node; initial: DiagramValue; session?: never }
  | {
      session: { current: CommandSession | null }
      initial?: never
      original?: never
    }
)

type Result = { code: string; error: MermaidRenderError | null }

function MermaidPreview({
  code,
  report,
}: {
  code: string
  report: (result: Result) => void
}) {
  const containerRef = useRef<HTMLDivElement>(null)
  const sandboxRef = useRef<HTMLDivElement>(null)
  const mode = useResolvedDesignMode()
  const complete = useCallback(
    (error: MermaidRenderError | null) => report({ code, error }),
    [code, report],
  )
  useMermaidInjector({
    containerRef,
    sandboxRef,
    code,
    theme: mode === 'dark' ? 'dark' : 'default',
    onError: complete,
  })
  return (
    <>
      <div
        ref={containerRef}
        className="custom-scrollbar min-w-0 overflow-auto"
      />
      <div
        ref={sandboxRef}
        aria-hidden
        className="pointer-events-none invisible absolute inset-0 overflow-hidden"
      />
    </>
  )
}

export function DiagramDialog({
  kind,
  view,
  state,
  original,
  initial,
  session,
  onClose,
}: Props) {
  const { t } = useTranslation('editor')
  const Icon = additionIcons[kind]
  const visual = kind === 'mindmap' || kind === 'flowchart'
  const plant = kind === 'plantuml'
  const [start] = useState(
    () =>
      initial?.code ??
      (visual
        ? initialGraph(kind)
        : plant
          ? plantExample
          : t('diagrams.example')),
  )
  const [code, setCode] = useState<string | null>(start)
  const [preview, setPreview] = useState(start)
  const [result, setResult] = useState<Result>()
  const [confirm, setConfirm] = useState(false)
  const [stale, setStale] = useState(false)
  const value: DiagramValue = { kind, code: code ?? '', fence: initial?.fence }
  const safe = !!writeDiagram(value)
  const ready = safe && (plant || preview === code)
  const valid =
    ready &&
    (plant ? !plantError(value.code) : result?.code === code && !result?.error)
  const problem = !safe
    ? t(visual ? 'diagrams.nodesRequired' : 'diagrams.invalid')
    : !plant && result?.code === code
      ? result.error?.message
      : undefined
  useEffect(() => {
    if (plant || !code || !safe || code === preview) return
    const handle = window.setTimeout(() => setPreview(code), 220)
    return () => window.clearTimeout(handle)
  }, [plant, code, safe, preview])
  function current() {
    return (
      !view.isDestroyed &&
      view.editable &&
      !view.composing &&
      !view.dom.closest('[hidden]') &&
      (!session || session.current?.commandView() === view)
    )
  }
  function commit(remove: boolean) {
    if (!remove && !valid) return
    if (
      !current() ||
      view.state !== state ||
      !applyStructured(view, state, remove ? null : value, original)
    ) {
      setStale(true)
      return
    }
    onClose()
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent
        className="w-[calc(100%-1.25rem)] max-w-4xl gap-4 rounded-2xl p-4 sm:p-6"
        data-testid="diagram-dialog"
        aria-describedby={undefined}
        onCloseAutoFocus={(e) => {
          e.preventDefault()
          if (current()) view.focus()
        }}
      >
        <DialogTitle className="flex items-center gap-2 pe-8 text-base">
          <Icon aria-hidden className="size-4" />
          {t(`diagrams.${kind}`)}
        </DialogTitle>
        <div
          className={confirm ? 'hidden' : 'grid min-w-0 gap-4 md:grid-cols-2'}
        >
          <div className="min-w-0 text-sm">
            {visual ? (
              <GraphEditor kind={kind} initialCode={start} onChange={setCode} />
            ) : (
              <label className="grid min-w-0 gap-2">
                <span className="text-muted-foreground text-xs font-medium">
                  {t('diagrams.source')}
                </span>
                <Textarea
                  autoCapitalize="off"
                  spellCheck={false}
                  data-testid="diagram-code"
                  dir="ltr"
                  className="bg-muted/25 min-h-36 resize-y rounded-lg p-3 font-mono text-base leading-relaxed md:min-h-64 md:text-sm"
                  rows={8}
                  value={code ?? ''}
                  onChange={(e) => setCode(e.target.value)}
                />
                <span className="text-muted-foreground text-xs leading-relaxed">
                  {t(plant ? 'diagrams.offline' : 'diagrams.mermaidHint')}
                </span>
              </label>
            )}
          </div>
          <section className="flex min-w-0 flex-col gap-2">
            <h3 className="text-muted-foreground text-xs font-medium">
              {t('diagrams.preview')}
            </h3>
            <div
              data-testid="diagram-preview"
              aria-busy={!problem && !valid && !plant}
              className="border-border relative grid min-h-32 min-w-0 flex-1 grid-cols-[minmax(0,1fr)] overflow-auto rounded-lg border p-3 content-[safe_center] md:max-h-[60dvh]"
            >
              {ready &&
                (plant ? (
                  <PlantUmlPreview code={value.code} />
                ) : (
                  <MermaidPreview
                    key={preview}
                    code={preview}
                    report={setResult}
                  />
                ))}
              {problem ? (
                <div role="alert" className="text-destructive text-sm">
                  <strong>{t('diagrams.check')}</strong>
                  <p className="mt-2 max-h-36 overflow-auto font-mono text-xs wrap-anywhere whitespace-pre-wrap">
                    {problem}
                  </p>
                </div>
              ) : (
                !valid &&
                !plant && (
                  <div
                    role="status"
                    className="text-muted-foreground py-4 text-center text-sm"
                  >
                    {t('diagrams.rendering')}
                  </div>
                )
              )}
            </div>
          </section>
        </div>
        {confirm && (
          <p role="alert" className="text-sm">
            {t('structured.removeHint')}
          </p>
        )}
        {stale && (
          <p role="alert" className="text-destructive text-sm">
            {t('visual.targetChanged')}
          </p>
        )}
        <div className="flex flex-wrap items-center justify-end gap-2">
          {original && !confirm && (
            <Button
              type="button"
              data-testid="structured-delete"
              variant="ghost"
              size="icon"
              title={t('structured.remove')}
              aria-label={t('structured.remove')}
              className="text-destructive me-auto size-10"
              onClick={() => setConfirm(true)}
            >
              <Trash2 aria-hidden />
            </Button>
          )}
          <Button
            type="button"
            data-testid="structured-cancel"
            variant="ghost"
            onClick={() => (confirm ? setConfirm(false) : onClose())}
          >
            {t('structured.cancel')}
          </Button>
          {confirm ? (
            <Button
              type="button"
              variant="destructive"
              disabled={stale}
              data-testid="structured-confirm-delete"
              onClick={() => commit(true)}
            >
              {t('structured.confirm')}
            </Button>
          ) : (
            <Button
              type="button"
              disabled={!valid || stale}
              data-testid="structured-apply"
              onClick={() => commit(false)}
            >
              {t(initial ? 'structured.save' : 'structured.insert')}
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
