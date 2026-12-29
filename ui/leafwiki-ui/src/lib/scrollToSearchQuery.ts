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
  return searchQueryHits(root, query).next().value?.() ?? null
}

// Lazily allocate a DOM Range for the current match only. Creating thousands
// of live Ranges would make subsequent collaborative updates expensive.
export function* searchQueryHits(
  root: HTMLElement,
  query: string,
): Generator<() => Range, void> {
  if (!query) return
  const pattern = new RegExp(
    query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+'),
    'giu',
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

  function* matchBlock() {
    let i = 0
    for (const match of text.matchAll(pattern)) {
      const start = match.index
      const end = start + match[0].length
      while (i + 1 < chunks.length && chunks[i + 1].offset <= start) i++
      const first = chunks[i]
      while (i + 1 < chunks.length && chunks[i + 1].offset < end) i++
      const last = chunks[i]
      yield () => {
        const range = document.createRange()
        range.setStart(first.node, start - first.offset)
        range.setEnd(last.node, end - last.offset)
        return range
      }
    }
  }

  for (let current = walker.nextNode(); current; current = walker.nextNode()) {
    const nextBlock = current.parentElement?.closest(TEXT_BLOCK) ?? root
    if (current instanceof Element || block !== nextBlock) {
      yield* matchBlock()
      chunks = []
      text = ''
      block = nextBlock
    }
    if (!(current instanceof Text)) continue
    chunks.push({ node: current, offset: text.length })
    text += current.data
  }

  yield* matchBlock()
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

export function revealTableHit(range: Range, rangeRect: DOMRect) {
  const table = range.startContainer.parentElement?.closest<HTMLElement>(
    '.table-wrapper, .tableWrapper',
  )
  if (table && table.scrollWidth > table.clientWidth) {
    const box = table.getBoundingClientRect()
    const inset = parseFloat(table.style.getPropertyValue('--table-inset')) || 0
    const inFirstColumn = range.startContainer.parentElement?.closest(
      'td:first-child,th:first-child',
    )
    if (inset && inFirstColumn) return
    if (rangeRect.left < box.left + inset || rangeRect.right > box.right) {
      table.scrollLeft +=
        rangeRect.left -
        box.left -
        (table.clientWidth + inset - rangeRect.width) / 2
    }
  }
}

function scrollRangeIntoView(
  range: Range,
  scrollContainer: HTMLElement,
  behavior: ScrollBehavior,
  onlyIfHidden = false,
) {
  const rangeRect = range.getBoundingClientRect()
  const containerRect = scrollContainer.getBoundingClientRect()
  revealTableHit(range, rangeRect)
  if (
    onlyIfHidden &&
    rangeRect.top >= containerRect.top &&
    rangeRect.bottom <= containerRect.bottom
  )
    return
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
  options: ScrollToSearchQueryOptions = {},
): () => void {
  const trimmed = query.trim()
  if (trimmed.length < MIN_SEARCH_QUERY_LENGTH) return () => {}
  return scrollToPageRange(
    (root) => findSearchQueryRange(root, trimmed),
    options,
  )
}

// Search hits and incoming references share the same layout and cleanup rules.
export function scrollToPageRange(
  locate: (root: HTMLElement) => Range | null,
  {
    behavior = 'auto',
    waitForStableLayout = true,
    rootSelector = PAGE_CONTENT_SELECTOR,
    onLocated,
  }: ScrollToSearchQueryOptions = {},
): () => void {
  const scrollContainer = document.getElementById(
    SCROLL_CONTAINER_ID,
  ) as HTMLElement | null
  if (!scrollContainer) return () => {}

  let highlight: Highlight | null = null
  let resize: ResizeObserver | undefined
  let handoff: MutationObserver | undefined
  const listeners = new AbortController()
  const stopFollowing = () => {
    resize?.disconnect()
    handoff?.disconnect()
    listeners.abort()
  }
  if (waitForStableLayout) {
    // A slow image or a panel resize may displace the hit. Follow it only
    // until the reader takes over, including while waiting for first paint.
    const options = { signal: listeners.signal, passive: true }
    for (const event of ['wheel', 'pointerdown', 'touchstart']) {
      scrollContainer.addEventListener(event, stopFollowing, options)
    }
    document.addEventListener('keydown', stopFollowing, options)
  }

  let cancelWait: (() => void) | undefined
  const run = (early = false) => {
    const contentRoot = document.querySelector(
      rootSelector,
    ) as HTMLElement | null
    const range = contentRoot && locate(contentRoot)
    if (!contentRoot || !range) {
      if (early) {
        // Wiki links and other asynchronous content may not be ready yet.
        cancelWait = waitUntilHeightStabilizes(scrollContainer, run)
        return
      }
      // The missing-hit callback also moves the viewport to the top. Don't
      // displace a selection or typing that began while layout was settling.
      if (listeners.signal.aborted) return
      stopFollowing()
      onLocated?.(false)
      return
    }

    if (canHighlight()) {
      highlight = new Highlight(range)
      CSS.highlights.set(SEARCH_QUERY_HIGHLIGHT, highlight)
    }
    if (!listeners.signal.aborted) {
      const start = range.startContainer.parentElement
      for (
        let parent = start;
        parent && parent !== contentRoot;
        parent = parent.parentElement
      ) {
        if (
          parent instanceof HTMLDetailsElement &&
          !parent.open &&
          !parent.querySelector(':scope > summary')?.contains(start)
        ) {
          parent.open = true
        }
      }
      scrollRangeIntoView(range, scrollContainer, behavior)
      // A slow collaboration handshake can leave the preview on screen long
      // enough to receive the hit. Its Range dies on editor takeover, even if
      // both bodies have the same height. Watch only the article's direct
      // children during that handoff, never changes inside the editor.
      const editor = '.inline-document:not([hidden]) .live-editor'
      if (
        waitForStableLayout &&
        contentRoot.closest('.page-viewer[data-inline]') &&
        !contentRoot.querySelector(editor)
      ) {
        handoff = new MutationObserver(() => {
          if (listeners.signal.aborted || !contentRoot.querySelector(editor))
            return
          handoff?.disconnect()
          resize?.disconnect()
          if (
            highlight &&
            CSS.highlights.get(SEARCH_QUERY_HIGHLIGHT) !== highlight
          ) {
            stopFollowing()
            return
          }
          if (highlight) CSS.highlights.delete(SEARCH_QUERY_HIGHLIGHT)
          run()
        })
        handoff.observe(contentRoot, { childList: true })
      }
      if (waitForStableLayout && typeof ResizeObserver !== 'undefined') {
        resize = new ResizeObserver(() => {
          if (
            listeners.signal.aborted ||
            range.collapsed ||
            !contentRoot.contains(range.startContainer)
          ) {
            stopFollowing()
            return
          }
          scrollRangeIntoView(range, scrollContainer, 'auto', true)
        })
        resize.observe(contentRoot)
        resize.observe(scrollContainer)
      }
    }
    onLocated?.(true)
  }

  if (!waitForStableLayout) {
    run()
  } else if (
    typeof ResizeObserver !== 'undefined' &&
    scrollContainer.querySelector(
      '.page-viewer:not([data-inline]) .page-viewer__content',
    )
  ) {
    // Read-only Markdown can be measured on the next frame. ResizeObserver
    // handles later shifts. The live editor may still replace its preview.
    const frame = requestAnimationFrame(() => run(true))
    cancelWait = () => cancelAnimationFrame(frame)
  } else {
    cancelWait = waitUntilHeightStabilizes(scrollContainer, run)
  }

  return () => {
    stopFollowing()
    cancelWait?.()
    // Only remove our own entry; a newer call may have replaced it.
    if (highlight && CSS.highlights.get(SEARCH_QUERY_HIGHLIGHT) === highlight) {
      CSS.highlights.delete(SEARCH_QUERY_HIGHLIGHT)
    }
  }
}
