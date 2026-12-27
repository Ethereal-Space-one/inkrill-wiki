import type { EditorView } from 'prosemirror-view'
import { readVisualDraft } from '../editor/visual/model'

// Capture only when opening a tool, after the session has flushed. Matching
// by block position also handles repeated text and duplicate headings.
export function readingLine(
  view: EditorView | undefined | null,
  markdown: string,
) {
  if (!view || view.isDestroyed) return 1
  const scroller = view.dom.closest('#scroll-container')
  if (!scroller || scroller.scrollTop <= 0) return 1
  const top = Math.max(0, scroller.getBoundingClientRect().top) + 8
  const children = view.dom.children
  let low = 0
  let high = children.length
  while (low < high) {
    const mid = (low + high) >> 1
    if (children[mid].getBoundingClientRect().bottom <= top) low = mid + 1
    else high = mid
  }
  if (!low || !children.length) return 1
  const index = Math.min(low, children.length - 1)
  const pos = view.posAtDOM(view.dom, index)
  const ordinal = view.state.doc.resolve(pos).index(0)
  const block = readVisualDraft(markdown).blocks[ordinal]
  return block ? markdown.slice(0, block.from).split(/\r\n?|\n/).length : 1
}

// Keep the underlying document still. Use the nearest preceding source
// line if a Markdown extension didn't render an element for this block.
export function alignPreview(article: HTMLElement, line: number) {
  if (line <= 1) return
  let target: HTMLElement | undefined
  for (const el of article.querySelectorAll<HTMLElement>('[data-line]')) {
    const start = Number(el.dataset.line)
    if (start > line) continue
    if (!target || start > Number(target.dataset.line)) target = el
    if (start === line) break
  }
  if (!target) return
  const scale = article.getBoundingClientRect().height / article.offsetHeight
  if (scale)
    article.scrollTop +=
      (target.getBoundingClientRect().top -
        article.getBoundingClientRect().top) /
        scale -
      12
}
