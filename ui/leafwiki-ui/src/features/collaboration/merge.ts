import { tableGrid as grid } from './liveTable'
import { readVisualDraft } from '../editor/visual/model'
import { sameProtectedBlocks } from './protectedMarkdown'

export type Choice = 'local' | 'remote'
export type Difference = {
  block: number
  cell?: { row: number; column: number }
  original: string
  local: string
  remote: string
}
export type MergePlan = {
  differences: Difference[]
  resolve: (choices: Choice[]) => string | null
}

type Block = { kind: string; gap: string; text: string }
type Edit = { from: number; to: number; value: Block[] }
type Segment = Block | ((choices: Choice[]) => Block[])

function blocks(source: string): Block[] {
  const result: Block[] = []
  let end = 0
  for (const { node, from, to } of readVisualDraft(source).blocks) {
    result.push({
      kind: node.type.name,
      gap: source.slice(end, from),
      text: source.slice(from, to),
    })
    end = to
  }
  // Trailing line breaks and the empty document also have an exact source.
  result.push({ kind: 'end', gap: source.slice(end), text: '' })
  return result
}

function source(units: Block[]) {
  return units.map((b) => b.gap + b.text).join('')
}
function equal(a: Block, b: Block) {
  return a.kind === b.kind && a.text === b.text && a.gap === b.gap
}

// Anchor on unchanged Markdown blocks. Ambiguous moves, repeated anchors and
// large unmatched regions must be reviewed, never paired by a guessed offset.
function edits(a: Block[], b: Block[]): Edit[] | null {
  let left = 0,
    right = a.length,
    stop = b.length
  while (left < right && left < stop && equal(a[left], b[left])) left++
  while (right > left && stop > left && equal(a[right - 1], b[stop - 1])) {
    right--
    stop--
  }
  if (left === right && left === stop) return []
  const n = right - left,
    m = stop - left
  if (n * m > 250000) return null
  const deleted = new Set<string>()
  const inserted = new Set<string>()
  const result: Edit[] = []
  function emit(i: number, j: number, x: number, y: number) {
    if (i === x && j === y) return
    for (let p = i; p < x; p++) if (a[p].text) deleted.add(a[p].text)
    for (let p = j; p < y; p++) if (b[p].text) inserted.add(b[p].text)
    if (x - i === y - j) {
      for (let p = i; p < x; p++)
        result.push({ from: p, to: p + 1, value: [b[j + p - i]] })
    } else result.push({ from: i, to: x, value: b.slice(j, y) })
  }
  if (n === 0 || m === 0) emit(left, left, right, stop)
  else {
    const dp = new Uint32Array((n + 1) * (m + 1))
    const at = (i: number, j: number) => (i - left) * (m + 1) + j - left
    for (let i = right - 1; i >= left; i--)
      for (let j = stop - 1; j >= left; j--)
        dp[at(i, j)] = equal(a[i], b[j])
          ? 1 + dp[at(i + 1, j + 1)]
          : Math.max(dp[at(i + 1, j)], dp[at(i, j + 1)])
    let i = left,
      j = left,
      start = i,
      other = j
    while (i < right && j < stop) {
      if (equal(a[i], b[j])) {
        emit(start, other, i, j)
        start = ++i
        other = ++j
      } else if (dp[at(i + 1, j)] > dp[at(i, j + 1)]) i++
      else j++
    }
    emit(start, other, right, stop)
  }
  // A deletion may otherwise be assigned to the wrong copy of a repeated
  // paragraph. A move may look like a delete followed by an unrelated insert.
  for (const text of deleted) if (inserted.has(text)) return null
  const seen = new Set<string>()
  for (const block of a) {
    if (seen.has(block.text) && deleted.has(block.text)) return null
    seen.add(block.text)
  }
  for (const text of inserted) if (seen.has(text)) return null
  return result
}

