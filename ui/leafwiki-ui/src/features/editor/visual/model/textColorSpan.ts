import { normalizeTextColor } from '@/lib/markdownTextColor'
import type { Parent, PhrasingContent } from 'mdast'
import type { Handle } from 'mdast-util-to-markdown'

interface TextColorSpan extends Parent {
  type: 'textColor'
  color: string
  children: PhrasingContent[]
}

interface Underline extends Parent {
  type: 'underline'
  children: PhrasingContent[]
}

declare module 'mdast' {
  interface PhrasingContentMap {
    textColor: TextColorSpan
    underline: Underline
  }
  interface RootContentMap {
    textColor: TextColorSpan
    underline: Underline
  }
}

declare module 'mdast-util-to-markdown' {
  interface ConstructNameMap {
    textColor: 'textColor'
    underline: 'underline'
  }
}

export function readTextColorStyle(style: string): string | null {
  const match =
    /^[ \t]*color[ \t]*:[ \t]*(#[0-9a-f]{3,6})[ \t]*;?[ \t]*$/i.exec(style)
  return match ? normalizeTextColor(match[1]) : null
}

export function readTextColorTag(tag: string): string | null {
  const match =
    /^<span[ \t]+style[ \t]*=[ \t]*(["'])([^\r\n]*?)\1[ \t]*>$/i.exec(tag)
  return match ? readTextColorStyle(match[2]) : null
}

export const isUnderlineTag = (value: string) => /^<u[ \t]*>$/i.test(value)

export function findStyleEnd(
  children: PhrasingContent[],
  index: number,
  underline: boolean,
) {
  const opens = underline ? isUnderlineTag : readTextColorTag
  const close = underline ? /^<\/u[ \t]*>$/i : /^<\/span[ \t]*>$/i
  let depth = 1
  for (let end = index + 1; end < children.length; end++) {
    const child = children[end]
    if (child.type !== 'html') continue
    if (opens(child.value)) depth++
    else if (close.test(child.value) && --depth === 0) return end
  }
  return -1
}

export const writeStyleSpan: Handle & { peek?: () => string } = (
  span: TextColorSpan | Underline,
  _parent,
  state,
  info,
) => {
  const tracker = state.createTracker(info)
  const exit = state.enter(span.type)
  const before = tracker.move(
    span.type === 'underline' ? '<u>' : `<span style="color: ${span.color}">`,
  )
  const close = span.type === 'underline' ? '</u>' : '</span>'
  const content = tracker.move(
    state.containerPhrasing(span, {
      ...tracker.current(),
      before,
      after: close,
    }),
  )
  const after = tracker.move(close)
  exit()
  return before + content + after
}
writeStyleSpan.peek = () => '<'
