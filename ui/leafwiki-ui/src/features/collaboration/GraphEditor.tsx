import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  CornerDownRight,
  IndentDecrease,
  IndentIncrease,
  Plus,
  Trash2,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  changeNode,
  readGraph,
  writeGraph,
  type Direction,
  type Edge,
  type Graph,
  type GraphKind,
  type NodeAction,
  type Shape,
} from './GraphSource'
import './GraphEditor.css'

type Props = {
  kind: GraphKind
  initialCode: string
  onChange: (code: string | null) => void
}

const actions = {
  up: ArrowUp,
  down: ArrowDown,
  outdent: IndentDecrease,
  indent: IndentIncrease,
  remove: Trash2,
}
const directions = { LR: ArrowRight, TB: ArrowDown, RL: ArrowLeft, BT: ArrowUp }

export function GraphEditor({ kind, initialCode, onChange }: Props) {
  const { t } = useTranslation('editor')
  const [current, setCurrent] = useState(() => readGraph(initialCode))
  const [selected, setSelected] = useState(0)
  const [confirm, setConfirm] = useState(false)
  const panel = useRef<HTMLDivElement>(null)
  if (!current || current.kind !== kind)
    return <p role="alert">{t('graph.incompatible')}</p>
  const graph: Graph = current
  const { nodes, edges } = graph
  const mind = kind === 'mindmap'
  const active = nodes[selected]
  const hasChildren = mind && nodes[selected + 1]?.depth > active.depth
  const connected = edges.some(
    ({ from, to }) => from === active.id || to === active.id,
  )
  const invalid = writeGraph(graph) === null

  function choose(index: number) {
    setSelected(index)
    setConfirm(false)
  }
  function update(next: Graph) {
    setCurrent(next)
    setConfirm(false)
    onChange(writeGraph(next))
  }
  function edit(index: number, patch: { text?: string; shape?: Shape }) {
    update({
      ...graph,
      nodes: nodes.map((n, i) => (i === index ? { ...n, ...patch } : n)),
    })
  }
  function editEdge(index: number, patch: Partial<Edge>) {
    update({
      ...graph,
      edges: edges.map((e, i) => (i === index ? { ...e, ...patch } : e)),
    })
  }
  function addEdge() {
    // Prefer a connection that isn't already present; never create a
    // surprising self-loop when there are two or more nodes.
    const from = active.id
    const next = nodes.find(
      (n) =>
        n.id !== from && !edges.some((e) => e.from === from && e.to === n.id),
    )
    const to = next?.id ?? nodes[(selected + 1) % nodes.length].id
    update({ ...graph, edges: [...edges, { from, to, text: '' }] })
    requestAnimationFrame(() =>
      panel.current
        ?.querySelectorAll<HTMLSelectElement>('[data-testid="graph-to"]')
        .item(edges.length)
        ?.focus(),
    )
  }
  function apply(action: NodeAction) {
    const next = changeNode(graph, selected, action)
    if (!next) return
    if (action === 'remove' && (hasChildren || connected) && !confirm) {
      setConfirm(true)
      return
    }
    const index =
      action === 'remove'
        ? Math.min(selected, next.nodes.length - 1)
        : next.nodes.findIndex((n) =>
            action === 'add' ? !nodes.includes(n) : n.id === active.id,
          )
    choose(index)
    update(next)
    requestAnimationFrame(() =>
      panel.current
        ?.querySelectorAll<HTMLInputElement>('[data-testid="graph-node"]')
        .item(index)
        ?.focus(),
    )
  }
  const nodeName = (i: number) => t('graph.node', { index: i + 1 })
  const addTitle = t(mind ? 'graph.child' : 'graph.add')
  return (
    <div className="ink-graph" data-testid={'graph-' + kind} ref={panel}>
      {!mind && (
        <div
          role="group"
          aria-label={t('graph.direction')}
          className="ink-graph-bar"
        >
          <span className="text-muted-foreground me-auto text-xs">
            {t('graph.direction')}
          </span>
          {(Object.keys(directions) as Direction[]).map((dir) => {
            const Icon = directions[dir]
            const title = t('graph.' + dir)
            return (
              <Button
                key={dir}
                type="button"
                size="icon"
                variant="ghost"
                aria-label={title}
                title={title}
                aria-pressed={dir === graph.direction}
                className="aria-pressed:bg-selected size-8"
                data-testid={'graph-direction-' + dir}
                onClick={() => update({ ...graph, direction: dir })}
              >
                <Icon aria-hidden />
              </Button>
            )
          })}
        </div>
      )}
      <div
        role="group"
        aria-label={t('graph.nodes')}
        className="ink-graph-section"
      >
        <div
          className="ink-graph-bar"
          role="group"
          aria-label={nodeName(selected)}
          data-testid="graph-actions"
          aria-keyshortcuts="Alt+F10"
        >
          <span
            className="text-muted-foreground me-auto text-xs"
            aria-live="polite"
          >
            {nodeName(selected)}
            {mind && (
              <span className="block">
                {t('graph.level', { depth: active.depth + 1 })}
              </span>
            )}
          </span>
          {(Object.keys(actions) as (keyof typeof actions)[]).map((action) => {
            if (!mind && (action === 'indent' || action === 'outdent'))
              return null
            const Icon = actions[action]
            const title = t('graph.' + action)
            return (
              <Button
                key={action}
                type="button"
                size="icon"
                variant="ghost"
                className="size-8"
                data-testid={'graph-' + action}
                aria-label={title}
                title={title + ' · Alt+F10'}
                disabled={!changeNode(graph, selected, action)}
                onClick={() => apply(action)}
              >
                <Icon aria-hidden />
              </Button>
            )
          })}
        </div>
        {confirm && (
          <div
            className="flex flex-wrap items-center gap-2 text-xs"
            role="alert"
          >
            <span>{t(hasChildren ? 'graph.promote' : 'graph.related')}</span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setConfirm(false)}
            >
              {t('structured.cancel')}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="destructive"
              data-testid="graph-confirm"
              onClick={() => apply('remove')}
            >
              {t('structured.confirm')}
            </Button>
          </div>
        )}
        <div
          className="ink-graph-list"
          onKeyDown={(event) => {
            // Match the document shortcuts without tabbing through other nodes:
            // focusing a different node changes the subject of all actions.
            if (
              event.key !== 'F10' ||
              event.nativeEvent.isComposing ||
              !event.altKey ||
              event.ctrlKey ||
              event.metaKey ||
              event.shiftKey
            )
              return
            event.preventDefault()
            event.stopPropagation()
            const first = panel.current?.querySelector<HTMLButtonElement>(
              '[data-testid="graph-actions"] button:enabled',
            )
            const add = panel.current?.querySelector<HTMLButtonElement>(
              '[data-testid="graph-add"]',
            )
            ;(first ?? add)?.focus()
          }}
        >
          {nodes.map(({ id, text, depth, shape }, i) => (
            <div
              key={id}
              className="ink-graph-node"
              data-depth={depth}
              aria-current={i === selected || undefined}
              onFocus={() => {
                if (i !== selected) choose(i)
              }}
              style={{
                paddingInlineStart: Math.min(depth, 5) * 0.7 + 0.25 + 'rem',
              }}
            >
              <span
                className="text-muted-foreground inline-flex shrink-0 items-center gap-0.5 text-xs tabular-nums"
                aria-hidden
              >
                {depth > 0 && <CornerDownRight className="size-3" />}
                {i + 1}
              </span>
              <Input
                data-testid="graph-node"
                className="min-w-0 flex-1 px-2"
                value={text}
                aria-invalid={!text.trim() || undefined}
                aria-label={nodeName(i)}
                placeholder={t('graph.nodeText')}
                onChange={(event) =>
                  edit(i, { text: event.currentTarget.value })
                }
              />
              {!mind && (
                <select
                  className="ink-graph-shape"
                  data-testid="graph-shape"
                  value={shape}
                  aria-label={nodeName(i) + ' · ' + t('graph.shape')}
                  onChange={(event) =>
                    edit(i, { shape: event.currentTarget.value as Shape })
                  }
                >
                  {['step', 'decision', 'terminal'].map((value) => (
                    <option value={value} key={value}>
                      {t('graph.' + value)}
                    </option>
                  ))}
                </select>
              )}
            </div>
          ))}
        </div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          data-testid="graph-add"
          title={addTitle}
          className="justify-self-start"
          onClick={() => apply('add')}
        >
          <Plus aria-hidden />
          {addTitle}
        </Button>
      </div>
      {!mind && (
        <div
          className="ink-graph-section"
          role="group"
          aria-label={t('graph.edges')}
        >
          <div className="ink-graph-bar">
            <span className="text-muted-foreground me-auto text-xs">
              {t('graph.edges')}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              data-testid="graph-add-edge"
              onClick={addEdge}
            >
              <Plus aria-hidden />
              {t('graph.addEdge')}
            </Button>
          </div>
          {edges.map((edge, i) => (
            <div className="ink-graph-edge" key={i}>
              {(['from', 'to'] as const).map((key) => (
                <select
                  key={key}
                  data-testid={'graph-' + key}
                  value={edge[key]}
                  aria-label={t('graph.' + key) + ' ' + (i + 1)}
                  onChange={(event) =>
                    editEdge(i, { [key]: Number(event.currentTarget.value) })
                  }
                >
                  {nodes.map((n, index) => (
                    <option key={n.id} value={n.id}>
                      {index + 1} · {n.text}
                    </option>
                  ))}
                </select>
              ))}
              <ArrowRight
                className="text-muted-foreground size-3"
                aria-hidden
              />
              <Input
                data-testid="graph-label"
                className="min-w-0 px-2"
                value={edge.text}
                aria-label={t('graph.label') + ' ' + (i + 1)}
                placeholder={t('graph.label')}
                onChange={(event) =>
                  editEdge(i, { text: event.currentTarget.value })
                }
              />
              <Button
                size="icon"
                variant="ghost"
                type="button"
                className="size-8"
                data-testid="graph-remove-edge"
                aria-label={t('graph.removeEdge') + ' ' + (i + 1)}
                title={t('graph.removeEdge')}
                onClick={() =>
                  update({
                    ...graph,
                    edges: edges.filter((_, index) => index !== i),
                  })
                }
              >
                <Trash2 aria-hidden />
              </Button>
            </div>
          ))}
        </div>
      )}
      {invalid && (
        <p role="alert" className="text-destructive text-xs">
          {t(
            nodes.some((n) => !n.text.trim())
              ? 'graph.required'
              : 'graph.length',
          )}
        </p>
      )}
    </div>
  )
}