function mergeTable(
  index: number,
  a: Block,
  l: Block,
  r: Block,
  differences: Difference[],
): Segment | null {
  if (
    a.kind !== 'table' ||
    l.kind !== a.kind ||
    r.kind !== a.kind ||
    l.gap !== a.gap ||
    r.gap !== a.gap
  )
    return null
  const base = grid(a.text),
    local = grid(l.text),
    remote = grid(r.text)
  if (
    !base ||
    !local ||
    !remote ||
    base.structure !== local.structure ||
    base.structure !== remote.structure ||
    local.cells.length !== base.cells.length ||
    remote.cells.length !== base.cells.length
  )
    return null
  // A width-only drag does not compete with text edits, but never guess
  // which layout to keep if both users changed the widths independently.
  if (
    local.widths !== remote.widths &&
    local.widths !== base.widths &&
    remote.widths !== base.widths
  )
    return null
  const layout = local.widths === base.widths ? remote : local
  // A changed row label can mean a sort or a reassignment. Don't transfer
  // another user's value to a different record.
  if (base.columns < 2) return null
  const labels = new Set<string>()
  for (let i = 0; i < base.cells.length; i += base.columns) {
    const label = base.cells[i].value
    if (
      !label.trim() ||
      labels.has(label) ||
      label !== local.cells[i].value ||
      label !== remote.cells[i].value
    )
      return null
    labels.add(label)
  }
  const values = base.cells.map(({ value: original, row, column }, i) => {
    const mine = local.cells[i].value,
      theirs = remote.cells[i].value
    if (mine === theirs || theirs === original) return mine
    if (mine === original) return theirs
    return (
      differences.push({
        block: index + 1,
        cell: { row, column },
        original,
        local: mine,
        remote: theirs,
      }) - 1
    )
  })
  return (picks) => [
    {
      ...a,
      text: layout.fill(
        values.map((val) =>
          typeof val === 'string' ? val : differences[val][picks[val]],
        ),
      ),
    },
  ]
}

function overlaps(a: Edit, b: Edit) {
  // Insertions at the same boundary compete. Insertions immediately before
  // or after an independently changed block retain their exact position.
  if (a.from === a.to && b.from === b.to) return a.from === b.from
  return a.from < b.to && b.from < a.to
}
function applyRange(
  base: Block[],
  start: number,
  end: number,
  changes: Edit[],
) {
  let cursor = start
  const result: Block[] = []
  for (const change of changes) {
    result.push(...base.slice(cursor, change.from), ...change.value)
    cursor = change.to
  }
  return result.concat(base.slice(cursor, end))
}

export function planMerge(
  original: string,
  local: string,
  remote: string,
): MergePlan | null {
  if (!sameProtectedBlocks(original, local, remote)) return null
  try {
    const base = blocks(original)
    const mine = edits(base, blocks(local)),
      theirs = edits(base, blocks(remote))
    if (!mine || !theirs) return null
    const all = [
      ...mine.map((change) => ({ ...change, side: 'local' })),
      ...theirs.map((change) => ({ ...change, side: 'remote' })),
    ].sort((a, b) => a.from - b.from || a.to - b.to)
    let cursor = 0
    const differences: Difference[] = []
    const parts: Segment[] = []
    for (let i = 0; i < all.length;) {
      const first = all[i++]
      const group = [first]
      const start = first.from
      let end = first.to
      while (i < all.length && overlaps({ ...first, to: end }, all[i])) {
        end = Math.max(end, all[i].to)
        group.push(all[i++])
      }
      parts.push(...base.slice(cursor, start))
      cursor = end
      if (group.length === 1) {
        parts.push(...first.value)
        continue
      }
      const a = base.slice(start, end)
      const l = applyRange(
        base,
        start,
        end,
        group.filter((c) => c.side === 'local'),
      )
      const r = applyRange(
        base,
        start,
        end,
        group.filter((c) => c.side === 'remote'),
      )
      if (source(l) === source(r)) {
        parts.push(...l)
        continue
      }
      const table =
        a.length === 1 && l.length === 1 && r.length === 1
          ? mergeTable(start, a[0], l[0], r[0], differences)
          : null
      if (table) {
        parts.push(table)
        continue
      }
      const pos =
        differences.push({
          block: start + 1,
          original: source(a),
          local: source(l),
          remote: source(r),
        }) - 1
      parts.push((picks) => (picks[pos] === 'local' ? l : r))
    }
    parts.push(...base.slice(cursor))
    return {
      differences,
      resolve(choices) {
        if (
          differences.some(
            (_, i) => choices[i] !== 'local' && choices[i] !== 'remote',
          )
        )
          return null
        try {
          const assembled = parts.flatMap((part) =>
            typeof part === 'function' ? part(choices) : [part],
          )
          const result = source(assembled)
          const verified = blocks(result)
          if (
            verified.length !== assembled.length ||
            verified.some((b, i) => !equal(b, assembled[i]))
          )
            return null
          return sameProtectedBlocks(remote, result) ? result : null
        } catch {
          return null
        }
      },
    }
  } catch {
    return null
  }
}

export function mergeParagraphs(
  base: string,
  local: string,
  remote: string,
): string | null {
  return planMerge(base, local, remote)?.resolve([]) ?? null
}
