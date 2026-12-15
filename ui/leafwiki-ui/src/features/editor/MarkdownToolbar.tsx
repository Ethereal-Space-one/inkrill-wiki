import { TooltipWrapper } from '@/components/TooltipWrapper'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { DIALOG_ASSET_MANAGER, DIALOG_LINK_INSERT } from '@/lib/registries'
import { cn } from '@/lib/utils'
import { useIsMobile } from '@/lib/useIsMobile'
import { useDialogsStore } from '@/stores/dialogs'
import {
  Bold,
  ClipboardPaste,
  ClipboardType,
  Code,
  Code2,
  Columns2,
  Eye,
  Highlighter,
  Italic,
  Link,
  MoreHorizontal,
  Paperclip,
  Rows2,
  Redo,
  SpellCheck,
  Strikethrough,
  Table,
  Undo,
  WrapText,
} from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useEditorStore } from '@/stores/editor'
import { useUserSettingsStore } from '@/stores/userSettings'
import type { MarkdownFormats } from './markdownFormats'
import { MarkdownEditorRef } from './MarkdownEditor'

type Props = {
  formats?: MarkdownFormats
  editorRef: React.RefObject<MarkdownEditorRef | null>
  onAssetVersionChange?: (version: number) => void
  pageId: string
  previewVisible: boolean
  previewStacked: boolean
  onTogglePreview: () => void
  onTogglePreviewLayout: () => void
}

