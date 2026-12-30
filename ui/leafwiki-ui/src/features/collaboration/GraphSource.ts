import i18n from '@/lib/i18n'

export type GraphKind = 'mindmap' | 'flowchart'
export type Shape = 'step' | 'decision' | 'terminal'
export type Direction = 'LR' | 'TB' | 'RL' | 'BT'
export type GraphNode = {
  id: number
  text: string
  depth: number
  shape: Shape
}
export type Edge = { from: number; to: number; text: string }
export type Graph = {
  kind: GraphKind
  direction: Direction
  nodes: GraphNode[]
  edges: Edge[]
}

const shapes: Record<Shape, [string, string]> = {
  step: ['[', ']'],
  decision: ['{', '}'],
  terminal: ['(', ')'],
}
const marker = (kind: GraphKind) => '  %% inkrill-' + kind + '-v1'
const textLimit = 120

// Mermaid accepts decimal entities in both node and edge labels. Quote all
// labels, and keep Markdown, HTML and directives out of the diagram grammar.
function encode(text: string) {
  return text.replace(
    /["&<>#%|\x60\\[\]_$*~!ﬂ]/g,
    (ch) => '#' + ch.charCodeAt(0) + ';',
  )
}
function decode(text: string) {
  return text.replace(/#(\d{1,5});/g, (_, n) => String.fromCharCode(Number(n)))
}
function validText(value: string) {
  return (
    !!value.trim() &&
    value.length <= textLimit &&
    !/[\p{Cc}\p{Zl}\p{Zp}\p{Cs}]/u.test(value)
  )
}

export function writeGraph({
  kind,
  direction,
  nodes,
  edges,
}: Graph): string | null {
  const mind = kind === 'mindmap'
  if (!nodes.length || (mind && edges.length)) return null
  const lines = [mind ? 'mindmap' : 'flowchart ' + direction, marker(kind)]
  const ids = new Set<number>()
  for (const [i, node] of nodes.entries()) {
    const { id, text, depth, shape } = node
    if (ids.has(id) || !Number.isSafeInteger(id) || id < 1 || !validText(text))
      return null
    if (mind && i > 0) {
      if (
        depth < 1 ||
        depth > nodes[i - 1].depth + 1 ||
        !Number.isInteger(depth)
      )
        return null
    } else if (depth !== 0) return null
    ids.add(id)
    const [open, close] = shapes[shape]
    lines.push(
      '  '.repeat(depth + 1) +
        'n' +
        id +
        open +
        '"' +
        encode(text) +
        '"' +
        close,
    )
  }
  for (const { from, to, text } of edges) {
    if (!ids.has(from) || !ids.has(to) || (text && !validText(text)))
      return null
    const label = text ? '|"' + encode(text) + '"|' : ''
    lines.push('  n' + from + ' -->' + label + ' n' + to)
  }
  return lines.join('\n')
}

// Only offer visual editing when it can reproduce every byte of the body.
// Extra lines, styles or an unsupported graph must stay in the source editor.
export function readGraph(code: string): Graph | undefined {
  if (!code.startsWith('mindmap\n') && !code.startsWith('flowchart ')) return
  const [header, tag, ...lines] = code.split('\n')
  const kind = header === 'mindmap' ? 'mindmap' : 'flowchart'
  if (tag !== marker(kind)) return
  const direction = header.slice(10)
  if (kind === 'flowchart' && !['LR', 'TB', 'RL', 'BT'].includes(direction))
    return
  const graph: Graph = {
    kind,
    direction: kind === 'mindmap' ? 'LR' : (direction as Direction),
    nodes: [],
    edges: [],
  }
  for (const line of lines) {
    const node = /^( +)n(\d+)([[({])"([^"]+)"[\])}]$/.exec(line)
    if (node) {
      const shape =
        node[3] === '[' ? 'step' : node[3] === '{' ? 'decision' : 'terminal'
      if (
        kind === 'mindmap' &&
        shape !== (graph.nodes.length ? 'step' : 'terminal')
      )
        return
      graph.nodes.push({
        id: Number(node[2]),
        depth: node[1].length / 2 - 1,
        shape,
        text: decode(node[4]),
      })
      continue
    }
    const edge = /^ {2}n(\d+) -->(?:\|"([^"]+)"\|)? n(\d+)$/.exec(line)
    if (!edge) return
    graph.edges.push({
      from: Number(edge[1]),
      to: Number(edge[3]),
      text: decode(edge[2] ?? ''),
    })
  }
  return writeGraph(graph) === code ? graph : undefined
}

export function identifyGraph(code: string) {
  return readGraph(code)?.kind
}

export function initialGraph(kind: GraphKind) {
  const mind = kind === 'mindmap'
  const nodes: GraphNode[] = (
    mind ? ['topic', 'branchA', 'branchB'] : ['start', 'task', 'finish']
  ).map((key, i) => ({
    id: i + 1,
    text: i18n.t('graph.' + key, { ns: 'editor' }),
    depth: mind && i > 0 ? 1 : 0,
    shape: i === 0 || (!mind && i === 2) ? 'terminal' : 'step',
  }))
  return writeGraph({
    kind,
    direction: 'LR',
    nodes,
    edges: mind
      ? []
      : [
          { from: 1, to: 2, text: '' },
          { from: 2, to: 3, text: '' },
        ],
  })!
}

export type NodeAction = 'up' | 'down' | 'indent' | 'outdent' | 'add' | 'remove'

// Mind maps use a pre-order list. Move a complete branch as one interval,
// even if the selection is several levels deep.
export function changeNode(
  graph: Graph,
  index: number,
  action: NodeAction,
): Graph | undefined {
  const { nodes, edges, kind } = graph
  const mind = kind === 'mindmap'
  const node = nodes[index]
  const { depth } = node
  if (mind && index === 0 && action !== 'add') return
  function after(i: number) {
    let end = i + 1
    while (end < nodes.length && nodes[end].depth > nodes[i].depth) end++
    return end
  }
  const next = after(index)
  const copy = nodes.slice()
  if (action === 'add') {
    const used = new Set(nodes.map((n) => n.id))
    let id = 1
    while (used.has(id)) id++
    copy.splice(mind ? next : nodes.length, 0, {
      id,
      text: '',
      depth: mind ? depth + 1 : 0,
      shape: 'step',
    })
    return { ...graph, nodes: copy }
  }
  if (action === 'remove') {
    if (nodes.length === 1) return
    // Promote children in place. Removing a topic never drops its subtree.
    for (let i = index + 1; i < next; i++)
      copy[i] = { ...nodes[i], depth: nodes[i].depth - 1 }
    copy.splice(index, 1)
    return {
      ...graph,
      nodes: copy,
      edges: edges.filter((e) => e.from !== node.id && e.to !== node.id),
    }
  }
  let target: number
  let delta = 0
  if (action === 'down') {
    if (nodes[next]?.depth !== depth) return
    target = after(next) - (next - index)
  } else if (action === 'outdent') {
    if (!mind || depth < 2) return
    let parent = index - 1
    while (nodes[parent].depth >= depth) parent--
    target = after(parent) - (next - index)
    delta = -1
  } else {
    let prev = index - 1
    while (prev >= 0 && nodes[prev].depth > depth) prev--
    if (nodes[prev]?.depth !== depth) return
    target = prev
    if (action === 'indent') {
      if (!mind) return
      target = index
      delta = 1
    }
  }
  const branch = copy.splice(index, next - index)
  copy.splice(
    target,
    0,
    ...branch.map((n) => ({ ...n, depth: n.depth + delta })),
  )
  return { ...graph, nodes: copy }
}
