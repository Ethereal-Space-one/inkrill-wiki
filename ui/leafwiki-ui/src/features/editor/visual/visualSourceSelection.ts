import type { Node } from 'prosemirror-model'
import type { RootContent } from 'mdast'
import { fromMarkdown } from 'mdast-util-from-markdown'
import { readMarkdown } from './model/readMarkdown'

type Span = { source: number; length: number; encoded?: number }
type Run = Span & { visual: number }
type Part = Span & { at: number }

// A Markdown escape or entity is one indivisible source unit. Retain both
// endpoints so replacing the visible character replaces the entire spelling.
function escapedParts(raw: string, source: number, text: string, at: number) {
  const parts: Part[] = []
  const tokens = raw.split(
    /(\\[!-/:-@[-\x60{-~]|&(?:#[xX][a-fA-F0-9]{1,6}|#\d{1,7}|[a-zA-Z][a-zA-Z0-9]{1,31});)/,
  )
  let decoded = ''
  for (const [index, token] of tokens.entries()) {
    if (!token) continue
    let value = token
    if (index % 2) {
      if (token[0] === '\\') value = token.slice(1)
      else {
        const first = fromMarkdown(token).children[0]
        const child = first?.type === 'paragraph' && first.children[0]
        if (child && child.type === 'text') value = child.value
      }
    }
    const encoded = value === token ? undefined : token.length
    parts.push({
      at: at + decoded.length,
      source,
      length: value.length,
      encoded,
    })
    source += token.length
    decoded += value
  }
  return decoded === text ? parts : undefined
}

// Build only on a mode switch. Pair the parser's visible text with the live
// text nodes in document order. Looking up a whole selection by its string
// would jump to duplicate words, link destinations or image descriptions.
function textRuns(markdown: string, doc: Node) {
  const runs: Run[] = []
  let index = 0
  let start = 0
  const { blocks } = readMarkdown(markdown, String, (block, ast, offset) => {
    const node = doc.maybeChild(index++)
    if (!node) return
    const base = start
    start += node.nodeSize
    if (node.type !== block.node.type || node.isLeaf) return

    // Text marks can split or merge runs without changing the text. Use a
    // shared plain text index, ignoring the syntax between adjacent runs.
    const parts: Part[] = []
    let visible = ''
    let cursor = block.from
    function collect(part: RootContent, limit: number) {
      const raw = part.position
      if (raw) cursor = offset(raw.start)
      const end = raw ? offset(raw.end) : limit
      if ('children' in part) {
        for (const child of part.children) collect(child, end)
      } else if (
        part.type === 'text' ||
        part.type === 'inlineCode' ||
        part.type === 'code'
      ) {
        if (part.type === 'code') {
          const fence = /^ {0,3}(?:`{3}|~{3})[^\n]*\n/.exec(
            markdown.slice(cursor, end),
          )
          if (fence) cursor += fence[0].length
        }
        // Soft breaks can introduce quote or list prefixes between lines.
        const text = part.value.replace(/\r\n?/g, '\n')
        let at = visible.length
        for (const line of text.split('\n')) {
          const rawLine = markdown.slice(cursor, end).split(/\r?\n/, 1)[0]
          const escaped =
            part.type === 'text' &&
            /[\\&]/.test(rawLine) &&
            rawLine !== line &&
            escapedParts(rawLine, cursor, line, at)
          if (escaped) {
            parts.push(...escaped)
            cursor += rawLine.length
          } else {
            const delta = markdown.slice(cursor, end).indexOf(line)
            if (line && delta >= 0) {
              cursor += delta
              parts.push({ at, source: cursor, length: line.length })
              cursor += line.length
            }
          }
          if (markdown.startsWith('\r\n', cursor)) cursor += 2
          else if (markdown[cursor] === '\n') cursor++
          at += line.length + 1
        }
        visible += text
      }
      // Generated highlight text has no positions. Resume after any preceding
      // link's full source (including its invisible destination and title).
      if (raw) cursor = end
    }
    collect(ast, block.to)
    if (node.textContent !== visible) return
    let at = 0
    let partIndex = 0
    node.descendants((child, pos) => {
      if (!child.isText) return
      const end = at + child.nodeSize
      while (partIndex < parts.length && parts[partIndex].at < end) {
        const part = parts[partIndex]
        const left = Math.max(at, part.at)
        const right = part.at + part.length
        runs.push({
          source: part.source + left - part.at,
          visual: base + 1 + pos + left - at,
          length: Math.min(end, right) - left,
          encoded: part.encoded,
        })
        if (right > end) break
        partIndex++
      }
      at = end
    })
  })
  return blocks.length === doc.childCount ? runs : []
}

export function mapEditorSelection(
  markdown: string,
  doc: Node,
  anchor: number,
  head: number,
  to: 'visual' | 'source',
) {
  const runs = textRuns(markdown, doc)
  if (!runs.length) return
  const from = to === 'source' ? 'visual' : 'source'
  // Select inward at formatting boundaries. Starting a selection immediately
  // after plain text should skip the opening **, ending it skips the closing **.
  const size = (run: Run, key: 'visual' | 'source') =>
    key === 'source' ? (run.encoded ?? run.length) : run.length
  function map(position: number, next: boolean) {
    let previous: Run | undefined
    for (const run of runs) {
      const delta = position - run[from]
      if (delta < 0) {
        // Keep the caret on the current line when it is on a heading or list marker.
        if (
          !previous ||
          next ||
          (from === 'source' &&
            markdown
              .slice(previous.source + size(previous, 'source'), position)
              .includes('\n'))
        )
          return run[to]
        break
      }
      const length = size(run, from)
      if (delta < length) return run[to] + (run.encoded ? 0 : delta)
      if (delta === length && !next) return run[to] + size(run, to)
      previous = run
    }
    return previous ? previous[to] + size(previous, to) : runs[0][to]
  }
  const a = map(anchor, anchor < head)
  const b = map(head, head < anchor)
  // A range consisting solely of invisible syntax has no text to replace.
  if ((a - b) * (anchor - head) < 0) return { from: b, to: b }
  return { from: a, to: b }
}
