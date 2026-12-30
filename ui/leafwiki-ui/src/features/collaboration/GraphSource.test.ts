import {
  changeNode,
  identifyGraph,
  initialGraph,
  readGraph,
  writeGraph,
  type GraphKind,
} from './GraphSource'

const example = (kind: GraphKind) => readGraph(initialGraph(kind))!

it.each(['mindmap', 'flowchart'] as const)(
  'round-trips the %s example with its real Mermaid parser',
  async (kind) => {
    const { default: mermaid } = await import('mermaid')
    const source = initialGraph(kind)
    expect(identifyGraph(source)).toBe(kind)
    expect(writeGraph(readGraph(source)!)).toBe(source)
    await expect(mermaid.parse(source)).resolves.toBeTruthy()
    const graph = example(kind)
    const special = '进度 🚀 "A" & <B> #34; %%{init}%% | [选项] \\ *目标* _abc_'
    graph.nodes[0].text = special
    if (kind === 'flowchart') {
      graph.nodes[1].shape = 'decision'
      graph.edges[0].text = special
      graph.direction = 'TB'
    }
    const encoded = writeGraph(graph)!
    expect(encoded).not.toContain('<B>')
    expect(encoded).not.toContain('%%{')
    expect(readGraph(encoded)).toEqual(graph)
    await expect(mermaid.parse(encoded)).resolves.toBeTruthy()
  },
)

it.each(['mindmap', 'flowchart'] as const)(
  'leaves plain and incompatible %s diagrams untouched',
  (kind) => {
    const code = initialGraph(kind)
    for (const altered of [
      code.replace(/ {2}%%.*\n/, ''),
      code.replace('-v1', '-v2'),
      code + '\n  class n1 custom',
      code + '\n  n1["Duplicate identifier"]',
      code + '\n  n2 --> n1000',
      code.replace('n1(', 'n1['),
      code + '\n  n99["   "]',
      code + '\n  n99["<a>"]',
      code.replace('n1(', 'n1("intruder")\n  n2('),
      code + '\n  n100["#60;"]\n\n',
    ])
      expect(identifyGraph(altered)).toBeUndefined()
  },
)

it('does not silently flatten unsupported topic hierarchies', () => {
  const code = initialGraph('mindmap')
  for (const altered of [
    code.replace('    n2', '  n2'),
    code.replace('    n2', '      n2'),
    code.replace('    n2', '   n2'),
    code.replace('    n2', '\t\tn2'),
    code + '\n  n1 --> n2',
  ])
    expect(readGraph(altered)).toBeUndefined()
})

it('only accepts complete, single-line, reversible labels', () => {
  const flow = example('flowchart')
  for (const text of [
    '',
    '  ',
    'line\nbreak',
    '\t',
    '\u2028',
    '\u0000',
    'a'.repeat(121),
  ]) {
    flow.nodes[0].text = text
    expect(writeGraph(flow)).toBeNull()
  }
  const emptyEdge = example('flowchart')
  emptyEdge.edges[0].text = ' '
  expect(writeGraph(emptyEdge)).toBeNull()
  emptyEdge.edges[0].text = ''
  expect(readGraph(writeGraph(emptyEdge)!)).toEqual(emptyEdge)
})

it('moves topics together with all descendants without taking later siblings on promotion', () => {
  const tree = example('mindmap')
  const child = changeNode(tree, 1, 'add')!
  child.nodes[2].text = '子节点'
  const grandchild = changeNode(child, 2, 'add')!
  grandchild.nodes[3].text = '孙节点'
  const down = changeNode(grandchild, 1, 'down')!
  expect(down.nodes.map((n) => n.id)).toEqual([1, 3, 2, 4, 5])
  expect(changeNode(down, 2, 'up')).toEqual(grandchild)
  const nested = changeNode(down, 2, 'indent')!
  expect(nested.nodes.map((n) => n.depth)).toEqual([0, 1, 2, 3, 4])
  expect(changeNode(nested, 2, 'outdent')).toEqual(down)
  const promoted = changeNode(nested, 1, 'remove')!
  expect(promoted.nodes.map((n) => n.depth)).toEqual([0, 1, 2, 3])
  const last = changeNode(nested, 1, 'add')!
  last.nodes[5].text = '同级'
  const firstMoved = changeNode(last, 2, 'outdent')!
  expect(firstMoved.nodes.map((n) => [n.id, n.depth])).toEqual([
    [1, 0],
    [3, 1],
    [6, 2],
    [2, 1],
    [4, 2],
    [5, 3],
  ])
  expect(readGraph(writeGraph(firstMoved)!)).toEqual(firstMoved)
  expect(tree).toEqual(example('mindmap'))
})

it('keeps at least the root and respects the boundaries of each level', () => {
  const tree = example('mindmap')
  expect(changeNode(tree, 0, 'remove')).toBeUndefined()
  expect(changeNode(tree, 1, 'outdent')).toBeUndefined()
  expect(changeNode(tree, 1, 'indent')).toBeUndefined()
  expect(changeNode(tree, 1, 'up')).toBeUndefined()
  expect(changeNode(tree, 2, 'down')).toBeUndefined()
  expect(writeGraph(changeNode(tree, 1, 'add')!)).toBeNull()
})

it('flow order changes never retarget edges and deletion removes only incident edges', () => {
  const flow = example('flowchart')
  flow.edges.push(
    { from: 3, to: 1, text: '再试' },
    { from: 2, to: 2, text: '重试' },
  )
  const moved = changeNode(flow, 0, 'down')!
  expect(moved.nodes.map((n) => n.id)).toEqual([2, 1, 3])
  expect(moved.edges).toEqual(flow.edges)
  const deleted = changeNode(moved, 0, 'remove')!
  expect(deleted.edges).toEqual([{ from: 3, to: 1, text: '再试' }])
  expect(readGraph(writeGraph(deleted)!)).toEqual(deleted)
  expect(
    changeNode(changeNode(deleted, 0, 'remove')!, 0, 'remove'),
  ).toBeUndefined()
})
