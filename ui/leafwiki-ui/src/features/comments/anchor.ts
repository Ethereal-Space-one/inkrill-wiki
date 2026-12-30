import { TextSelection } from 'prosemirror-state'
import type { Node as DocumentNode } from 'prosemirror-model'
import type { EditorView } from 'prosemirror-view'
import { revealTableHit } from '@/lib/scrollToSearchQuery'

// Positions refer to displayed UTF-16 text, not to serialized Markdown or HTML.
// Marks don't affect the index. Each new text block contributes one newline.
export type CommentAnchor = {
  quote: string
  prefix: string
  suffix: string
  start: number
  occurrence: number
  count: number
}

type Run<T> = { start: number; end: number; origin: T }
class TextIndex<T> {
  text = ''
  runs: Run<T>[] = []

  append(content: string, origin: T) {
    if (!content) return
    const start = this.text.length
    this.text += content
    this.runs.push({ start, end: this.text.length, origin })
  }
}

const barrier = '\uFFFC'
const contextLength = 64
const limit = 1000
const documents = new WeakMap<DocumentNode, TextIndex<number>>()
function editorIndex(doc: DocumentNode) {
  const cached = documents.get(doc)
  if (cached) return cached
  const index = new TextIndex<number>()
  doc.descendants((node, pos) => {
    if (node.isTextblock && index.text) index.text += '\n'
    if (node.isText) index.append(node.text!, pos)
    else if (node.type.name === 'hard_break') index.append('\n', pos)
    else if (node.isAtom) {
      // A range must never cross an image, protected source or other atom.
      index.append(barrier, pos)
      return false
    }
  })
  documents.set(doc, index)
  return index
}

function surrounding(text: string, start: number, length: number) {
  const end = start + length
  // Cut at barriers too: an anchor contains no underlying source of an atom.
  const prefix = text
    .slice(Math.max(0, start - contextLength), start)
    .split(barrier)
    .pop()!
    .replace(/^[\uDC00-\uDFFF]/, '')
  const suffix = text
    .slice(end, end + contextLength)
    .split(barrier)[0]
    .replace(/[\uD800-\uDBFF]$/, '')
  return { prefix, suffix }
}

function* occurrences(text: string, quote: string) {
  // Include overlaps ("aaa" selected in "aaaa") when disambiguating.
  for (let i = text.indexOf(quote); i >= 0; i = text.indexOf(quote, i + 1))
    yield i
}

export function buildAnchor(view: EditorView): CommentAnchor | undefined {
  if (view.isDestroyed) return
  const { doc, selection } = view.state
  if (!(selection instanceof TextSelection) || selection.empty) return
  const { from, to } = selection
  const index = editorIndex(doc)
  let a: Run<number> | undefined
  let b: Run<number> | undefined
  for (const run of index.runs) {
    if (run.origin >= to) break
    if (run.origin + run.end - run.start <= from) continue
    a ??= run
    b = run
  }
  if (!a || !b) return
  const start = a.start + Math.max(0, from - a.origin)
  const end = Math.min(b.end, b.start + to - b.origin)
  if (end <= start || end - start > limit) return
  const quote = index.text.slice(start, end)
  if (
    !quote.trim() ||
    quote.includes(barrier) ||
    /^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/.test(quote)
  )
    return
  return {
    quote,
    ...surrounding(index.text, start, end - start),
    start,
    ...occurrenceInfo(index.text, quote, start),
  }
}

function occurrenceInfo(text: string, quote: string, start: number) {
  let occurrence = 0,
    count = 0
  for (const at of occurrences(text, quote)) {
    if (at < start) occurrence++
    count++
  }
  return { occurrence, count }
}

function common(a: string, b: string, left = false) {
  let n = 0
  const length = Math.min(a.length, b.length)
  while (
    n < length &&
    (left ? a[a.length - n - 1] === b[b.length - n - 1] : a[n] === b[n])
  )
    n++
  return n
}

// Offset and ordinal only identify an unchanged occurrence. After edits, use
// exact quotes and the adjacent text on both sides. Never pick the nearest
// remaining match just because a different paragraph was removed.
function resolve(text: string, anchor: CommentAnchor) {
  const { quote, prefix, suffix, occurrence, count } = anchor
  if (
    !quote.trim() ||
    quote.length > limit ||
    quote.includes(barrier) ||
    occurrence < 0 ||
    occurrence >= count
  )
    return
  // The common case (including long documents full of identical words)
  // does not need to measure the context of every other occurrence.
  if (text.startsWith(quote, anchor.start)) {
    const near = surrounding(text, anchor.start, quote.length)
    if (near.prefix === prefix && near.suffix === suffix) {
      const matches = occurrenceInfo(text, quote, anchor.start)
      if (matches.count === count && matches.occurrence === occurrence)
        return anchor.start
    }
  }
  let found = 0,
    position = -1,
    score = -1,
    tie = false
  let corroborated = false
  const left = prefix.split('\n').pop()!
  const right = suffix.split('\n')[0]
  for (const at of occurrences(text, quote)) {
    const end = at + quote.length
    const before = text.slice(Math.max(0, at - prefix.length), at)
    const after = text.slice(end, end + suffix.length)
    found++
    const l = common(prefix, before, true),
      r = common(suffix, after)
    const rank = l + r
    if (rank > score) {
      score = rank
      position = at
      tie = false
      // Line breaks or punctuation alone cannot authenticate a duplicate.
      const context = before.slice(before.length - l) + after.slice(0, r)
      corroborated =
        l >= left.length &&
        r >= right.length &&
        /[\p{L}\p{N}\p{S}]/u.test(context)
    } else if (rank === score) tie = true
  }
  // If an original occurrence was removed we cannot know which one.
  if (tie || found < count || (found > 1 && !corroborated)) return
  if (!score && (left.trim() || right.trim())) return
  return position
}

