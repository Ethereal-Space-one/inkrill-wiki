import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Check, ChevronDown, Type, Unlink } from 'lucide-react'
import { TextSelection } from 'prosemirror-state'
import { FormatMenu } from './VisualFormatMenu'
import { isInTable } from 'prosemirror-tables'
import {
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import {
  useDocumentAssetUpload,
  useDocumentAssetUploadFeedback,
} from '../documentAssets'
import type {
  DocumentEditorHandle,
  DocumentEditorProps,
} from '../documentEditor'
import { usePageEditorStore } from '../pageEditorStore'
import { getProtectedBlockPreview } from './model'
import {
  formatIcons,
  isVisualActionAvailable,
  isItemQuote,
  type VisualAction,
} from './visualCommands'
import { visualFormatState } from './visualFormatState'
import { VisualSelectionTools } from './VisualSelectionTools'
import { safeVisualUrl } from './visualInput'
import type { VisualWidget } from './visualNodeViews'
import { openVisualSession, type VisualSessionState } from './visualSession'
import { ListFormatHint, VisualLineHandle } from './VisualLineHandle'
import {
  VisualTableConfirmation,
  VisualTableHandles,
  VisualTableQuickActions,
  VisualTableSizePicker,
} from './VisualTableControls'
import type { VisualTablePasteError } from './visualTablePaste'
import { VisualTextColor } from './VisualTextColor'
import 'prosemirror-view/style/prosemirror.css'
import 'prosemirror-tables/style/tables.css'
import './visualEditor.css'

type PreviewRenderers = {
  renderMarkdown(content: string, path?: string): ReactNode
  renderImage(attributes: {
    src: string
    alt: string
    title?: string
    width?: string
  }): ReactNode
}
type Props = DocumentEditorProps &
  PreviewRenderers & { ref?: Ref<DocumentEditorHandle | null> }
type Session = ReturnType<typeof openVisualSession>

const inlineActions = ['bold', 'italic', 'strikethrough', 'inlineCode'] as const
const blockActions = [
  'paragraph',
  'heading1',
  'heading2',
  'heading3',
  'heading4',
  'heading5',
  'heading6',
  'bulletList',
  'orderedList',
  'taskList',
  'quote',
  'codeBlock',
] as const

export default function VisualEditor({
  ref,
  initialValue,
  pageId,
  renderMarkdown,
  renderImage,
  ...callbacks
}: Props) {
  const { t } = useTranslation('editor')
  const path = usePageEditorStore((state) => state.page?.path)
  const host = useRef<HTMLDivElement>(null)
  const menuId = useId()
  const [session, setSession] = useState<Session | null>(null)
  const [ui, setUi] = useState<VisualSessionState | null>(null)
  const [openFailed, setOpenFailed] = useState(false)
  const [tablePaste, setTablePaste] = useState<{
    error: VisualTablePasteError
    pasteValues: () => void
    pasteText?: () => void
  } | null>(null)
  const [widgets, setWidgets] = useState<(VisualWidget & { key: number })[]>([])
  const [expandedPreview, setExpandedPreview] = useState<number | null>(null)
  const upload = useDocumentAssetUpload(pageId)
  const uploadFinished = useDocumentAssetUploadFeedback()
  const settings = { ...callbacks, upload, uploadFinished, t }
  const current = useRef(settings)

  useLayoutEffect(() => {
    current.current = settings
  })

  useLayoutEffect(() => {
    const element = host.current
    if (!element) return
    let next: Session
    let key = 0
    setOpenFailed(false)
    setTablePaste(null)
    try {
      next = openVisualSession(element, initialValue, {
        menuId,
        label: current.current.t('visual.contentLabel'),
        commandLabel: (action) => current.current.t(`visual.command.${action}`),
        uploadingLabel: () => current.current.t('visual.uploading'),
        onChange: (markdown) => current.current.onChange(markdown),
        get historyBridge() {
          return current.current.historyBridge
        },
        onOpenLink: () => current.current.onOpenLink(),
        onOpenAssets: (kind) => current.current.onOpenAssets(kind),
        onOpenSource: (from, to) => current.current.onOpenSource(from, to),
        update: setUi,
        upload: current.current.upload,
        uploadFinished: current.current.uploadFinished,
        onTablePasteError(error, pasteValues, pasteText) {
          if (pasteValues) setTablePaste({ error, pasteValues, pasteText })
          else
            toast.error(current.current.t(`visual.table.pasteError.${error}`))
        },
        addWidget(widget) {
          const entry = { ...widget, key: key++ }
          setWidgets((items) => [...items, entry])
          return () =>
            setWidgets((items) => items.filter((item) => item !== entry))
        },
      })
      setSession(next)
    } catch {
      element.replaceChildren()
      setSession(null)
      setUi(null)
      setWidgets([])
      setOpenFailed(true)
      return
    }
    return () => next.destroy()
  }, [initialValue, menuId, pageId])

  useImperativeHandle<DocumentEditorHandle | null, DocumentEditorHandle | null>(
    ref,
    () => session?.handle ?? null,
    [session],
  )

  const contentHint = t('visual.contentHint')
  const contentLabel = t('visual.contentLabel')
  useLayoutEffect(() => {
    session?.view.dom.setAttribute('data-empty-hint', contentHint)
    session?.view.dom.setAttribute('aria-placeholder', contentHint)
    session?.view.dom.setAttribute('aria-label', contentLabel)
  }, [contentHint, contentLabel, session])

  return (
    <div className="visual-editor">
      {session && ui && <FormattingToolbar session={session} ui={ui} />}
      {(openFailed || ui?.failed) && (
        <div className="visual-editor__notice" role="alert">
          {t(openFailed ? 'mode.unavailable' : 'visual.changeRejected')}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => callbacks.onOpenSource(0, 0)}
          >
            {t('visual.editSource')}
          </Button>
        </div>
      )}
      <div className="visual-editor__scroll custom-scrollbar">
        <div className="visual-editor__paper prose dark:prose-invert">
          <div ref={host} />
        </div>
      </div>
      {widgets.map((widget) =>
        createPortal(
          <DocumentWidget
            widget={widget}
            path={path}
            renderMarkdown={renderMarkdown}
            renderImage={renderImage}
            previewOpen={expandedPreview === widget.key}
            togglePreview={() =>
              setExpandedPreview((key) =>
                key === widget.key ? null : widget.key,
              )
            }
          />,
          widget.target,
          widget.key,
        ),
      )}
      {session && ui && !ui.menu && !ui.tablePickerOpen && (
        <VisualLineHandle
          view={session.view}
          composing={ui.composing}
          canApply={session.canApplyLine}
          apply={session.applyLine}
        />
      )}
      {session && ui && !ui.composing && isInTable(ui.editor) && (
        <VisualTableHandles session={session} editor={ui.editor} />
      )}
      {session && ui?.tablePickerOpen && (
        <VisualTableSizePicker
          session={session}
          replaceEmpty={session.tableReplacesEmpty}
        />
      )}
      {session && tablePaste && (
        <VisualTableConfirmation
          title={t('visual.table.pasteTitle')}
          description={t(`visual.table.pasteConvert.${tablePaste.error}`)}
          confirmLabel={
            tablePaste.error === 'mergedCells'
              ? t('visual.table.pasteTable')
              : t('visual.table.pasteValues')
          }
          onConfirm={tablePaste.pasteValues}
          onPasteText={tablePaste.pasteText}
          onClose={() => setTablePaste(null)}
          onFocusEditor={session.handle.focus}
        />
      )}
      {session && ui?.menu && (
        <FormatMenu
          id={menuId}
          view={session.view}
          menu={ui.menu}
          pick={session.pick}
        />
      )}
    </div>
  )
}

