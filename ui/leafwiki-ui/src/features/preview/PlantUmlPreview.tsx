import { Database, UserRound } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { parseSequence, type Sequence } from './PlantUmlSource'
import './PlantUmlPreview.css'

const spacing = 156
const lineHeight = 18
const box = 136

// Fixed-width lanes let the same diagram render offline, in print and before
// fonts finish loading. Reserve extra width for CJK and emoji.
function wrap(text: string, width: number) {
  const parts: string[] = []
  for (const line of text.split('\\n')) {
    let part = ''
    let w = 0
    for (const char of line) {
      const next = /[ -~]/.test(char) ? 8 : 15
      if (w + next > width) {
        parts.push(part)
        w = 0
        part = ''
      }
      part += char
      w += next
    }
    parts.push(part)
  }
  return parts
}

function label(lines: string[], x: number, top: number) {
  return (
    <text x={x} y={top + 13}>
      {lines.map((line, i) => (
        <tspan key={i} x={x} y={top + 13 + i * lineHeight}>
          {line}
        </tspan>
      ))}
    </text>
  )
}

function layout({ title, participants, rows }: Sequence) {
  const last = participants.length - 1
  const extraLeft = rows.some(
    (row) => row.kind === 'note' && !row.at && row.position === 'left',
  )
  const extraRight = rows.some(
    (row) => row.kind === 'note' && row.at === last && row.position === 'right',
  )
  const loopRight = rows.some(
    (row) => row.kind === 'message' && row.from === last && row.to === last,
  )
  const x = (i: number) => (i + 0.5) * spacing + (extraLeft ? spacing / 2 : 0)
  const width = x(last) + (extraRight || loopRight ? spacing : spacing / 2)
  const caption = title ? wrap(title, width - 36) : []
  const top = caption.length ? caption.length * lineHeight + 24 : 10
  const headers = participants.map(({ kind, name }, i) => {
    const Icon =
      kind === 'actor' ? UserRound : kind === 'database' ? Database : null
    return { Icon, x: x(i), lines: wrap(name, box - (Icon ? 40 : 20)) }
  })
  const headHeight =
    Math.max(...headers.map((h) => h.lines.length)) * lineHeight + 20
  let height = top + headHeight + 10
  const body = rows.map((row) => {
    const y = height
    if (row.kind === 'message') {
      const start = x(row.from)
      const end = x(row.to)
      const self = start === end
      const length = self ? box : Math.abs(end - start) - 20
      const lines = wrap(row.text, length - 14)
      const middle = self ? start + spacing / 2 : (start + end) / 2
      const base = y + lines.length * lineHeight + 11
      height = base + (self ? 34 : 16)
      const right = end > start
      const tip = self ? base + 20 : base
      const stem = right ? end - 8 : end + 8
      return (
        <g key={y}>
          {!self && Math.abs(end - start) > spacing && (
            <rect
              x={middle - length / 2}
              y={y}
              width={length}
              height={lines.length * lineHeight + 6}
              className="plant-paper"
            />
          )}
          {label(lines, middle, y + 4)}
          <path
            d={
              self
                ? 'M' + start + ' ' + base + 'h46v20h-46'
                : 'M' + start + ' ' + base + 'H' + end
            }
            stroke="currentColor"
            strokeDasharray={row.dashed ? '5 4' : undefined}
            strokeWidth={1.3}
            fill="none"
          />
          <path
            d={
              'M' +
              stem +
              ' ' +
              (tip - 4) +
              'L' +
              end +
              ' ' +
              tip +
              'L' +
              stem +
              ' ' +
              (tip + 4) +
              'Z'
            }
            fill="currentColor"
          />
        </g>
      )
    }
    if (row.kind === 'separator') {
      const lines = wrap(row.text, width - 44)
      const h = lines.length * lineHeight + 10
      height += h + 16
      return (
        <g key={y}>
          <rect
            x={6}
            y={y + 2}
            rx={4}
            width={width - 12}
            height={h}
            className="plant-panel"
          />
          {label(lines, width / 2, y + 7)}
        </g>
      )
    }
    const lines = wrap(row.text, box - 20)
    const h = lines.length * lineHeight + 16
    const center =
      x(row.at) +
      ((row.position === 'left' ? -1 : row.position === 'right' ? 1 : 0) *
        spacing) /
        2
    height += h + 16
    return (
      <g key={y}>
        <rect
          x={center - box / 2}
          y={y}
          width={box}
          height={h}
          rx={6}
          className="plant-panel"
        />
        {label(lines, center, y + 8)}
      </g>
    )
  })
  return { width, height, headers, headHeight, caption, top, body }
}

export function PlantUmlPreview({ code }: { code: string }) {
  const { t } = useTranslation('editor')
  const result = parseSequence(code)
  if ('error' in result) {
    return (
      <div className="not-prose min-w-0 space-y-2 py-2">
        <p role="alert" className="text-destructive text-sm">
          {result.error}
        </p>
        <pre
          aria-label={t('plant.source')}
          data-testid="plantuml-source"
          className="bg-muted-surface max-h-72 overflow-auto rounded-md p-3 text-sm wrap-anywhere whitespace-pre-wrap"
        >
          <code>{code}</code>
        </pre>
      </div>
    )
  }
  const { width, height, headers, headHeight, caption, top, body } = layout(
    result.diagram,
  )
  return (
    <div
      className="inkrill-plant not-prose"
      tabIndex={0}
      role="region"
      aria-label={t('plant.label')}
    >
      <svg
        data-testid="plantuml-sequence"
        width={width}
        height={height}
        viewBox={'0 0 ' + width + ' ' + height}
        role="img"
        aria-label={result.diagram.title || t('plant.label')}
        textAnchor="middle"
      >
        <desc>{code}</desc>
        {caption.length > 0 && (
          <g fontWeight={600}>{label(caption, width / 2, 10)}</g>
        )}
        {headers.map(({ x, lines, Icon }) => (
          <g key={x}>
            <line
              x1={x}
              x2={x}
              y1={top + headHeight}
              y2={height - 7}
              stroke="currentColor"
              strokeOpacity={0.4}
              strokeDasharray="4 4"
            />
            <circle
              cx={x}
              cy={height - 7}
              r={2}
              fill="currentColor"
              opacity={0.5}
            />
            <rect
              x={x - box / 2}
              y={top}
              rx={9}
              width={box}
              height={headHeight}
              className="plant-panel"
            />
            {Icon && (
              <Icon
                size={16}
                x={x - box / 2 + 11}
                y={top + headHeight / 2 - 8}
                aria-hidden
              />
            )}
            <g fontWeight={600}>
              {label(
                lines,
                x + (Icon ? 10 : 0),
                top + (headHeight - lines.length * lineHeight) / 2,
              )}
            </g>
          </g>
        ))}
        {body}
      </svg>
    </div>
  )
}
