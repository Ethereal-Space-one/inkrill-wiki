import { normalizeTextColor } from '@/lib/markdownTextColor'
import type { Parent, PhrasingContent } from 'mdast'
import type { Handle } from 'mdast-util-to-markdown'

interface TextColorSpan extends Parent {
  type: 'textColor'
  color: string
  children: PhrasingContent[]
}

declare module 'mdast' {
  interface PhrasingContentMap {
    textColor: TextColorSpan
  }
  interface RootContentMap {
    textColor: TextColorSpan
  }
}

declare module 'mdast-util-to-markdown' {
  interface ConstructNameMap {
    textColor: 'textColor'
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

export function findTextColorEnd(children: PhrasingContent[], index: number) {
  let depth = 1
  for (let end = index + 1; end < children.length; end++) {
    const child = children[end]
    if (child.type !== 'html') continue
    if (readTextColorTag(child.value)) depth++
    else if (/^<\/span[ \t]*>$/i.test(child.value) && --depth === 0) return end
  }
  return -1
}

export const writeTextColorSpan: Handle & { peek?: () => string } = (
  span: TextColorSpan,
  _parent,
  state,
  info,
) => {
  const tracker = state.createTracker(info)
  const exit = state.enter('textColor')
  const before = tracker.move(`<span style="color: ${span.color}">`)
  const content = tracker.move(
    state.containerPhrasing(span, {
      ...tracker.current(),
      before,
      after: '</span>',
    }),
  )
  const after = tracker.move('</span>')
  exit()
  return before + content + after
}
writeTextColorSpan.peek = () => '<'
