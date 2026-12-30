import { planSheetMerge } from '../smartsheet/merge'
import { readSheet, writeSheet } from '../smartsheet/model'
import { tableGrid as grid } from './liveTable'
import { readVisualDraft } from '../editor/visual/model'
import {
  compatibleSources,
  isProtected,
  sameProtectedSources,
} from './protectedMarkdown'

export type Choice = 'local' | 'remote'
export type Difference = {
  block: number
  cell?: { row: number; column: number }
  original: string
  local: string
  remote: string
}
export type MergePlan = {
  sharedEdit: boolean
  sharedSheet: boolean
  differences: Difference[]
  resolve: (choices: Choice[]) => string | null
  preview: (
    choices: Choice[],
    selected: number,
  ) => {
    text: string
    from: number
    to: number
  } | null
}

type Block = { kind: string; gap: string; text: string; plain?: boolean }
type Edit = { from: number; to: number; value: Block[] }
type Segment = Block | ((choices: Choice[]) => Block[])

function blocks(source: string) {
  const draft = readVisualDraft(source)
  const result: Block[] = []
  let end = 0
  for (const { node, from, to } of draft.blocks) {
    const text = source.slice(from, to)
    result.push({
      kind: node.type.name,
      gap: source.slice(end, from),
      text,
      plain:
        node.type.name === 'paragraph' &&
        node.childCount === 1 &&
        node.firstChild?.text === text &&
        !node.firstChild.marks.length,
    })
    end = to
  }
  // Trailing line breaks and the empty document also have an exact source.
  result.push({ kind: 'end', gap: source.slice(end), text: '' })
  return {
    items: result,
    protectedNodes: draft.doc.children.filter(isProtected),
  }
}

export function sameMergeProtectedBlocks(before: string, after: string) {
  try {
    return compatibleSources(
      blocks(before).protectedNodes,
      blocks(after).protectedNodes,
    )
  } catch {
    return false
  }
}

