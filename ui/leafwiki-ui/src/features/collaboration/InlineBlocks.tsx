import {
  Check,
  Copy,
  Eye,
  EyeOff,
  FileCode2,
  Pencil,
  Trash2,
} from 'lucide-react'
import type { EditorState } from 'prosemirror-state'
import { memo, useMemo, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { getProtectedBlockPreview } from '../editor/visual/model'
import MarkdownPreview from '../preview/MarkdownPreview'
import { useCodeCopy } from '../preview/useCodeCopy'
import type { InlineBlock, BlockSourceTarget } from './InlineBlocksViews'
import { LayoutBlockDialog } from './LayoutBlockDialog'
import { StructuredBlockDialog } from './StructuredBlock'
import { EquationDialog } from './EquationDialog'
import { readEquation } from './EquationSource'
import { DiagramDialog } from './DiagramDialog'
import { isTextBlock, readStructured, isDiagram } from './StructuredBlockSource'
import { SheetPreview } from '../smartsheet/SheetPreview'
import type { SheetTarget } from '../smartsheet/SheetDialog'
import './InlineBlocks.css'

type Props = {
  pageId?: string
  blocks: readonly InlineBlock[]
  path: string
  openSource: (target: BlockSourceTarget) => void
  onSheet?: (target: SheetTarget) => void
}

const CodeCopy = memo(function CodeCopy({
  block,
}: {
  block: Extract<InlineBlock, { kind: 'code' }>
}) {
  const { t } = useTranslation('viewer')
  // A nearby collaborator's label is a decoration. Copy the current
  // document node, not text obtained from the editable DOM.
  const code = useSyncExternalStore(block.subscribe, block.read)
  const { copied, copyCode } = useCodeCopy(code)
  const label = t(
    copied ? 'codeBlock.copiedAriaLabel' : 'codeBlock.copyAriaLabel',
  )
  return (
    <Button
      type="button"
      variant="outline"
      size="icon"
      data-testid="live-code-copy"
      className="markdown-code-block__copy-button"
      aria-label={label}
      title={label}
      onMouseDown={(e) => e.preventDefault()}
      onClick={copyCode}
    >
      {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
    </Button>
  )
})

function ProtectedBlock({
  block,
  pageId,
  path,
  openSource,
  onSheet,
}: Pick<Props, 'path' | 'pageId' | 'openSource' | 'onSheet'> & {
  block: Extract<InlineBlock, { kind: 'protected' }>
}) {
  const { t } = useTranslation('editor')
  const { node } = block
  const kind = node.attrs.kind
  const structured = useMemo(() => readStructured(node), [node])
  const equation = useMemo(
    () => kind === 'math' && !!readEquation(node),
    [node, kind],
  )
  const [editing, setEditing] = useState<EditorState>()
  const [expanded, setExpanded] = useState(
    !!structured ||
      kind === 'math' ||
      kind === 'mermaid' ||
      (kind === 'special' &&
        /^ {0,3}:::[ \t]*collaps(?:ed|ible)(?:\s|$)/i.test(node.attrs.source)),
  )
  const sheet = structured?.kind === 'smartsheet' ? structured : undefined
  const remove = structured?.kind === 'subpages'
  const action = equation
    ? t('equation.label')
    : remove
      ? t('layoutBlocks.removeList')
      : t('structured.edit')
  const preview = useMemo(() => getProtectedBlockPreview(node), [node])
  const show = expanded && !!preview
  const label = t(
    show ? 'toolbar.hidePreviewTooltip' : 'toolbar.showPreviewTooltip',
  )
  const edit = t('visual.editSource')
  return (
    <>
      <div className="live-block-tools not-prose print:hidden">
        {((structured && !sheet) || equation) && (
          <Button
            type="button"
            size="icon"
            variant="ghost"
            data-testid={
              equation ? 'live-edit-equation' : 'live-edit-structured'
            }
            aria-label={action}
            title={action}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              if (!block.view.isDestroyed && block.view.editable)
                setEditing(block.view.state)
            }}
          >
            {remove ? <Trash2 aria-hidden /> : <Pencil aria-hidden />}
          </Button>
        )}
        {preview && (
          <Button
            type="button"
            size="icon"
            variant="ghost"
            data-testid="live-toggle-block"
            aria-expanded={show}
            aria-label={label}
            title={label}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setExpanded(!expanded)}
          >
            {show ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
          </Button>
        )}
        <Button
          type="button"
          variant="ghost"
          size="icon"
          data-testid="live-block-source"
          aria-label={edit}
          title={edit}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => openSource(block.source)}
        >
          <FileCode2 aria-hidden />
        </Button>
      </div>
      {editing && equation && (
        <EquationDialog
          view={block.view}
          state={editing}
          original={node}
          onClose={() => setEditing(undefined)}
        />
      )}
      {editing &&
        structured &&
        structured.kind !== 'smartsheet' &&
        (isDiagram(structured) ? (
          <DiagramDialog
            kind={structured.kind}
            initial={structured}
            original={node}
            view={block.view}
            state={editing}
            onClose={() => setEditing(undefined)}
          />
        ) : isTextBlock(structured) ? (
          <StructuredBlockDialog
            kind={structured.kind}
            view={block.view}
            state={editing}
            original={node}
            onClose={() => setEditing(undefined)}
          />
        ) : (
          pageId && (
            <LayoutBlockDialog
              pageId={pageId}
              initial={structured}
              view={block.view}
              state={editing}
              original={node}
              onClose={() => setEditing(undefined)}
            />
          )
        ))}
      <pre
        className="live-block-literal custom-scrollbar"
        hidden={show}
        aria-label={t(`visual.protected.${kind}`)}
      >
        {node.attrs.source}
      </pre>
      {show && (
        <div
          className="live-block-preview custom-scrollbar"
          data-testid="live-block-preview"
        >
          {sheet ? (
            <SheetPreview
              sheet={sheet}
              onEdit={(cell) => {
                if (!block.view.isDestroyed && block.view.editable)
                  onSheet?.({
                    view: block.view,
                    state: block.view.state,
                    original: node,
                    initial: sheet,
                    cell,
                  })
              }}
            />
          ) : (
            <MarkdownPreview
              content={preview}
              path={path}
              enableHeadlineLinks={false}
            />
          )}
        </div>
      )}
    </>
  )
}

export const InlineBlocks = memo(function InlineBlocks({
  blocks,
  pageId,
  path,
  openSource,
  onSheet,
}: Props) {
  return blocks.map((block) =>
    createPortal(
      block.kind === 'code' ? (
        <CodeCopy block={block} />
      ) : (
        <ProtectedBlock
          pageId={pageId}
          block={block}
          onSheet={onSheet}
          path={path}
          openSource={openSource}
        />
      ),
      block.target,
      block.key,
    ),
  )
})
