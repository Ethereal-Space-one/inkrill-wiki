import { identifyGraph, type GraphKind } from './GraphSource'

export type DiagramKind = GraphKind | 'mermaid' | 'plantuml'
export type DiagramValue = {
  kind: DiagramKind
  code: string
  // Preserve the user's original fence, capitalization and spacing when editing.
  fence?: { open: string; close: string }
}

export function isDiagramKind(value: string | undefined): value is DiagramKind {
  return (
    value === 'mermaid' ||
    value === 'plantuml' ||
    value === 'mindmap' ||
    value === 'flowchart'
  )
}

const opening = /^(`{3,}|~{3,})[ \t]*(mermaid|plantuml)[ \t]*$/i
const closing = /^(`{3,}|~{3,})[ \t]*$/
export function readDiagram(source: string): DiagramValue | undefined {
  const start = source.indexOf('\n')
  const end = source.lastIndexOf('\n')
  if (start < 0 || start >= end) return
  const open = source.slice(0, start)
  const close = source.slice(end + 1)
  const header = opening.exec(open)
  const footer = closing.exec(close)
  if (
    !header ||
    !footer ||
    footer[1][0] !== header[1][0] ||
    footer[1].length < header[1].length
  )
    return
  const code = source.slice(start + 1, end)
  const kind =
    header[2].toLowerCase() === 'plantuml'
      ? 'plantuml'
      : (identifyGraph(code) ?? 'mermaid')
  return { kind, code, fence: { open, close } }
}

export function writeDiagram(value: DiagramValue) {
  const { kind, code, fence } = value
  if (!code.trim() || /[\r\0]/.test(code)) return
  const lang = kind === 'plantuml' ? kind : 'mermaid'
  const marker = '```'
  const { open, close } = fence ?? { open: marker + lang, close: marker }
  const source = [open, code, close].join('\n')
  const parsed = readDiagram(source)
  if (!parsed || parsed.kind !== kind || parsed.code !== code) return
  // Even a syntactically valid diagram cannot be allowed to end its outer block.
  const delimiter = opening.exec(open)?.[1]
  if (
    !delimiter ||
    code
      .split('\n')
      .some(
        (line) =>
          line.trimStart().startsWith(delimiter) &&
          /^(?:`+|~+)$/.test(line.trim()),
      )
  )
    return
  return source
}