function FormattingToolbar({
  session,
  ui,
}: {
  session: Session
  ui: VisualSessionState
}) {
  const { t } = useTranslation('editor')
  const formatsOpen = useRef(false)
  const formatsTrigger = useRef<HTMLButtonElement>(null)
  const available = (action: VisualAction) =>
    !ui.composing &&
    (action === 'undo' || action === 'redo'
      ? session.canMoveHistory(action)
      : isVisualActionAvailable(ui.editor, action))
  const button = (action: VisualAction, pressed?: boolean | 'mixed') => {
    const Icon = formatIcons[action]
    const label = t(`visual.command.${action}`)
    return (
      <Button
        key={action}
        type="button"
        size="icon"
        variant="ghost"
        title={label}
        aria-label={label}
        aria-pressed={pressed}
        disabled={!available(action)}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => session.run(action)}
      >
        <Icon aria-hidden="true" size={17} />
      </Button>
    )
  }
  const { block, pressed, hasSelection } = visualFormatState(ui.editor)
  const currentBlock = block && block !== 'mixed' ? block : null
  const BlockIcon = currentBlock ? formatIcons[currentBlock] : Type
  const blockLabel = currentBlock
    ? t(`visual.command.${currentBlock}`)
    : t(block === 'mixed' ? 'visual.mixedFormats' : 'visual.blockFormats')
  const selectionTools =
    hasSelection &&
    ui.editor.selection instanceof TextSelection &&
    !ui.composing &&
    !ui.failed &&
    !ui.menu &&
    !ui.tablePickerOpen &&
    inlineActions.some(available)
  const inlineButtons = inlineActions.map((action) =>
    button(action, pressed[action]),
  )
  return (
    <div
      className="visual-editor__toolbar"
      role="toolbar"
      aria-label={t('visual.toolbarLabel')}
    >
      {button('undo')}
      {button('redo')}
      <span className="visual-editor__divider" />
      <DropdownMenu
        modal={false}
        onOpenChange={(open) => {
          formatsOpen.current = open
        }}
      >
        <DropdownMenuTrigger asChild>
          <Button
            ref={formatsTrigger}
            type="button"
            variant="ghost"
            size="sm"
            aria-label={t('visual.blockFormats')}
            title={blockLabel}
            aria-description={blockLabel}
            className="visual-editor__block-trigger"
            disabled={ui.composing}
          >
            <BlockIcon aria-hidden="true" size={17} />
            <span>{blockLabel}</span>
            <ChevronDown aria-hidden="true" size={14} />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          className="visual-editor__block-menu"
          align="start"
          onPointerDownOutside={(event) => {
            const target = event.detail.originalEvent.target
            // The trigger controls reopening while the old menu is closing.
            if (
              target instanceof Node &&
              formatsTrigger.current?.contains(target)
            ) {
              event.preventDefault()
            }
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            // An earlier closing menu may finish after it has reopened.
            if (!formatsOpen.current) session.handle.focus()
          }}
        >
          {ui.editor.selection.$from.sameParent(ui.editor.selection.$to) && (
            <ListFormatHint position={ui.editor.selection.$from} />
          )}
          {blockActions.map((action) => {
            const Icon = formatIcons[action]
            return (
              <DropdownMenuItem
                key={action}
                aria-current={action === currentBlock || undefined}
                disabled={!available(action)}
                onSelect={() => session.run(action)}
              >
                <Icon aria-hidden="true" />
                {action === 'quote' && isItemQuote(ui.editor.selection.$from)
                  ? t('visual.unquote')
                  : t(`visual.command.${action}`)}
                {currentBlock === action && (
                  <Check className="ml-auto" aria-hidden="true" />
                )}
              </DropdownMenuItem>
            )
          })}
        </DropdownMenuContent>
      </DropdownMenu>
      <VisualTableQuickActions
        session={session}
        editor={ui.editor}
        composing={ui.composing}
      />
      {inlineButtons}
      {selectionTools && (
        <VisualSelectionTools session={session} selection={ui.editor.selection}>
          {inlineButtons}
          {available('link') && (
            <>
              <span className="visual-editor__divider" />
              {button('link', pressed.link)}
              {pressed.link && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  title={t('visual.unlink')}
                  aria-label={t('visual.unlink')}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={session.unlink}
                >
                  <Unlink aria-hidden="true" />
                </Button>
              )}
            </>
          )}
        </VisualSelectionTools>
      )}
      <VisualTextColor session={session} composing={ui.composing} />
    </div>
  )
}

