import { PAGE_CONTENT_SELECTOR } from './pageContentRoot'

// Name of the CSS custom highlight (styled via ::highlight() in index.css).
export const SEARCH_QUERY_HIGHLIGHT = 'leafwiki-search-query'
const SCROLL_CONTAINER_ID = 'scroll-container'
export const MIN_SEARCH_QUERY_LENGTH = 2
const TEXT_BLOCK =
  'p, li, h1, h2, h3, h4, h5, h6, div, pre, td, th, summary, blockquote, dt, dd'

export type ScrollToSearchQueryOptions = {
  behavior?: ScrollBehavior
  waitForStableLayout?: boolean
  rootSelector?: string
  onLocated?: (found: boolean) => void
}

// Work on the original text, so Unicode case folding cannot shift Range offsets.
// A single rendered line can have several text nodes (bold, links, inline code).
export function findSearchQueryRange(
  root: HTMLElement,
  query: string,
): Range | null {
  if (!query) return null
  const pattern = new RegExp(
    query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+'),
    'iu',
  )
  const walker = document.createTreeWalker(
    root,
    NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
    {
      acceptNode(node) {
        if (node instanceof Element) {
          if (
            node.matches(
              'script, style, noscript, [hidden], [aria-hidden="true"]',
            )
          ) {
            return NodeFilter.FILTER_REJECT
          }
          return node.matches('br, hr')
            ? NodeFilter.FILTER_ACCEPT
            : NodeFilter.FILTER_SKIP
        }
        return node.textContent
          ? NodeFilter.FILTER_ACCEPT
          : NodeFilter.FILTER_SKIP
      },
    },
  )

  let block: Element | null = null
  let chunks: { node: Text; offset: number }[] = []
  let text = ''

  function matchBlock(): Range | null {
    const match = pattern.exec(text)
    if (!match) return null
    const start = match.index
    const end = start + match[0].length
    const first = chunks.find(
      ({ node, offset }) => start < offset + node.length,
    )
    const last = chunks.find(({ node, offset }) => end <= offset + node.length)
    if (!first || !last) return null
    const range = document.createRange()
    range.setStart(first.node, start - first.offset)
    range.setEnd(last.node, end - last.offset)
    return range
  }

  for (let current = walker.nextNode(); current; current = walker.nextNode()) {
    const nextBlock = current.parentElement?.closest(TEXT_BLOCK) ?? root
    if (current instanceof Element || block !== nextBlock) {
      const match = matchBlock()
      if (match) return match
      chunks = []
      text = ''
      block = nextBlock
    }
    if (!(current instanceof Text)) continue
    chunks.push({ node: current, offset: text.length })
    text += current.data
  }

  return matchBlock()
}

// The CSS Custom Highlight API (Chrome/Edge 105+, Safari 17.2+, Firefox 140+)
// paints the match without touching the DOM. Wrapping the match in a <mark>
// replaced a text node React still owned, so the next reconcile of the page
// content threw NotFoundError (insertBefore/removeChild) and tripped the
// preview error boundary.
function canHighlight(): boolean {
  return (
    typeof CSS !== 'undefined' &&
    'highlights' in CSS &&
    typeof Highlight === 'function'
  )
}

function scrollRangeIntoView(
  range: Range,
  scrollContainer: HTMLElement,
  behavior: ScrollBehavior,
) {
  const rangeRect = range.getBoundingClientRect()
  const containerRect = scrollContainer.getBoundingClientRect()
  const offset =
    rangeRect.top -
    containerRect.top -
    (scrollContainer.clientHeight - rangeRect.height) / 2
  scrollContainer.scrollTo({
    top: scrollContainer.scrollTop + offset,
    behavior,
  })
}

function waitUntilHeightStabilizes(
  element: HTMLElement,
  callback: () => void,
  interval = 250,
  maxTotalTime = 3000,
  stableTime = 500,
) {
  let lastHeight = element.scrollHeight
  let stableFor = 0
  let elapsedTime = 0

  const checkHeight = () => {
    const currentHeight = element.scrollHeight
    if (currentHeight === lastHeight) {
      stableFor += interval
      if (stableFor >= stableTime) {
        callback()
        return
      }
    } else {
      lastHeight = currentHeight
      stableFor = 0
    }
    elapsedTime += interval
    if (elapsedTime < maxTotalTime) {
      timeout = setTimeout(checkHeight, interval)
    } else {
      callback()
    }
  }

  let timeout = setTimeout(checkHeight, interval)
  return () => clearTimeout(timeout)
}

/**
 * Finds the first case-insensitive occurrence of `query` in the page content,
 * highlights it (where the browser supports CSS custom highlights), and
 * scrolls it into view.
 */
export function scrollToSearchQuery(
  query: string,
  {
    behavior = 'auto',
    waitForStableLayout = true,
    rootSelector = PAGE_CONTENT_SELECTOR,
    onLocated,
  }: ScrollToSearchQueryOptions = {},
): () => void {
  const trimmed = query.trim()
  if (trimmed.length < MIN_SEARCH_QUERY_LENGTH) return () => {}

  const scrollContainer = document.getElementById(
    SCROLL_CONTAINER_ID,
  ) as HTMLElement | null
  if (!scrollContainer) return () => {}

  let cancelled = false
  let highlight: Highlight | null = null

  const run = () => {
    if (cancelled) return

    const contentRoot = document.querySelector(
      rootSelector,
    ) as HTMLElement | null
    const range = contentRoot && findSearchQueryRange(contentRoot, trimmed)
    if (!range) {
      onLocated?.(false)
      return
    }

    if (canHighlight()) {
      highlight = new Highlight(range)
      CSS.highlights.set(SEARCH_QUERY_HIGHLIGHT, highlight)
    }
    scrollRangeIntoView(range, scrollContainer, behavior)
    onLocated?.(true)
  }

  const cancelWait = waitForStableLayout
    ? waitUntilHeightStabilizes(scrollContainer, run)
    : undefined
  if (!cancelWait) run()

  return () => {
    cancelled = true
    cancelWait?.()
    // Only remove our own entry; a newer call may have replaced it.
    if (highlight && CSS.highlights.get(SEARCH_QUERY_HIGHLIGHT) === highlight) {
      CSS.highlights.delete(SEARCH_QUERY_HIGHLIGHT)
    }
  }
}