// An exact match with the incoming page bypasses the merge planner. Only
// compare sheets here, leaving ordinary paragraph/other block undo intact.
export function changedSheets(before: string, after: string) {
  if (
    !before.includes('inkrill-smartsheet') &&
    !after.includes('inkrill-smartsheet')
  )
    return false
  const sheets = (source: string) =>
    readVisualDraft(source).doc.children.filter(
      (n) => n.attrs.kind === 'smartsheet',
    )
  try {
    return !sameProtectedSources(sheets(before), sheets(after))
  } catch {
    return true
  }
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

// Only take a single, unambiguous replacement from each side. If the
// common ends overlap, a repeated substring could place the edit elsewhere.
function textEdit(before: string, after: string) {
  let from = 0
  const limit = Math.min(before.length, after.length)
  while (from < limit && before[from] === after[from]) from++
  let suffix = 0
  while (suffix < limit && before.at(-suffix - 1) === after.at(-suffix - 1))
    suffix++
  if (from + suffix > limit) {
    // Inserting a word between spaces can match the same separator on
    // either end. Include it in the replacement so neither side can reuse it.
    if (from + suffix !== limit + 1 || before[from - 1] !== ' ') return null
    from--
    suffix--
  }
  return {
    from,
    to: before.length - suffix,
    value: after.slice(from, after.length - suffix),
  }
}

function mergeParagraph(a: Block, l: Block, r: Block): Block | null {
  // Stay within single-line unformatted prose. Exclude markup delimiters,
  // combining characters and surrogate pairs from code-unit comparisons.
  if (
    ![a, l, r].every(
      (b) =>
        b.plain &&
        b.gap === a.gap &&
        /^[\p{L}\p{N} ,，.。!?！？:：;；、()（）“”‘’'"％%+-]+$/u.test(b.text) &&
        !/[\uD800-\uDFFF]/.test(b.text),
    )
  )
    return null
  const mine = textEdit(a.text, l.text)
  const theirs = textEdit(a.text, r.text)
  if (!mine || !theirs) return null
  const [left, right] =
    mine.from < theirs.from ? [mine, theirs] : [theirs, mine]
  if (left.to >= right.from) return null
  const kept = a.text.slice(left.to, right.from)
  // Two edits to different digits of one amount must never invent a third.
  if (
    /^[\p{N}.,，:：+ eE零〇一二三四五六七八九十百千万亿两点元角分年月日时秒-]+$/u.test(
      kept,
    ) &&
    /[\p{N}零〇一二三四五六七八九十百千万亿两]/u.test(
      a.text.slice(left.from, right.to) + left.value + right.value,
    )
  )
    return null
  // Units like 块 and 毛 also occur together in ordinary prose (1块毛巾).
  // Extend the numeric guard only when both edits touch numeric notation.
  const numeric =
    /[\p{N}零〇一二三四五六七八九十百千万亿两壹贰叁肆伍陆柒捌玖拾佰仟萬億貳參陸兩]/u
  if (
    /^[\p{N}.,，:：+ '’eE零〇一二三四五六七八九十百千万亿两壹贰叁肆伍陆柒捌玖拾佰仟萬億貳參陸兩点點元圆圓块塊毛角分年月日时秒-]+$/u.test(
      kept,
    ) &&
    [left, right].every((e) =>
      numeric.test(a.text.slice(e.from, e.to) + e.value),
    )
  )
    return null
  return {
    ...a,
    text:
      a.text.slice(0, left.from) +
      left.value +
      kept +
      right.value +
      a.text.slice(right.to),
  }
}

function mergeTable(
  index: number,
  a: Block,
  l: Block,
  r: Block,
  differences: Difference[],
): { segment: Segment; sharedEdit: boolean } | null {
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
  let sharedEdit =
    local.widths === remote.widths && local.widths !== base.widths
  const values = base.cells.map(({ value: original, row, column }, i) => {
    const mine = local.cells[i].value,
      theirs = remote.cells[i].value
    if (mine === theirs && mine !== original) sharedEdit = true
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
  const segment: Segment = (picks) => [
    {
      ...a,
      text: layout.fill(
        values.map((val) =>
          typeof val === 'string' ? val : differences[val][picks[val]],
        ),
      ),
    },
  ]
  return { segment, sharedEdit }
}

function mergeSheet(
  index: number,
  a: Block,
  l: Block,
  r: Block,
  differences: Difference[],
): { segment: Segment; sharedEdit: boolean } | null {
  if (
    a.kind !== 'protected_block' ||
    l.kind !== a.kind ||
    r.kind !== a.kind ||
    l.gap !== a.gap ||
    r.gap !== a.gap
  )
    return null
  const base = readSheet(a.text),
    mine = readSheet(l.text),
    theirs = readSheet(r.text)
  if (!base || !mine || !theirs) return null
  const newline = a.text.includes('\r\n') ? '\r\n' : '\n'
  if (
    [a, l, r].some(
      (b) =>
        b.text.replaceAll('\r\n', '\n').replaceAll('\n', newline) !== b.text,
    )
  )
    return null
  const plan = planSheetMerge(base, mine, theirs)
  if (!plan) return null
  const offset = differences.length
  for (const diff of plan.differences)
    differences.push({ ...diff, block: index + 1 })
  const segment: Segment = (choices) => {
    const resolved = plan.resolve(
      choices.slice(offset, offset + plan.differences.length),
    )
    const source = resolved && writeSheet(resolved)
    if (!source) throw new Error('Invalid sheet merge')
    return [{ ...a, text: source.replaceAll('\n', newline) }]
  }
  return { segment, sharedEdit: plan.sharedEdit }
}

// The canonical sheet encoding is compact JSON. Locate a repeated value by
// its stable row and field keys, and include JSON escapes in the source span.
function sheetCell(source: string, cell: { row: number; column: number }) {
  const sheet = readSheet(source)
  const row = sheet?.rows[cell.row - 2]
  const field = sheet?.fields[cell.column - 1]
  if (!field || !row) return
  const marker = '"id":"' + row.id + '","cells":{'
  const start = source.indexOf(marker)
  const key = '"' + field.id + '":"'
  const at = source.indexOf(key, start + marker.length)
  if (start < 0 || at < 0) return
  const from = at + key.length
  return { from, to: from + JSON.stringify(row.cells[field.id]).length - 2 }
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
  try {
    // Reuse each parse for both protection and block alignment, especially
    // when several versions of a long document have arrived together.
    const { items: base, protectedNodes } = blocks(original)
    const left = blocks(local)
    const right = blocks(remote)
    if (
      !compatibleSources(protectedNodes, left.protectedNodes) ||
      !compatibleSources(protectedNodes, right.protectedNodes)
    )
      return null
    const mine = edits(base, left.items),
      theirs = edits(base, right.items)
    if (!mine || !theirs) return null
    const all = [
      ...mine.map((change) => ({ ...change, side: 'local' })),
      ...theirs.map((change) => ({ ...change, side: 'remote' })),
    ].sort((a, b) => a.from - b.from || a.to - b.to)
    let cursor = 0
    let sharedEdit = false
    const differences: Difference[] = []
    const parts: Segment[] = []
    // Block numbers refer to the original document, not the result. Track the
    // actual segment so insertions and repeated text cannot shift the preview.
    const decisionParts: number[] = []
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
        sharedEdit = true
        parts.push(...l)
        continue
      }
      if (a.length === 1 && l.length === 1 && r.length === 1) {
        const paragraph = mergeParagraph(a[0], l[0], r[0])
        if (paragraph) {
          parts.push(paragraph)
          continue
        }
        const table =
          mergeTable(start, a[0], l[0], r[0], differences) ??
          mergeSheet(start, a[0], l[0], r[0], differences)
        if (table) {
          sharedEdit ||= table.sharedEdit
          while (decisionParts.length < differences.length)
            decisionParts.push(parts.length)
          parts.push(table.segment)
          continue
        }
      }
      const pos =
        differences.push({
          block: start + 1,
          original: source(a),
          local: source(l),
          remote: source(r),
        }) - 1
      decisionParts.push(parts.length)
      parts.push((picks) => (picks[pos] === 'local' ? l : r))
    }
    parts.push(...base.slice(cursor))
    function assemble(choices: Choice[], selected = -1) {
      if (
        differences.some(
          (_, i) => choices[i] !== 'local' && choices[i] !== 'remote',
        )
      )
        return null
      try {
        const target = decisionParts[selected] ?? -1
        let from = 0,
          to = 0
        const assembled = parts.flatMap((part, index) => {
          const chunk = typeof part === 'function' ? part(choices) : [part]
          if (index < target) {
            for (const b of chunk) from += b.gap.length + b.text.length
          } else if (index === target) {
            to = from + source(chunk).length
            from += chunk[0]?.gap.length ?? 0
            const cell = differences[selected].cell
            if (cell) {
              const range =
                chunk[0].kind === 'protected_block'
                  ? sheetCell(chunk[0].text, cell)
                  : grid(chunk[0].text)?.cells.find(
                      (c) => c.row === cell.row && c.column === cell.column,
                    )
              if (range) {
                to = from + range.to
                from += range.from
              }
            }
          }
          return chunk
        })
        const text = source(assembled)
        const { items: verified, protectedNodes: retained } = blocks(text)
        if (
          verified.length !== assembled.length ||
          verified.some(
            (b, i) =>
              !equal(b, assembled[i]) || (assembled[i].plain && !b.plain),
          ) ||
          !compatibleSources(protectedNodes, retained)
        )
          return null
        return { text, from, to }
      } catch {
        return null
      }
    }
    return {
      sharedEdit,
      sharedSheet: protectedNodes.some(
        (node, i) =>
          node.attrs.kind === 'smartsheet' &&
          node.attrs.source !== left.protectedNodes[i].attrs.source &&
          node.attrs.source !== right.protectedNodes[i].attrs.source,
      ),
      differences,
      resolve: (choices) => assemble(choices)?.text ?? null,
      preview: assemble,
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
