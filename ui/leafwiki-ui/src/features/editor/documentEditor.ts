import type {
  DocumentHistoryBridge,
  HistoryDirection,
  NativeDocumentHistory,
} from './documentHistory'

export type EditorInlineFormat = 'bold' | 'italic' | 'inlineCode'
export type EditorAssetKind = 'image' | 'attachment'

/** Commands the document shell and its dialogs can use in any editor. */
export interface DocumentEditorHandle {
  getSelectedText(): string
  getSelectedLinkHref?(): string | undefined
  insertMarkdown(markdown: string): boolean
  insertLink(text: string, href: string): boolean
  formatInline(format: EditorInlineFormat): void
  insertHeading(level: 1 | 2 | 3): void
  isFocused(): boolean
  dismissEscape(): boolean
  focus(): void
  isComposing?(): boolean
  captureHistory?(): NativeDocumentHistory
  moveHistory?(direction: HistoryDirection): boolean
  // Offsets are in the live Markdown, including CRLF. Preserve selection direction.
  getSourceSelection?(
    markdown: string,
  ): { from: number; to: number } | undefined
  selectSourceRange?(from: number, to: number): void
}

export interface DocumentEditorProps {
  initialValue: string
  pageId: string
  historyBridge?: DocumentHistoryBridge
  onChange(markdown: string): void
  onOpenSource(from: number, to: number): void
  onOpenLink(): void
  onOpenAssets(kind: EditorAssetKind): void
}
import { toMarkdown } from 'mdast-util-to-markdown'

export function markdownLink(text: string, href: string): string {
  return toMarkdown({
    type: 'link',
    url: href,
    children: [{ type: 'text', value: text }],
  }).trimEnd()
}
