import { syntaxTree } from '@codemirror/language'
import type { EditorState } from '@codemirror/state'
import { REGEX_GLOBAL as highlights } from 'remark-flexible-markers'

const formats = {
  StrongEmphasis: 'bold',
  Emphasis: 'italic',
  Strikethrough: 'strikethrough',
  InlineCode: 'inlineCode',
  FencedCode: 'codeBlock',
  CodeBlock: 'codeBlock',
  Link: 'link',
  Autolink: 'link',
  URL: 'link',
  ATXHeading1: 'heading1',
  ATXHeading2: 'heading2',
  ATXHeading3: 'heading3',
  SetextHeading1: 'heading1',
  SetextHeading2: 'heading2',
} as const
type Format = (typeof formats)[keyof typeof formats] | 'highlight'
export type MarkdownFormats = Partial<Record<Format, true | 'mixed'>>

// A cursor inside a delimiter pair belongs to that format. Immediately
// outside the pair it types plain text. Block formats include both edges.
export function markdownFormats(state: EditorState): MarkdownFormats {
  const result: MarkdownFormats = {}
  const { from, to, empty } = state.selection.main
  const tree = syntaxTree(state)
  function mark(format: Format, start: number, end: number) {
    if (empty && (format === 'codeBlock' || format.startsWith('heading'))) {
      result[format] = true
    } else if (start < to && from < end && result[format] !== true) {
      result[format] = (start <= from && to <= end) || 'mixed'
    }
  }

  tree.iterate({
    from,
    to,
    enter(ref) {
      const { name } = ref
      if (name === 'Image') return false
      const format = formats[name as keyof typeof formats]
      if (!format) return
      // Lezer also tokenizes ordinary [brackets] as a possible shortcut
      // reference. Avoid highlighting those as confirmed destinations.
      if (
        name === 'Link' &&
        ref.node.getChildren('LinkMark').length === 2 &&
        !ref.node.getChild('LinkLabel')
      )
        return
      if (name === 'URL' && ref.node.parent?.name === 'LinkReference') return
      mark(format, ref.from, ref.to)
      if (format === 'codeBlock' || format === 'inlineCode') return false
    },
  })

  // Highlights are a preview extension, not part of CodeMirror's Markdown
  // grammar. Limit this extra scan to selected lines containing a closer.
  const last = state.doc.lineAt(to).number
  for (let i = state.doc.lineAt(from).number; i <= last; i++) {
    const line = state.doc.line(i)
    if (!line.text.includes('==')) continue
    let text = ''
    let pos = line.from
    tree.iterate({
      from: line.from,
      to: line.to,
      enter(token) {
        if (
          ![
            'InlineCode',
            'FencedCode',
            'CodeBlock',
            'URL',
            'LinkTitle',
            'HTMLTag',
            'HTMLBlock',
            'Image',
            'Escape',
          ].includes(token.name)
        )
          return
        const start = Math.max(token.from, line.from)
        const end = Math.min(token.to, line.to)
        text += state.sliceDoc(pos, start) + 'x'.repeat(end - start)
        pos = end
        return false
      },
    })
    text += state.sliceDoc(pos, line.to)
    for (const match of text.matchAll(highlights)) {
      const start = line.from + match.index
      mark('highlight', start, start + match[0].length)
    }
  }
  return result
}