export default function MarkdownToolbar({
  formats = {},
  editorRef,
  onAssetVersionChange,
  pageId,
  previewVisible,
  previewStacked,
  onTogglePreview,
  onTogglePreviewLayout,
}: Props) {
  const { t } = useTranslation('editor')
  const openDialog = useDialogsStore((state) => state.openDialog)
  const lineWrap = useEditorStore((s) => s.lineWrap)
  const toggleLineWrap = useEditorStore((s) => s.toggleLineWrap)
  const spellcheck = useEditorStore((s) => s.spellcheck)
  const toggleSpellcheck = useEditorStore((s) => s.toggleSpellcheck)
  const autoSave = useUserSettingsStore((s) => s.autoSave)
  const toggleAutoSave = useUserSettingsStore((s) => s.toggleAutoSave)
  const autoSaveStatus = useEditorStore((s) => s.autoSaveStatus)
  const [canUndo, setCanUndo] = useState(false)
  const [canRedo, setCanRedo] = useState(false)
  const isRenamingRef = useRef(false)
  const isMobile = useIsMobile()
  const formatButton = (format: keyof MarkdownFormats) => ({
    className: 'markdown-toolbar__button',
    'data-format': format,
    'aria-pressed': formats[format] ?? false,
  })
  const lineWrapLabel = t(
    lineWrap
      ? 'toolbar.lineWrapDisableTooltip'
      : 'toolbar.lineWrapEnableTooltip',
  )
  const previewLayoutLabel = t(
    previewStacked
      ? 'toolbar.previewSplitTooltip'
      : 'toolbar.previewStackedTooltip',
  )
  const previewLabel = t(
    previewVisible
      ? 'toolbar.hidePreviewTooltip'
      : 'toolbar.showPreviewTooltip',
  )

  useEffect(() => {
    const check = () => {
      const editor = editorRef.current
      if (!editor) return
      setCanUndo(editor.canUndo())
      setCanRedo(editor.canRedo())
    }

    const interval = setInterval(check, 300)
    return () => clearInterval(interval)
  }, [editorRef])

  const assetChangedHandler = useCallback(() => {
    if (onAssetVersionChange) {
      onAssetVersionChange(Date.now() || 0)
    }
  }, [onAssetVersionChange])

  const [tablePickerOpen, setTablePickerOpen] = useState(false)
  const [hovered, setHovered] = useState<{ col: number; row: number } | null>(
    null,
  )

  const buildTableMarkdown = (cols: number, rows: number): string => {
    const header =
      '| ' +
      Array.from({ length: cols }, (_, i) =>
        t('toolbar.tableHeaderPlaceholder', { index: i + 1 }),
      ).join(' | ') +
      ' |'
    const divider = '|' + Array(cols).fill('----------').join('|') + '|'
    const row =
      '| ' +
      Array(cols).fill(t('toolbar.tableCellPlaceholder')).join(' | ') +
      ' |'
    return [header, divider, ...Array(rows).fill(row)].join('\n')
  }

  return (
    <>
      <div className="markdown-toolbar">
        <TooltipWrapper
          label={t('toolbar.boldTooltip')}
          side="top"
          align="center"
        >
          <Button
            variant="ghost"
            size="icon"
            onClick={() => editorRef.current?.insertWrappedText('**')}
            {...formatButton('bold')}
            aria-label={t('toolbar.boldTooltip')}
            data-testid="format-bold-button"
          >
            <Bold className="markdown-toolbar__icon" />
          </Button>
        </TooltipWrapper>
        <TooltipWrapper
          label={t('toolbar.italicTooltip')}
          side="top"
          align="center"
        >
          <Button
            variant="ghost"
            size="icon"
            onClick={() => editorRef.current?.insertWrappedText('*')}
            {...formatButton('italic')}
            aria-label={t('toolbar.italicTooltip')}
            data-testid="format-italic-button"
          >
            <Italic className="markdown-toolbar__icon" />
          </Button>
        </TooltipWrapper>
        {!isMobile && (
          <TooltipWrapper
            label={t('toolbar.strikethroughTooltip')}
            side="top"
            align="center"
          >
            <Button
              variant="ghost"
              size="icon"
              onClick={() => editorRef.current?.insertWrappedText('~~')}
              {...formatButton('strikethrough')}
              aria-label={t('toolbar.strikethroughTooltip')}
            >
              <Strikethrough className="markdown-toolbar__icon" />
            </Button>
          </TooltipWrapper>
        )}
        {!isMobile && (
          <TooltipWrapper
            label={t('toolbar.highlightTooltip')}
            side="top"
            align="center"
          >
            <Button
              variant="ghost"
              size="icon"
              onClick={() => editorRef.current?.insertWrappedText('==')}
              {...formatButton('highlight')}
              aria-label={t('toolbar.highlightTooltip')}
              data-testid="format-highlight-button"
            >
              <Highlighter className="markdown-toolbar__icon" />
            </Button>
          </TooltipWrapper>
        )}
        <TooltipWrapper
          label={t('toolbar.linkTooltip')}
          side="top"
          align="center"
        >
          <Button
            variant="ghost"
            size="icon"
            {...formatButton('link')}
            aria-label={t('toolbar.linkTooltip')}
            onClick={() => {
              const origin = editorRef.current
              if (!origin) return
              openDialog(DIALOG_LINK_INSERT, {
                selectedText: origin.getSelectedText(),
                onInsertLink: (text: string, href: string) => {
                  if (editorRef.current === origin)
                    origin.insertLink(text, href)
                },
                onCloseFocus: () => {
                  if (editorRef.current === origin) origin.focus()
                },
              })
            }}
          >
            <Link className="markdown-toolbar__icon" />
          </Button>
        </TooltipWrapper>
        <div className="markdown-toolbar__separator" />
        {!isMobile && (
          <>
            <TooltipWrapper
              label={t('toolbar.heading1Tooltip')}
              side="top"
              align="center"
            >
              <Button
                variant="ghost"
                size="icon"
                {...formatButton('heading1')}
                aria-label={t('toolbar.heading1Tooltip')}
                onClick={() => editorRef.current?.insertHeading(1)}
              >
                H1
              </Button>
            </TooltipWrapper>
            <TooltipWrapper
              label={t('toolbar.heading2Tooltip')}
              side="top"
              align="center"
            >
              <Button
                variant="ghost"
                size="icon"
                {...formatButton('heading2')}
                aria-label={t('toolbar.heading2Tooltip')}
                onClick={() => editorRef.current?.insertHeading(2)}
              >
                H2
              </Button>
            </TooltipWrapper>
            <TooltipWrapper
              label={t('toolbar.heading3Tooltip')}
              side="top"
              align="center"
            >
              <Button
                variant="ghost"
                size="icon"
                {...formatButton('heading3')}
                aria-label={t('toolbar.heading3Tooltip')}
                onClick={() => editorRef.current?.insertHeading(3)}
              >
                H3
              </Button>
            </TooltipWrapper>
            <div className="markdown-toolbar__separator" />
            <DropdownMenu
              open={tablePickerOpen}
              onOpenChange={(open) => {
                setTablePickerOpen(open)
                if (!open) setHovered(null)
              }}
            >
              <TooltipWrapper
                label={t('toolbar.tableTooltip')}
                side="top"
                align="center"
              >
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="markdown-toolbar__button"
                    aria-label={t('toolbar.tableTooltip')}
                  >
                    <Table className="markdown-toolbar__icon" />
                  </Button>
                </DropdownMenuTrigger>
              </TooltipWrapper>
              <DropdownMenuContent
                className="p-2"
                onCloseAutoFocus={(e) => e.preventDefault()}
              >
                <div className="text-muted-foreground mb-1 text-center text-xs">
                  {hovered
                    ? t('toolbar.tableSizeLabel', {
                        col: hovered.col,
                        row: hovered.row,
                      })
                    : t('toolbar.tableSizeSelect')}
                </div>
                <div
                  className="grid gap-0.5"
                  style={{ gridTemplateColumns: 'repeat(6, 1fr)' }}
                >
                  {Array.from({ length: 6 }, (_, rowIdx) =>
                    Array.from({ length: 6 }, (_, colIdx) => {
                      const col = colIdx + 1
                      const row = rowIdx + 1
                      const highlighted =
                        hovered && col <= hovered.col && row <= hovered.row
                      return (
                        <button
                          key={`${col}-${row}`}
                          type="button"
                          aria-label={t('toolbar.tableInsertAriaLabel', {
                            col,
                            row,
                          })}
                          className={`h-5 w-5 rounded-sm border transition-colors ${highlighted ? 'bg-primary border-primary' : 'border-border hover:bg-accent bg-transparent'}`}
                          onFocus={() => setHovered({ col, row })}
                          onBlur={() => setHovered(null)}
                          onMouseEnter={() => setHovered({ col, row })}
                          onMouseLeave={() => setHovered(null)}
                          onClick={() => {
                            editorRef.current?.insertBlock(
                              buildTableMarkdown(col, row),
                            )
                            setTablePickerOpen(false)
                            setHovered(null)
                          }}
                        />
                      )
                    }),
                  )}
                </div>
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        )}
        <TooltipWrapper
          label={t('toolbar.codeBlockTooltip')}
          side="top"
          align="center"
        >
          <Button
            variant="ghost"
            size="icon"
            {...formatButton('codeBlock')}
            aria-label={t('toolbar.codeBlockTooltip')}
            onClick={() => editorRef.current?.insertCodeBlock()}
          >
            <Code className="markdown-toolbar__icon" />
          </Button>
        </TooltipWrapper>
        <TooltipWrapper
          label={t('toolbar.inlineCodeTooltip')}
          side="top"
          align="center"
        >
          <Button
            variant="ghost"
            size="icon"
            {...formatButton('inlineCode')}
            aria-label={t('toolbar.inlineCodeTooltip')}
            data-testid="format-inline-code-button"
            onClick={() => editorRef.current?.insertWrappedText('`')}
          >
            <Code2 className="markdown-toolbar__icon" />
          </Button>
        </TooltipWrapper>
        <TooltipWrapper
          label={t('toolbar.imageTooltip')}
          side="top"
          align="center"
        >
          <Button
            data-testid="open-asset-manager-button"
            variant="ghost"
            size={isMobile ? 'icon' : 'sm'}
            aria-label={t('toolbar.imageTooltip')}
            onClick={() => {
              const origin = editorRef.current
              if (!origin) return
              const view = origin.editorViewRef.current
              const isOriginalEditor = () =>
                view
                  ? editorRef.current?.editorViewRef.current === view
                  : editorRef.current === origin
              openDialog(DIALOG_ASSET_MANAGER, {
                pageId,
                isRenamingRef,
                onInsert: (markdown: string) => {
                  if (!isOriginalEditor()) return false
                  origin.insertAtCursor(markdown)
                  return true
                },
                onFilenameChange: (before: string, after: string) => {
                  if (isOriginalEditor())
                    origin.replaceFilenameInMarkdown?.(before, after)
                },
                onAssetVersionChange: () => {
                  if (isOriginalEditor()) assetChangedHandler()
                },
                onCloseFocus: () => {
                  if (isOriginalEditor()) origin.focus()
                },
              })
            }}
            className="markdown-toolbar__button"
          >
            <Paperclip className="markdown-toolbar__icon" />
            {!isMobile && t('toolbar.attachmentsButton')}
          </Button>
        </TooltipWrapper>
        {!isMobile && (
          <>
            <div className="markdown-toolbar__separator" />
            <TooltipWrapper
              label={t('toolbar.pasteRichTooltip')}
              side="top"
              align="center"
            >
              <Button
                variant="ghost"
                size="icon"
                className="markdown-toolbar__button"
                aria-label={t('toolbar.pasteRichTooltip')}
                data-testid="paste-rich-button"
                onClick={() => editorRef.current?.pasteRich()}
              >
                <ClipboardType className="markdown-toolbar__icon" />
              </Button>
            </TooltipWrapper>
            <TooltipWrapper
              label={t('toolbar.pastePlainTooltip')}
              side="top"
              align="center"
            >
              <Button
                variant="ghost"
                size="icon"
                className="markdown-toolbar__button"
                aria-label={t('toolbar.pastePlainTooltip')}
                data-testid="paste-plain-button"
                onClick={() => editorRef.current?.pastePlain()}
              >
                <ClipboardPaste className="markdown-toolbar__icon" />
              </Button>
            </TooltipWrapper>
          </>
        )}
        <div className="markdown-toolbar__separator max-sm:hidden" />
        <TooltipWrapper
          label={t('toolbar.undoTooltip')}
          side="top"
          align="center"
        >
          <Button
            variant="ghost"
            size="icon"
            onClick={() => editorRef.current?.undo()}
            className="markdown-toolbar__button"
            aria-label={t('toolbar.undoTooltip')}
            disabled={!canUndo}
          >
            <Undo className="markdown-toolbar__icon" />
          </Button>
        </TooltipWrapper>
        <TooltipWrapper
          label={t('toolbar.redoTooltip')}
          side="top"
          align="center"
        >
          <Button
            variant="ghost"
            size="icon"
            onClick={() => editorRef.current?.redo()}
            className="markdown-toolbar__button"
            aria-label={t('toolbar.redoTooltip')}
            disabled={!canRedo}
          >
            <Redo className="markdown-toolbar__icon" />
          </Button>
        </TooltipWrapper>
        {!isMobile && (
          <TooltipWrapper label={lineWrapLabel} side="top" align="center">
            <Button
              variant="ghost"
              size="icon"
              onClick={toggleLineWrap}
              className={cn('markdown-toolbar__button', {
                'markdown-toolbar__button--active': lineWrap,
              })}
              aria-label={lineWrapLabel}
              data-testid="toggle-line-wrap-button"
            >
              <WrapText className="markdown-toolbar__icon" />
            </Button>
          </TooltipWrapper>
        )}
        {!isMobile && (
          <TooltipWrapper
            label={t(
              spellcheck
                ? 'toolbar.spellcheckDisableTooltip'
                : 'toolbar.spellcheckEnableTooltip',
            )}
            side="top"
            align="center"
          >
            <Button
              variant="ghost"
              size="icon"
              onClick={toggleSpellcheck}
              className={cn('markdown-toolbar__button', {
                'markdown-toolbar__button--active': spellcheck,
              })}
              aria-pressed={spellcheck}
              aria-label={t(
                spellcheck
                  ? 'toolbar.spellcheckDisableTooltip'
                  : 'toolbar.spellcheckEnableTooltip',
              )}
              data-testid="toggle-spellcheck-button"
            >
              <SpellCheck className="markdown-toolbar__icon" />
            </Button>
          </TooltipWrapper>
        )}
        {isMobile && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="markdown-toolbar__button"
                aria-label={t('toolbar.moreOptionsAriaLabel')}
              >
                <MoreHorizontal className="markdown-toolbar__icon" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              onCloseAutoFocus={(e) => e.preventDefault()}
            >
              <DropdownMenuItem
                onSelect={() => editorRef.current?.insertWrappedText('~~')}
              >
                <Strikethrough size={14} />
                {t('toolbar.strikethrough')}
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() => editorRef.current?.insertWrappedText('==')}
              >
                <Highlighter size={14} />
                {t('toolbar.highlight')}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onSelect={() => editorRef.current?.insertHeading(1)}
              >
                <span className="w-4 text-center text-xs font-bold">H1</span>
                {t('toolbar.heading1')}
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() => editorRef.current?.insertHeading(2)}
              >
                <span className="w-4 text-center text-xs font-bold">H2</span>
                {t('toolbar.heading2')}
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() => editorRef.current?.insertHeading(3)}
              >
                <span className="w-4 text-center text-xs font-bold">H3</span>
                {t('toolbar.heading3')}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onSelect={() =>
                  editorRef.current?.insertBlock(buildTableMarkdown(3, 3))
                }
              >
                <Table size={14} />
                {t('toolbar.insertTable')}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => editorRef.current?.pasteRich()}>
                <ClipboardType size={14} />
                {t('toolbar.pasteRich')}
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() => editorRef.current?.pastePlain()}
              >
                <ClipboardPaste size={14} />
                {t('toolbar.pastePlain')}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuCheckboxItem
                checked={lineWrap}
                onCheckedChange={(checked) => {
                  if (checked !== lineWrap) toggleLineWrap()
                }}
              >
                {t('toolbar.lineWrap')}
              </DropdownMenuCheckboxItem>
              <DropdownMenuCheckboxItem
                checked={spellcheck}
                onCheckedChange={(checked) => {
                  if (checked !== spellcheck) toggleSpellcheck()
                }}
              >
                {t('toolbar.spellcheck')}
              </DropdownMenuCheckboxItem>
              <DropdownMenuSeparator />
              <DropdownMenuCheckboxItem
                checked={autoSave}
                onCheckedChange={(checked) => {
                  if (checked !== autoSave) toggleAutoSave()
                }}
              >
                {t('toolbar.autoSave')}
                {autoSaveStatus === 'paused' && (
                  <span className="text-muted-foreground ml-auto text-xs">
                    {t('toolbar.autoSavePaused')}
                  </span>
                )}
              </DropdownMenuCheckboxItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        {!isMobile && (
          <>
            <div className="markdown-toolbar__separator" />
            <TooltipWrapper
              label={previewLayoutLabel}
              side="top"
              align="center"
            >
              <Button
                variant="ghost"
                size="icon"
                onClick={onTogglePreviewLayout}
                aria-label={previewLayoutLabel}
                className={cn(
                  'markdown-toolbar__button markdown-toolbar__button--desktop-only',
                  {
                    'markdown-toolbar__button--active': previewStacked,
                  },
                )}
              >
                {previewStacked ? (
                  <Columns2 className="markdown-toolbar__icon" />
                ) : (
                  <Rows2 className="markdown-toolbar__icon" />
                )}
              </Button>
            </TooltipWrapper>
            <TooltipWrapper label={previewLabel} side="top" align="center">
              <Button
                variant="ghost"
                size="icon"
                onClick={onTogglePreview}
                aria-label={previewLabel}
                className={cn(
                  'markdown-toolbar__button markdown-toolbar__button--desktop-only',
                  {
                    'markdown-toolbar__button--active': previewVisible,
                  },
                )}
              >
                <Eye className="markdown-toolbar__icon" />
              </Button>
            </TooltipWrapper>
          </>
        )}
      </div>
    </>
  )
}
