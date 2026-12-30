import { Button } from '@/components/ui/button'
import i18next from '@/lib/i18n'
import { RefreshCw } from 'lucide-react'
import { memo, RefObject, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { readGraph } from '../collaboration/GraphSource'
import type { MermaidRenderError } from './useMermaidInjector'
import { useMermaidInjector } from './useMermaidInjector'

// Keep the information readable if the renderer is offline or its chunk
// is no longer cached. Render plain text, never HTML from a node name.
function DiagramFallback({ code }: { code: string }) {
  const graph = readGraph(code)
  if (!graph)
    return (
      <div className="bg-muted-surface mt-3 overflow-x-auto rounded-md p-3 text-sm whitespace-pre">
        <code>{code}</code>
      </div>
    )
  const nodes = new Map(graph.nodes.map((node) => [node.id, node.text]))
  return (
    <div className="my-3 text-sm" data-testid="diagram-outline">
      <ul className="list-inside list-disc">
        {graph.nodes.map((node) => (
          <li
            key={node.id}
            className="wrap-anywhere"
            style={{ paddingInlineStart: Math.min(node.depth, 10) + 'em' }}
          >
            {node.text}
          </li>
        ))}
      </ul>
      {graph.edges.map(({ from, to, text }, i) => (
        <p key={i} className="wrap-anywhere">
          {nodes.get(from)} {text ? '— ' + text + ' ' : ''}→ {nodes.get(to)}
        </p>
      ))}
    </div>
  )
}

export default memo(function MermaidBlock({
  code,
  dataLine,
  theme,
  sandboxRef,
}: {
  code: string
  dataLine?: string
  theme: 'default' | 'dark'
  sandboxRef: RefObject<HTMLDivElement | null>
}) {
  const { t } = useTranslation('viewer')
  const containerRef = useRef<HTMLDivElement | null>(null)
  const [error, setError] = useState<MermaidRenderError | null>(null)

  useMermaidInjector({
    containerRef,
    sandboxRef,
    code,
    dataLine,
    theme,
    onError: setError,
  })

  if (error?.isChunkLoadError) {
    return (
      <div
        ref={containerRef}
        className="border-destructive/40 bg-destructive/5 my-4 max-w-full rounded-md border p-4 whitespace-normal"
      >
        <p className="text-destructive text-sm font-medium">
          {t('mermaid.chunkLoadError')}
        </p>
        <DiagramFallback code={code} />
        <Button
          onClick={() => window.location.reload()}
          size="sm"
          className="mt-3 gap-2"
        >
          <RefreshCw className="h-4 w-4" />
          {i18next.t('errorBoundary.reloadButton', { ns: 'common' })}
        </Button>
      </div>
    )
  }

  if (error) {
    return (
      <div
        ref={containerRef}
        className="border-destructive/40 bg-destructive/5 my-4 max-w-full rounded-md border p-4 whitespace-normal"
      >
        <p className="text-destructive text-sm font-medium">
          {t('mermaid.renderError')}
        </p>
        <p className="text-muted-foreground mt-2 pr-12 text-sm break-words">
          {error.message}
        </p>
        <DiagramFallback code={code} />
      </div>
    )
  }

  return (
    <div
      ref={containerRef}
      className="custom-scrollbar my-4 min-w-0 overflow-auto"
    />
  )
})
