import i18next from '@/lib/i18n'

// Read data only. Do not interpret PlantUML macros, markup or file names.
export const plantExample = `@startuml
actor Reader
participant InkRill
database Storage
Reader -> InkRill : Open page
InkRill -> Storage : Read
Storage --> InkRill : Markdown
InkRill --> Reader : Preview
@enduml`

export type SequenceRow =
  | { kind: 'message'; from: number; to: number; dashed: boolean; text: string }
  | {
      kind: 'note'
      at: number
      position: 'left' | 'right' | 'over'
      text: string
    }
  | { kind: 'separator'; text: string }

export type Sequence = {
  title?: string
  participants: { name: string; kind: string }[]
  rows: SequenceRow[]
}

type Result = { diagram: Sequence } | { error: string }
type Reason =
  | 'unsafe'
  | 'unsupported'
  | 'duplicate'
  | 'message'
  | 'limit'
  | 'empty'
  | 'frame'

function failure(reason: Reason, line?: number): Result {
  const text = i18next.t('editor:plant.' + reason)
  return {
    error: line ? i18next.t('editor:plant.row', { line, reason: text }) : text,
  }
}

const id = String.raw`(?:"[^"]+"|[\p{L}\p{N}_.]+)`
const declaration = new RegExp(
  '^(participant|actor|database|boundary|control|entity|collections|queue)\\s+(' +
    id +
    ')(?:\\s+as\\s+(' +
    id +
    '))?$',
  'iu',
)
const message = new RegExp(
  '^(' +
    id +
    ')\\s*(-{1,2}>{1,2}|<{1,2}-{1,2})\\s*(' +
    id +
    ')(?:\\s*:\\s*(.*))?$',
  'u',
)
const note = new RegExp(
  '^note\\s+(left of|right of|over)\\s+(' + id + ')\\s*:\\s*(.+)$',
  'iu',
)
const unquote = (s: string) => (s.startsWith('"') ? s.slice(1, -1) : s)

export function parseSequence(code: string): Result {
  if (code.length > 16_000) return failure('limit')
  const lines = code.split(/\r\n?|\n/)
  if (lines.length > 240) return failure('limit')
  const diagram: Sequence = { participants: [], rows: [] }
  const positions = new Map<string, number>()
  const participant = (value: string, kind = 'participant', label = value) => {
    const key = unquote(value)
    const pos = positions.get(key)
    if (pos !== undefined) return pos
    const index = diagram.participants.length
    diagram.participants.push({ kind, name: unquote(label) })
    positions.set(key, index)
    return index
  }
  let started = false
  let finished = false
  let counter = 0
  let messages = 0
  for (const [index, raw] of lines.entries()) {
    const line = raw.trim()
    const fail = (reason: Reason) => failure(reason, index + 1)
    if (!line || line.startsWith("'")) continue
    if (line.length > 480) return fail('limit')
    if (line.startsWith('!')) return fail('unsafe')
    if (finished) return fail('frame')
    if (!started) {
      if (!/^@startuml$/i.test(line)) return fail('frame')
      started = true
      continue
    }
    if (/^@enduml$/i.test(line)) {
      finished = true
      continue
    }
    if (/^title\s+./i.test(line) && diagram.title === undefined) {
      diagram.title = line.slice(6).trim()
      continue
    }
    if (/^autonumber$/i.test(line) && counter === 0) {
      counter = 1
      continue
    }
    if (/^==.+==$/.test(line)) {
      diagram.rows.push({ kind: 'separator', text: line.slice(2, -2).trim() })
      continue
    }

    const person = declaration.exec(line)
    const arrow = message.exec(line)
    const annotation = note.exec(line)
    if (person) {
      // PlantUML accepts both "Full name" as A and A as "Full name".
      const reversed = person[3]?.startsWith('"')
      const alias = reversed ? person[2] : (person[3] ?? person[2])
      const label = reversed ? person[3] : person[2]
      if (positions.has(unquote(alias))) return fail('duplicate')
      participant(alias, person[1].toLowerCase(), label)
    } else if (arrow) {
      const a = participant(arrow[1])
      const b = participant(arrow[3])
      const reverse = arrow[2].startsWith('<')
      diagram.rows.push({
        kind: 'message',
        from: reverse ? b : a,
        to: reverse ? a : b,
        dashed: arrow[2].includes('--'),
        text: (counter ? String(counter++) + '. ' : '') + (arrow[4] ?? ''),
      })
      messages++
    } else if (annotation) {
      const at = positions.get(unquote(annotation[2]))
      if (at === undefined) return fail('unsupported')
      const side = annotation[1].toLowerCase()
      diagram.rows.push({
        kind: 'note',
        at,
        position:
          side === 'left of' ? 'left' : side === 'right of' ? 'right' : 'over',
        text: annotation[3],
      })
    } else {
      return fail(/(?:->|<-)/.test(line) ? 'message' : 'unsupported')
    }
    if (diagram.participants.length > 16) return fail('limit')
  }
  if (!finished) return failure('frame')
  if (!messages) return failure('empty')
  return { diagram }
}

export function plantError(code: string): string | undefined {
  const result = parseSequence(code)
  return 'error' in result ? result.error : undefined
}
