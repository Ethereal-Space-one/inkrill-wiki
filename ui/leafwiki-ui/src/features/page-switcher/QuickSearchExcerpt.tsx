import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import HighlightedSearchTitle from '../search/HighlightedSearchTitle'
import { decodeSearchText, plainSearchText } from '../search/decodeSearchText'

// The server counts words, so a single excerpt can contain a whole CJK
// paragraph. Let an unusually long match wrap instead of clipping the hit.
function excerptWindow(text: string, query: string, budget: number) {
  const marker = /<b>(.+?)<\/b>/s.exec(text)
  if (!marker) return null
  const left = plainSearchText(text.slice(0, marker.index))
  const rest = plainSearchText(text.slice(marker.index))
  // SQLite may highlight each word of a phrase separately.
  const literal = query.replace(/^"(.+)"$/, '$1')
  const phrase = new RegExp(
    '^' +
      literal.replace(/[.*+?^{}()|[\]\\$]/g, '\\$&').replace(/\s+/g, '\\s+'),
    'iu',
  ).exec(rest)?.[0]
  // Adjacent occurrences can also arrive as a single, paragraph-long mark.
  const hit = phrase || decodeSearchText(marker[1])
  const right = rest.slice(hit.length)
  const space = Math.max(0, budget - Array.from(hit).length - 2)
  const before = Array.from(left.slice(-2 * budget))
  const after = Array.from(right.slice(0, 2 * budget))
  const lead = Math.min(
    before.length,
    Math.max(Math.floor(space / 2), space - after.length),
  )
  const tail = Math.min(after.length, space - lead)
  const start = before.slice(before.length - lead).join('')
  const end = after.slice(0, tail).join('')
  // Leave separate matching words marked when the excerpt already fits.
  if (!phrase && start.length === left.length && end.length === right.length)
    return null
  return {
    before: (start.length < left.length ? '…' : '') + start,
    hit,
    after: end + (end.length < right.length ? '…' : ''),
  }
}

export function QuickSearchExcerpt({
  text,
  query,
}: {
  text: string
  query: string
}) {
  const node = useRef<HTMLSpanElement>(null)
  const [budget, setBudget] = useState(28)
  useLayoutEffect(() => {
    const element = node.current
    if (!element || typeof ResizeObserver === 'undefined') return
    const resize = new ResizeObserver(([entry]) => {
      const em = parseFloat(getComputedStyle(element).fontSize)
      // Reserve room for line breaks and bold characters on both lines.
      if (em && entry.contentRect.width)
        setBudget(Math.floor((entry.contentRect.width / em) * 1.85))
    })
    resize.observe(element)
    return () => resize.disconnect()
  }, [])
  const excerpt = useMemo(
    () => excerptWindow(text, query, budget),
    [text, query, budget],
  )
  return (
    <span
      ref={node}
      className="text-interface-text [&_b]:text-brand mt-1 block text-sm [overflow-wrap:anywhere]"
    >
      {excerpt ? (
        <>
          {excerpt.before}
          <b>{excerpt.hit}</b>
          {excerpt.after}
        </>
      ) : (
        <span className="line-clamp-2">
          <HighlightedSearchTitle text={text} />
        </span>
      )}
    </span>
  )
}
