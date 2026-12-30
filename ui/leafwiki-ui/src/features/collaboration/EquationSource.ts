import { parseMarkdown } from '@/lib/parseMarkdown'
import katex, { type KatexOptions } from 'katex'
import type { Node } from 'prosemirror-model'
import { TextSelection, type EditorState } from 'prosemirror-state'
import { readVisualDraft, visualSchema } from '../editor/visual/model'
import { writeMarkdownBlock } from '../editor/visual/model/writeMarkdown'
import { isProtected } from './protectedMarkdown'

const { nodes } = visualSchema

// Inline equations alternate text / TeX / text. Preserve Markdown slices,
// including whitespace, instead of serializing their rendered text.
export type Equation = {
  display: boolean
  formulas: string[]
  text: string[]
}

export function canInsertEquation({ selection }: EditorState) {
  const { $from, $to } = selection
  return (
    selection instanceof TextSelection &&
    $from.depth === 1 &&
    $from.sameParent($to) &&
    ($from.parent.type === nodes.paragraph ||
      $from.parent.type === nodes.heading)
  )
}

// A paragraph parsed on its own treats [text][id] and ![alt][id] as
// literals. Use the live document, since an earlier equation edit may have
// replaced the protected node. Definitions can also be inside a quote or
// another protected block. Keep document order for duplicate identifiers.
function readEquationBlock(source: string, context?: Node) {
  const references =
    context && source.includes('[')
      ? context.children
          .filter(
            (node) => isProtected(node) && node.attrs.source.includes(']:'),
          )
          .map((node) => node.attrs.source)
      : []
  const { doc, blocks } = readVisualDraft([source, ...references].join('\n\n'))
  if (!references.length) return doc.childCount === 1 ? doc.firstChild : null
  // The extra blocks supply parser context only. Never consume another
  // paragraph from the user's input or pull a definition into the result.
  if (
    !blocks.length ||
    blocks[0].to > source.length ||
    blocks[1]?.from < source.length
  )
    return null
  return blocks[0].node
}

export function inlineContext(state: EditorState) {
  const { $from, empty } = state.selection
  if (
    !canInsertEquation(state) ||
    !empty ||
    $from.parent.type !== nodes.paragraph ||
    $from.parent.attrs.align
  )
    return
  // Project the caret to the serialized block using an unmarked sentinel.
  // A failed round trip (e.g. a position inside a link) cannot silently
  // split formatting or replace somebody's paragraph.
  const marker = '\uE000'
  try {
    const paragraph = $from.parent
    const trial = state.tr.replaceWith(
      $from.pos,
      $from.pos,
      state.schema.text(marker),
    )
    const inserted = trial.doc.resolve($from.pos).parent
    const source = writeMarkdownBlock(inserted, '\n', false)
    const chunks = source.split(marker)
    if (
      chunks.length !== 2 ||
      !readEquationBlock(source, state.doc)?.eq(inserted)
    )
      return
    if (!readEquationBlock(chunks.join(''), state.doc)?.eq(paragraph)) return
    if (!parseEquation(chunks.join('$$x$$'))) return
    return chunks
  } catch {
    return
  }
}

function parseEquation(source: string): Equation | undefined {
  const { children } = parseMarkdown(source)
  if (children.length !== 1) return
  const block = children[0]
  if (block.type === 'math') {
    const match = /^\$\$\n([\s\S]*?)\n\$\$$/.exec(source)
    if (!match || match[1] !== block.value) return
    return { display: true, formulas: [match[1]], text: [] }
  }
  if (block.type !== 'paragraph') return
  const text: string[] = []
  const formulas: string[] = []
  let index = 0
  for (const part of block.children) {
    if (part.type !== 'inlineMath') continue
    const from = part.position?.start.offset
    const to = part.position?.end.offset
    if (
      from == null ||
      to == null ||
      source.slice(from, to) !== '$$' + part.value + '$$'
    )
      return
    formulas.push(part.value)
    text.push(source.slice(index, from))
    index = to
  }
  if (!formulas.length) return
  text.push(source.slice(index))
  // Exclude nested or unsupported syntax, including other protected sources
  // hidden by an earlier inline equation. These remain editable as source.
  const check = readVisualDraft(text.join('x')).doc
  if (check.childCount !== 1 || check.firstChild?.type !== nodes.paragraph)
    return
  return { display: false, formulas, text }
}

const readCache = new WeakMap<Node, Equation | null>()
export function readEquation(node: Node) {
  if (!isProtected(node) || node.attrs.kind !== 'math') return
  if (!readCache.has(node)) {
    try {
      readCache.set(
        node,
        parseEquation(node.attrs.source.replace(/\r\n/g, '\n')) ?? null,
      )
    } catch {
      readCache.set(node, null)
    }
  }
  return readCache.get(node) ?? undefined
}

export function equationPreview(
  tex: string,
  display: boolean,
  host?: HTMLElement,
) {
  if (!tex.trim() || tex.includes('$$') || (!display && /[\r\n]/.test(tex)))
    return
  let refused = false
  try {
    const options: KatexOptions = {
      displayMode: display,
      output: 'html',
      strict: 'ignore',
      throwOnError: true,
      maxSize: 32,
      trust: () => {
        refused = true
        return false
      },
    }
    if (host) katex.render(tex, host, options)
    else katex.renderToString(tex, options)
    return !refused
  } catch {
    return
  }
}

export function equationNode(
  value: Equation,
  newline = '\n',
  context?: Node,
): Node | null | undefined {
  const { display, formulas, text } = value
  if (
    display
      ? formulas.length !== 1 || text.length
      : text.length !== formulas.length + 1
  )
    return
  if (formulas.some((tex) => !equationPreview(tex, display))) return
  const raw = display
    ? '$$\n' + formulas[0] + '\n$$'
    : formulas.reduce(
        (source, tex, i) => source + '$$' + tex + '$$' + text[i + 1],
        text[0],
      )
  if (!raw.trim() && !formulas.length) return null
  const source = raw.replaceAll('\n', newline)
  try {
    const block = readEquationBlock(source, display ? undefined : context)
    if (!block) return
    if (!formulas.length)
      return block.type === nodes.paragraph ? block : undefined
    if (block.attrs.source !== source) return
    const result = readEquation(block)
    if (
      result &&
      result.display === display &&
      result.formulas.length === formulas.length &&
      result.formulas.every((tex, i) => tex === formulas[i]) &&
      result.text.every((chunk, i) => chunk === text[i])
    )
      return block
  } catch {
    return
  }
}