function matchRange<T>(index: TextIndex<T>, anchor: CommentAnchor) {
  const position = resolve(index.text, anchor)
  if (position === undefined) return
  const end = position + anchor.quote.length
  const startRun = index.runs.find(
    (run) => position >= run.start && position < run.end,
  )
  const endRun = index.runs.find((run) => end > run.start && end <= run.end)
  if (!startRun || !endRun) return
  return {
    a: startRun.origin,
    b: endRun.origin,
    first: position - startRun.start,
    last: end - endRun.start,
  }
}

export function locateAnchor(view: EditorView, anchor: CommentAnchor) {
  if (view.isDestroyed) return
  const hit = matchRange(editorIndex(view.state.doc), anchor)
  if (hit) return { from: hit.a + hit.first, to: hit.b + hit.last }
}

const block = 'p,li,h1,h2,h3,h4,h5,h6,pre,td,th,blockquote'
const controls =
  'script,style,noscript,button:not([data-broken-link]),[hidden],[aria-hidden="true"],.markdown-code-block__line-number,.markdown-preview__toc-inline'
const protectedContent =
  'hr,img,svg,video,iframe,details,.katex,.markdown-shoutout,[data-layout-block],[data-protected-kind]'

function readerIndex(root: HTMLElement) {
  const index = new TextIndex<Text>()
  let previous: Element | null = null
  function append(node: Node) {
    if (node instanceof Text) {
      const parent = node.parentElement?.closest(block)
      if (!parent || !root.contains(parent)) return
      if (
        !node.data.trim() &&
        !parent.matches('p,pre,td,th,h1,h2,h3,h4,h5,h6') &&
        node.data.includes('\n')
      )
        return
      if (previous && previous !== parent) index.text += '\n'
      previous = parent
      index.append(node.data, node)
    } else if (node instanceof Element) {
      if (node.matches(controls)) return
      if (node.matches(protectedContent)) index.text += barrier
      else if (node.matches('br')) {
        // CommonMark may have already inserted a newline text node after the break.
        if (!(
          node.nextSibling instanceof Text &&
          node.nextSibling.data.startsWith('\n')
        ))
          index.text += '\n'
      } else node.childNodes.forEach(append)
    }
  }
  append(root)
  return index
}

const highlightName = 'inkrill-comment'
const cleanup = new WeakMap<HTMLElement, () => void>()

function reveal(root: HTMLElement, range: Range) {
  if (
    range.collapsed ||
    !root.contains(range.commonAncestorContainer) ||
    root.closest('[hidden]')
  )
    return false
  const scroller = root.closest<HTMLElement>('#scroll-container')
  if (scroller) {
    const rect = range.getBoundingClientRect()
    revealTableHit(range, rect)
    const bounds = scroller.getBoundingClientRect()
    const inset = Math.max(16, (bounds.height - rect.height) / 2)
    scroller.scrollBy({ top: rect.top - bounds.top - inset })
  } else
    range.startContainer.parentElement?.scrollIntoView?.({ block: 'center' })

  const highlight =
    typeof Highlight !== 'undefined' &&
    typeof CSS !== 'undefined' &&
    CSS.highlights
      ? new Highlight(range)
      : null
  if (highlight) CSS.highlights.set(highlightName, highlight)
  else {
    const selection = root.ownerDocument.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(range)
  }
  // A peer can replace this content while the thread is open. A live Range
  // would silently track the replacement even after the quote disappeared.
  const original = range.toString()
  const observer = new MutationObserver(() => {
    if (range.collapsed || range.toString() !== original)
      clearReaderAnchor(root)
  })
  observer.observe(root, {
    subtree: true,
    childList: true,
    characterData: true,
  })
  cleanup.set(root, () => {
    observer.disconnect()
    if (highlight) {
      if (CSS.highlights.get(highlightName) === highlight)
        CSS.highlights.delete(highlightName)
    } else {
      const selection = root.ownerDocument.getSelection()
      if (selection?.rangeCount && selection.getRangeAt(0) === range)
        selection.removeAllRanges()
    }
  })
  return true
}

export function clearReaderAnchor(root: HTMLElement) {
  cleanup.get(root)?.()
  cleanup.delete(root)
}
export function clearAnchor(view: EditorView) {
  clearReaderAnchor(view.dom)
}
export function showAnchor(view: EditorView, anchor: CommentAnchor) {
  clearAnchor(view)
  const hit = locateAnchor(view, anchor)
  if (!hit) return false
  const a = view.domAtPos(hit.from, 1),
    b = view.domAtPos(hit.to, -1)
  const range = view.dom.ownerDocument.createRange()
  range.setStart(a.node, a.offset)
  range.setEnd(b.node, b.offset)
  return reveal(view.dom, range)
}
export function showReaderAnchor(root: HTMLElement, anchor: CommentAnchor) {
  clearReaderAnchor(root)
  const hit = matchRange(readerIndex(root), anchor)
  if (!hit) return false
  const range = root.ownerDocument.createRange()
  range.setStart(hit.a, hit.first)
  range.setEnd(hit.b, hit.last)
  return reveal(root, range)
}