function DocumentWidget({
  widget,
  path,
  previewOpen,
  togglePreview,
  renderMarkdown,
  renderImage,
}: PreviewRenderers & {
  widget: VisualWidget
  path?: string
  previewOpen: boolean
  togglePreview(): void
}) {
  const { t } = useTranslation('editor')
  if (widget.kind === 'protected') {
    const preview = previewOpen ? getProtectedBlockPreview(widget.node) : null
    return (
      <>
        <div className="visual-editor__protected-header">
          <span>{t(`visual.protected.${widget.node.attrs.kind}`)}</span>
          <div>
            {widget.node.attrs.kind !== 'reference' && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-expanded={previewOpen}
                onClick={togglePreview}
              >
                {t(
                  previewOpen
                    ? 'toolbar.hidePreviewTooltip'
                    : 'toolbar.showPreviewTooltip',
                )}
              </Button>
            )}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={widget.openSource}
            >
              {t('visual.editSource')}
            </Button>
          </div>
        </div>
        {preview && (
          <div
            className="visual-editor__protected-preview"
            onClickCapture={(event) => {
              if (
                event.target instanceof Element &&
                event.target.closest('a[href]')
              ) {
                event.preventDefault()
                event.stopPropagation()
              }
            }}
          >
            {renderMarkdown(preview, path)}
          </div>
        )}
      </>
    )
  }

  const { src, alt, title, width } = widget.node.attrs
  if (!safeVisualUrl(src, ['http:', 'https:']))
    return (
      <span className="visual-editor__image-placeholder">
        {alt || t('visual.mediaUnavailable')}
      </span>
    )
  return renderImage({
    src,
    alt,
    title: title ?? undefined,
    width: width ?? undefined,
  })
}
