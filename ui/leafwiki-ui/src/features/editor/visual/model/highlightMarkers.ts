import type { PhrasingContent, Root } from 'mdast'
import type { Handle } from 'mdast-util-to-markdown'
import remarkFlexibleMarkers from 'remark-flexible-markers'
import { unified } from 'unified'

export type Highlight = Extract<PhrasingContent, { type: 'mark' }>

declare module 'mdast-util-to-markdown' {
  interface ConstructNameMap {
    mark: 'mark'
  }
}

// Match remark-flexible-markers' classifications so the visual editor emits
// the same color classes as the reader and can recover the original letter.
const colors =
  'amber blue cyan brown espresso fuchsia green hotpink indigo jade kiwi lime magenta navyblue orange purple pink red silver teal umber violet white gray yellow black'.split(
    ' ',
  )
const dictionary = Object.fromEntries(
  colors.map((color, index) => [String.fromCharCode(97 + index), color]),
)
const markerCodes = new Map(
  Object.entries(dictionary).map(([code, color]) => [color, code]),
)
export function clipboardHighlightCode(classes: DOMTokenList): string {
  for (const cls of classes) {
    if (!cls.startsWith('flexible-marker-')) continue
    const code = markerCodes.get(cls.slice('flexible-marker-'.length))
    if (code) return code
  }
  return ''
}

const parser = unified().use(remarkFlexibleMarkers, {
  dictionary,
  markerProperties: (color) => ({
    highlightCode: markerCodes.get(color ?? ''),
  }),
})

export function parseHighlightMarkers(tree: Root) {
  parser.runSync(tree)
}

export function highlightCode(node: Highlight): string {
  const code = node.data?.hProperties?.highlightCode
  return typeof code === 'string' && /^[a-z]$/.test(code) ? code : ''
}

export function highlightClasses(code: string): string {
  const color = /^[a-z]$/.test(code) ? dictionary[code] : 'default'
  return `flexible-marker flexible-marker-${color}`
}

export const writeHighlight: Handle & { peek?: () => string } = (
  mark: Highlight,
  _parent,
  state,
  info,
) => {
  const tracker = state.createTracker(info)
  const exit = state.enter('mark')
  const before = tracker.move(`=${highlightCode(mark)}=`)
  const content = tracker.move(
    state.containerPhrasing(mark, {
      ...tracker.current(),
      before,
      after: '==',
    }),
  )
  const after = tracker.move('==')
  exit()
  return before + content + after
}
writeHighlight.peek = () => '='
