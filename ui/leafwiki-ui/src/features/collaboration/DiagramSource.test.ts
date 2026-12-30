import { describe, expect, it } from 'vitest'
import { readVisualDraft } from '../editor/visual/model'
import { readDiagram, writeDiagram } from './DiagramSource'
import { initialGraph } from './GraphSource'
import {
  readStructured,
  sameUnmanagedSources,
  structuredNode,
} from './StructuredBlockSource'

const sequence = '@startuml\nAlice -> Bob : Hello\n@enduml'
const chart = 'flowchart LR\nA --> B'
const wrap = (code: string, lang = 'mermaid') =>
  ['```' + lang, code, '```'].join('\n')
describe('standalone diagram fences', () => {
  it.each([
    ['mermaid', chart],
    ['plantuml', sequence],
    ['mindmap', initialGraph('mindmap')],
    ['flowchart', initialGraph('flowchart')],
  ] as const)('round trips a %s as a single protected source', (kind, code) => {
    const markdown = wrap(
      code,
      kind === 'plantuml' ? kind : 'mermaid',
    ).replaceAll('\n', '\r\n')
    const node = structuredNode({ kind, code }, '\r\n')!
    expect(node.attrs.source).toBe(markdown)
    const result = readStructured(node)!
    expect(result).toMatchObject({ kind, code })
    expect(structuredNode(result, '\r\n')?.attrs.source).toBe(markdown)
    expect(sameUnmanagedSources(markdown, '')).toBe(false)
    expect(sameUnmanagedSources(markdown, markdown + '\r\n\r\ntext')).toBe(true)
  })
  it('preserves case, whitespace and original delimiters when editing', () => {
    const source = '~~~~ MeRmAiD  \n' + chart + '\n~~~~~'
    const initial = readDiagram(source)!
    expect(writeDiagram({ ...initial, code: chart + '\nB --> C' })).toBe(
      source.replace('B\n', 'B\nB --> C\n'),
    )
  })
  it.each([
    '```mermaid\n' + chart,
    '```mermaid\n' + chart + '\n~~~',
    '~~~~mermaid\n' + chart + '\n~~~',
    '~~~mermaid title\n' + chart + '\n~~~',
    wrap(chart, 'javascript'),
  ])('keeps unrecognized fences in the raw editor', (source) => {
    expect(readDiagram(source)).toBeUndefined()
  })
  it('cannot add unrelated blocks or overwrite a protected neighbor', () => {
    for (const code of [
      chart + '\n```\n\n# Other',
      chart + '\n   ````\t\n\nOther',
      chart + '\0',
      '  ',
    ])
      expect(writeDiagram({ kind: 'mermaid', code })).toBeUndefined()
    const legacy = wrap(chart, 'mermaid')
    const changed = wrap(chart + '\nB-->C', 'mermaid')
    expect(sameUnmanagedSources(legacy, changed)).toBe(false)
    expect(sameUnmanagedSources(legacy, legacy + '\n\n' + legacy)).toBe(false)
  })
  it('retains unknown graph extensions without substituting the template', () => {
    const raw = wrap(initialGraph('mindmap') + '\n  %% notes')
    const block = readVisualDraft(raw).doc.firstChild!
    const value = readStructured(block)!
    expect(value.kind).toBe('mermaid')
    expect(structuredNode(value)?.attrs.source).toBe(raw)
  })
})
