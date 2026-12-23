import { encodeAssetPath, escapeAssetLabel } from '@/lib/assetMarkdown'
import { isolateHistory } from '@codemirror/commands'
import { markdownLanguage } from '@codemirror/lang-markdown'
import { ensureSyntaxTree, indentUnit } from '@codemirror/language'
import {
  countColumn,
  EditorSelection,
  type ChangeSet,
  type ChangeSpec,
  type EditorState,
  type Extension,
} from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import type { SyntaxNode } from '@lezer/common'
import { REGEX as highlightPattern } from 'remark-flexible-markers'
import { markdownLink } from './documentEditor'

export { tabIndentKeyBinding } from './markdownListCommands'

// Use a real tab as the indent unit so `insertTab` (caret), `indentMore`
// (selection) and `indentLess` (Shift-Tab) all stay consistent — without this
// the selection/dedent paths would use CodeMirror's 2-space default while a
// collapsed-caret Tab inserts "\t".
export const tabIndentUnit: Extension = indentUnit.of('\t')

const inlineNodeNames = new Set(['Paragraph', 'TableCell', 'Task'])
function longestBacktickRun(text: string) {
  let max = 0
  for (const [run] of text.matchAll(/`+/g)) max = Math.max(max, run.length)
  return max
}

const markNodes: Record<string, string> = {
  '*': 'Emphasis',
  '**': 'StrongEmphasis',
  '~~': 'Strikethrough',
  '`': 'InlineCode',
}

function inlineBounds(node: SyntaxNode) {
  if (node.name.startsWith('ATXHeading')) {
    const open = node.getChild('HeaderMark')
    const close = node.lastChild
    return {
      from: open?.to ?? node.from,
      to:
        close?.name === 'HeaderMark' && close.from !== open?.from
          ? close.from
          : node.to,
    }
  }
  if (node.name.startsWith('SetextHeading')) {
    return { from: node.from, to: node.getChild('HeaderMark')?.from ?? node.to }
  }
  if (node.name === 'Task') {
    return { from: node.getChild('TaskMarker')?.to ?? node.from, to: node.to }
  }
  return { from: node.from, to: node.to }
}

function highlightDelimiters(
  state: EditorState,
  from: number,
  to: number,
  bounds: { from: number; to: number },
): ChangeSpec[] | undefined {
  const prefix = /=(?:[a-z])?=$/.exec(
    state.sliceDoc(Math.max(bounds.from, from - 3), from),
  )?.[0]
  const candidates = [[from, to]]
  if (prefix && to + 2 <= bounds.to) {
    candidates.push([from - prefix.length, to + 2])
  }

  for (const [start, end] of candidates) {
    const match = highlightPattern.exec(state.sliceDoc(start, end))
    if (match?.index !== 0 || match[0].length !== end - start) continue
    return [
      { from: start, to: start + match[1].length + 2 },
      { from: end - 2, to: end },
    ]
  }
}

// CommonMark cannot open emphasis between a letter and punctuation, or
// close it in the reverse case. Escape just the outside letter, keeping the
// visible text and the source selection intact (including surrogate pairs).
function escapeFlankingLetter(
  text: string,
  position: number,
  left: boolean,
): ChangeSpec | undefined {
  const letter = left ? Array.from(text).at(-1) : Array.from(text)[0]
  if (!letter || /[\s\p{P}\p{S}]/u.test(letter)) return
  const from = left ? position - letter.length : position
  return {
    from,
    to: from + letter.length,
    insert: `&#x${letter.codePointAt(0)!.toString(16).toUpperCase()};`,
  }
}

// Remember how to undo generated escapes and split spans only for the exact
// new document. Never decode entities the author may have written by hand.
const sourceToggles = new WeakMap<
  EditorState['doc'],
  { marker: string; from: number; to: number; undo: ChangeSet }
>()

function adjacentDelimiter(
  node: SyntaxNode | null,
  position: number,
  side: 'left' | 'right',
  mark: string,
  marker: string,
  state: EditorState,
) {
  while (node && node.name !== mark) node = node.parent
  const delimiter = side === 'left' ? node?.lastChild : node?.firstChild
  if (
    delimiter &&
    (side === 'left' ? delimiter.to : delimiter.from) === position &&
    state.sliceDoc(delimiter.from, delimiter.to) === marker
  )
    return { from: delimiter.from, to: delimiter.to }
}

export function insertWrappedText(view: EditorView, before: string) {
  const { state } = view
  if (state.readOnly) return
  const { from, to, anchor } = state.selection.main
  const tree = ensureSyntaxTree(state, to)
  if (!tree) return

  // Do not turn the formatting syntax into literal code or part of a URL.
  let cutsLiteral = false
  tree.iterate({
    from,
    to,
    enter({ node, name, from: start, to: end }) {
      if (
        [
          'InlineCode',
          'FencedCode',
          'CodeBlock',
          'URL',
          'LinkTitle',
          'HTMLTag',
        ].includes(name) &&
        from < end &&
        start < to &&
        (start < from ||
          to < end ||
          (name === 'URL' && start === from && end === to)) &&
        !(
          before === '`' &&
          name === 'InlineCode' &&
          node.firstChild?.to === from &&
          node.lastChild?.from === to
        )
      ) {
        cutsLiteral = true
        return false
      }
    },
  })
  if (cutsLiteral) return

  if (from === to) {
    view.dispatch({
      changes: { from, insert: before + before },
      selection: { anchor: from + before.length },
      annotations: isolateHistory.of('full'),
    })
    view.focus()
    return
  }

  const previous = sourceToggles.get(state.doc)
  if (
    previous?.marker === before &&
    previous.from === from &&
    previous.to === to
  ) {
    view.dispatch({
      changes: previous.undo,
      annotations: isolateHistory.of('full'),
    })
    view.focus()
    return
  }

  let rememberToggle = false
  const changes: ChangeSpec[] = []
  const mark = markNodes[before]
  const emphasis = before === '*' || before === '**' || before === '~~'
  tree.iterate({
    from,
    to,
    enter(ref) {
      const { node, name } = ref
      if (!inlineNodeNames.has(name) && !/^(ATX|Setext)Heading/.test(name))
        return
      const bounds = inlineBounds(node)
      let start = Math.max(from, bounds.from)
      let end = Math.min(to, bounds.to)
      if (start >= end) return false

      const selected = state.sliceDoc(start, end)
      start += selected.length - selected.trimStart().length
      end -= selected.length - selected.trimEnd().length
      if (start >= end) return false

      // Only toggle an actual Markdown node, so italic can remove existing
      // underscores without stripping a star from around bold text.
      let existing: SyntaxNode | undefined
      let containing: SyntaxNode | undefined
      if (mark) {
        tree.iterate({
          from: start,
          to: end,
          enter(token) {
            const open = token.node.firstChild
            const close = token.node.lastChild
            if (
              token.name === mark &&
              open &&
              close &&
              (token.from === start || open.to === start) &&
              (token.to === end || close.from === end)
            ) {
              existing = token.node
              return false
            }
            if (
              emphasis &&
              token.name === mark &&
              open &&
              close &&
              open.to <= start &&
              end <= close.from
            ) {
              containing = token.node
            }
          },
        })
      }
      if (existing?.firstChild && existing.lastChild) {
        const { firstChild, lastChild } = existing
        changes.push(
          { from: firstChild.from, to: firstChild.to },
          { from: lastChild.from, to: lastChild.to },
        )
      } else if (containing?.firstChild && containing.lastChild) {
        // Only the middle of an existing span was selected. Keep a single
        // delimiter around each remaining run and remove empty runs.
        const open = containing.firstChild
        const close = containing.lastChild
        const left = state.sliceDoc(open.to, start).trimEnd()
        const right = state.sliceDoc(end, close.from).trimStart()
        // Underscores cannot delimit emphasis inside a word. Normalize the
        // surviving fragments and keep spaces outside their new boundaries.
        changes.push({
          from: open.from,
          to: open.to,
          insert: left ? before : '',
        })
        if (left) changes.push({ from: open.to + left.length, insert: before })
        if (right)
          changes.push({ from: close.from - right.length, insert: before })
        changes.push({
          from: close.from,
          to: close.to,
          insert: right ? before : '',
        })
        rememberToggle = true
      } else {
        const highlight =
          before === '=='
            ? highlightDelimiters(state, start, end, bounds)
            : undefined
        if (highlight) {
          changes.push(...highlight)
          return false
        }
        const content = state.sliceDoc(start, end)
        if (emphasis) {
          const left = adjacentDelimiter(
            tree.resolve(start, -1),
            start,
            'left',
            mark,
            before,
            state,
          )
          const right = adjacentDelimiter(
            tree.resolve(end, 1),
            end,
            'right',
            mark,
            before,
            state,
          )
          const leading = /^[\p{P}\p{S}]/u.test(content)
            ? escapeFlankingLetter(
                state.sliceDoc(Math.max(start - 2, bounds.from), start),
                start,
                true,
              )
            : undefined
          const trailing = /[\p{P}\p{S}]$/u.test(content)
            ? escapeFlankingLetter(
                state.sliceDoc(end, Math.min(end + 2, bounds.to)),
                end,
                false,
              )
            : undefined
          if (leading || trailing) rememberToggle = true
          if (leading) changes.push(leading)
          changes.push(
            left ?? { from: start, insert: before },
            right ?? { from: end, insert: before },
          )
          if (trailing) changes.push(trailing)
          return false
        }
        const runLength = before === '`' ? longestBacktickRun(content) : 0
        const fence = runLength ? before.repeat(runLength + 1) : before
        const pad = before === '`' && /^`|`$/.test(content) ? ' ' : ''
        changes.push(
          { from: start, insert: fence + pad },
          { from: end, insert: pad + fence },
        )
      }
      return false
    },
  })
  if (!changes.length) return

  const edits = state.changes(changes)
  const start = edits.mapPos(from, 1)
  const end = edits.mapPos(to, -1)
  view.dispatch({
    changes: edits,
    annotations: isolateHistory.of('full'),
    selection:
      anchor === from
        ? EditorSelection.range(start, end)
        : EditorSelection.range(end, start),
  })
  if (rememberToggle)
    sourceToggles.set(view.state.doc, {
      marker: before,
      from: start,
      to: end,
      undo: edits.invert(state.doc),
    })
  view.focus()
}

function leadingBreaks(text: string) {
  if (!text.length) return ''
  if (text.endsWith('\n\n')) return ''
  return text.endsWith('\n') ? '\n' : '\n\n'
}

function trailingBreaks(text: string) {
  if (!text.length || text.startsWith('\n\n')) return ''
  return text.startsWith('\n') ? '\n' : '\n\n'
}

export function insertMarkdownBlock(
  view: EditorView,
  content: string,
  { replaceSelection = false, cursorOffset = content.length } = {},
) {
  const { state } = view
  if (state.readOnly) return
  let { from, to } = state.selection.main
  if (!replaceSelection) {
    // Keep existing lists, tables and fenced blocks intact when inserting beside them.
    let node = ensureSyntaxTree(state, from)?.resolveInner(from, -1)
    while (node?.parent && node.parent.name !== 'Document') node = node.parent
    if (node?.type.isTop === false && node.name !== 'Paragraph') {
      from = state.doc.lineAt(node.to).to
    }
    to = from
  }

  const before = leadingBreaks(state.sliceDoc(Math.max(0, from - 2), from))
  const after = trailingBreaks(
    state.sliceDoc(to, Math.min(state.doc.length, to + 2)),
  )
  view.dispatch({
    changes: { from, to, insert: before + content + after },
    annotations: isolateHistory.of('full'),
    selection: { anchor: from + before.length + cursorOffset },
    scrollIntoView: true,
  })
  view.focus()
}

const codeSelectionBoundaries = new Set([
  'Blockquote',
  'BulletList',
  'OrderedList',
  'Table',
  'FencedCode',
  'CodeBlock',
  'Link',
  'Autolink',
  'Image',
  'Emphasis',
  'StrongEmphasis',
  'Strikethrough',
  'InlineCode',
  'HTMLTag',
])

function canWrapInCodeBlock(state: EditorState, from: number, to: number) {
  const tree = ensureSyntaxTree(state, state.doc.length)
  if (!tree) return false
  let complete = true
  tree.iterate({
    from,
    to,
    enter({ from: start, to: end, name }) {
      if (
        codeSelectionBoundaries.has(name) &&
        from < end &&
        start < to &&
        (start < from || to < end)
      ) {
        complete = false
        return false
      }
    },
  })
  return complete
}

export function insertCodeBlock(view: EditorView) {
  const { state } = view
  const { from, to } = state.selection.main
  if (from !== to && !canWrapInCodeBlock(state, from, to)) return
  const body = state.sliceDoc(from, to)
  const fence = '`'.repeat(Math.max(3, longestBacktickRun(body) + 1))
  insertMarkdownBlock(view, fence + '\n' + body + '\n' + fence, {
    replaceSelection: from !== to,
    cursorOffset: fence.length + 1 + body.length,
  })
}

type SourceLinkScope = {
  label: { from: number; to: number }
  text: { from: number; to: number }
  url: { from: number; to: number }
}

const labelWrappers = new Set(Object.values(markNodes))

function coversVisibleLinkLabel(
  node: SyntaxNode,
  label: { from: number; to: number },
  from: number,
  to: number,
): boolean {
  let bounds = label
  for (;;) {
    if (bounds.from === from && bounds.to === to) return true
    const wrapper = node.childAfter(bounds.from)
    if (
      !wrapper ||
      wrapper.from !== bounds.from ||
      wrapper.to !== bounds.to ||
      !labelWrappers.has(wrapper.name) ||
      !wrapper.firstChild ||
      !wrapper.lastChild
    )
      return false

    bounds = { from: wrapper.firstChild.to, to: wrapper.lastChild.from }
    node = wrapper
  }
}

function sourceLinkScope(
  state: EditorState,
): SourceLinkScope | 'partial' | undefined {
  const { from, to } = state.selection.main
  const tree = ensureSyntaxTree(state, state.doc.length)
  if (!tree) return 'partial'
  let scope: SourceLinkScope | 'partial' | undefined
  tree.iterate({
    from,
    to,
    enter({ name, node }) {
      if (!['Link', 'Image', 'Autolink'].includes(name)) return
      if (node.to <= from || node.from >= to) return false
      const [start, end, opening] = node.getChildren('LinkMark')
      const isDirectLink =
        name === 'Link' &&
        opening &&
        state.sliceDoc(opening.from, opening.to) === '('
      const label = isDirectLink ? { from: start.to, to: end.from } : undefined
      const selectionCoversLabel =
        label && from !== to && coversVisibleLinkLabel(node, label, from, to)
      if (
        opening &&
        label &&
        ((from === node.from && to === node.to) ||
          selectionCoversLabel ||
          (from === to && label.from <= from && from <= label.to))
      ) {
        const url = node.getChild('URL')
        scope = {
          label,
          text: selectionCoversLabel ? { from, to } : label,
          url: { from: url?.from ?? opening.to, to: url?.to ?? opening.to },
        }
      } else if (name !== 'Link' || node.from <= from || to <= node.to) {
        scope = 'partial'
      }
      return false
    },
  })
  return scope
}

export function getSourceLinkText(state: EditorState) {
  const scope = sourceLinkScope(state)
  const range = scope && scope !== 'partial' ? scope.text : state.selection.main
  return state.sliceDoc(range.from, range.to)
}

export function insertSourceLink(view: EditorView, text: string, href: string) {
  const { state } = view
  if (state.readOnly) return false
  const scope = sourceLinkScope(state)
  if (scope === 'partial') return false
  const { from, to } = state.selection.main
  let changes
  if (scope) {
    const { label, url } = scope
    // Use the existing link serializer for each component and keep the original
    // label markup and title around a destination-only edit.
    const edits: ChangeSpec[] = [
      { ...url, insert: markdownLink('', href).slice('[]('.length, -1) },
    ]
    if (state.sliceDoc(scope.text.from, scope.text.to) !== text) {
      edits.push({
        ...label,
        insert: markdownLink(text, '/').slice(1, -'](/)'.length),
      })
    }
    changes = state.changes(edits)
  } else {
    changes = state.changes({ from, to, insert: markdownLink(text, href) })
  }
  if (!changes.apply(state.doc).eq(state.doc)) {
    view.dispatch({
      changes,
      annotations: isolateHistory.of('full'),
      selection: { anchor: changes.mapPos(to, 1) },
      scrollIntoView: true,
    })
  }
  view.focus()
  return true
}

export function hasMarkdownBlock(content: string) {
  const block = markdownLanguage.parser.parse(content).topNode.firstChild
  return Boolean(block && (block.name !== 'Paragraph' || block.nextSibling))
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

// Replaces a filename in markdown link/image targets (`[text](.../old)` -> `[text](.../new)`).
// Also updates the link/alt text itself when it exactly matches the old filename, since
// inserted assets default to using the filename as their alt/link text.
export function replaceFilenameInText(
  docText: string,
  before: string,
  after: string,
) {
  const newFilename = after.startsWith('/') ? after.slice(1) : after
  const escapedLabel = escapeAssetLabel(before)
  const newLabel = escapeAssetLabel(newFilename)
  const newPath = encodeAssetPath(newFilename)
  const names = [before, encodeAssetPath(before)].map(escapeRegExp).join('|')
  const regex = new RegExp(
    `(!?\\[)((?:\\\\.|[^\\]\\\\])*?)(\\]\\((?:(?!\\]\\().)*?\\/)(?:${names})(\\))`,
    'g',
  )

  return docText.replace(
    regex,
    (_match, bracket, altText, pathPrefix, closeParen) => {
      const newAltText =
        altText === before || altText === escapedLabel ? newLabel : altText
      return `${bracket}${newAltText}${pathPrefix}${newPath}${closeParen}`
    },
  )
}

function changeSetextHeading(
  state: EditorState,
  heading: SyntaxNode,
  level: 1 | 2 | 3,
): ChangeSpec[] {
  const underline = heading.getChild('HeaderMark')
  if (!underline) return []
  const first = state.doc.lineAt(heading.from)
  const rule = state.doc.lineAt(underline.from)
  const last = state.doc.line(rule.number - 1)

  if (first.number !== last.number && level <= 2) {
    // Setext can carry separate lines, including hard breaks.
    return [
      {
        from: underline.from,
        to: underline.to,
        insert: (level === 1 ? '=' : '-').repeat(underline.to - underline.from),
      },
    ]
  }
  if (heading.getChild('HardBreak')) return []

  const changes: ChangeSpec[] = [
    { from: heading.from, insert: '#'.repeat(level) + ' ' },
    { from: last.to, to: rule.to },
  ]
  const quoteMarks = heading.getChildren('QuoteMark').reverse()
  for (let index = first.number + 1; index <= last.number; index++) {
    const line = state.doc.line(index)
    const quote = quoteMarks.find(
      (mark) => mark.from >= line.from && mark.to <= line.to,
    )
    const start = quote?.to ?? line.from
    const whitespace = /^[ \t]*/.exec(state.sliceDoc(start, line.to))![0]
    changes.push({
      from: state.doc.line(index - 1).to,
      to: start + whitespace.length,
      insert: ' ',
    })
  }
  // An ATX heading would hide trailing literal hashes as a closing marker.
  const literalHashes = /[ \t](#+)[ \t]*$/.exec(last.text)
  if (literalHashes) {
    changes.push({ from: last.from + literalHashes.index + 1, insert: '\\' })
  }
  return changes
}

// Set a title level without leaving old Markdown markers in the title or body.
export function insertHeadingAtStart(view: EditorView, level: 1 | 2 | 3) {
  const { state } = view
  if (state.readOnly) return
  const line = state.doc.lineAt(state.selection.main.from)
  const nextLine = state.doc.line(Math.min(line.number + 1, state.doc.lines))
  const tree = ensureSyntaxTree(state, nextLine.to)
  if (!tree) return

  const prefix = '#'.repeat(level)
  let change: ChangeSpec | undefined
  let contentStart: number | undefined
  let listItem: SyntaxNode | undefined
  let emptyListMarker = false
  tree.iterate({
    from: line.from,
    to: line.to,
    enter({ name, node }) {
      if (['FencedCode', 'CodeBlock', 'Table', 'Task'].includes(name)) {
        change = []
        return false
      }
      if (name.startsWith('SetextHeading')) {
        change = changeSetextHeading(state, node, level)
        return false
      }
      if (name === 'ListItem') listItem = node
      if (node.from < line.from) return
      if (name === 'ListMark' && node.to === line.to) {
        contentStart = node.to
        emptyListMarker = true
      }
      if (name === 'Paragraph') contentStart = node.from
      if (!name.startsWith('ATXHeading')) return
      const marker = node.getChild('HeaderMark')
      if (!marker) return
      change = {
        from: marker.from,
        to: marker.to,
        insert: prefix + (marker.to === line.to ? ' ' : ''),
      }
      return false
    },
  })
  if (!change) {
    // A continuation becomes a separate heading inside its existing item
    // only if the original indentation is sufficient to keep it there.
    if (listItem && contentStart === undefined) {
      const paragraph = listItem.getChild('Paragraph')
      if (!paragraph) return
      const first = state.doc.lineAt(paragraph.from)
      const firstIndent = countColumn(
        state.sliceDoc(first.from, paragraph.from),
        4,
      )
      const continuation = /^(?:[ \t]*>[ \t]?)*[ \t]*/.exec(line.text)![0]
      const indent = countColumn(continuation, 4)
      if (indent < firstIndent || indent >= firstIndent + 4) return
      contentStart = line.from + continuation.length
    }
    const lead = /^(?: {0,3}>[ \t]?)* {0,3}/.exec(line.text)![0]
    // Apply a heading inside the existing quote container, if present.
    change = {
      from: contentStart ?? line.from + lead.length,
      insert: (emptyListMarker ? ' ' : '') + prefix + ' ',
    }
  }

  const changes = state.changes(change)
  if (!changes.apply(state.doc).eq(state.doc)) {
    view.dispatch({
      changes,
      annotations: isolateHistory.of('full'),
      selection: state.selection.map(changes, 1),
      scrollIntoView: true,
    })
  }
  view.focus()
}
