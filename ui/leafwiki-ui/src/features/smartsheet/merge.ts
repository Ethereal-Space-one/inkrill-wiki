import { isValidSheet, writeSheet, type Row, type Sheet } from './model'

type PickSide = 'local' | 'remote'
export type SheetDifference = {
  original: string
  local: string
  remote: string
  cell?: { row: number; column: number }
}
export type SheetMergePlan = {
  sharedEdit: boolean
  differences: SheetDifference[]
  resolve: (choices: PickSide[]) => Sheet | null
}

type Entry = { id: string }
function byId<T extends Entry>(items: T[]) {
  return new Map(items.map((item) => [item.id, item]))
}

// Values come from the validated sheet schema: no circular, undefined or
// non-JSON values. If two metadata changes aren't identical, require review.
function same(a: unknown, b: unknown) {
  return (
    a === b ||
    (typeof a === 'object' &&
      typeof b === 'object' &&
      JSON.stringify(a) === JSON.stringify(b))
  )
}

function pick<T>(original: T, local: T, remote: T) {
  if (same(local, remote) || same(original, remote)) return local
  if (same(original, local)) return remote
}

// Match records by ID, never by displayed labels, order, or filtered indexes.
// One side can reorder while the other edits values. Concurrent insertions at
// a shared boundary keep each author's sequence in deterministic ID order.
function order(base: Entry[], local: Entry[], remote: Entry[]) {
  const original = new Set(base.map((v) => v.id))
  const mine = new Set(local.map((v) => v.id))
  const theirs = new Set(remote.map((v) => v.id))
  const retained = [...original].filter((id) => mine.has(id) && theirs.has(id))
  const left = [...mine].filter((id) => !original.has(id) || theirs.has(id))
  const right = [...theirs].filter((id) => !original.has(id) || mine.has(id))
  const simple = pick(retained, left, right)
  if (simple) return simple

  const anchors = left.filter((id) => theirs.has(id))
  if (
    !same(
      anchors,
      right.filter((id) => mine.has(id)),
    )
  )
    return
  const result: string[] = []
  let i = 0,
    j = 0
  for (const anchor of [...anchors, undefined]) {
    const x = i,
      y = j
    while (left[i] !== anchor) i++
    while (right[j] !== anchor) j++
    const l = left.slice(x, i),
      r = right.slice(y, j)
    if (l[0] < r[0]) result.push(...l, ...r)
    else result.push(...r, ...l)
    if (anchor !== undefined) result.push(anchor)
    i++
    j++
  }
  return result
}

function metadata<T extends Entry>(base: T[], local: T[], remote: T[]) {
  const ids = order(base, local, remote)
  if (!ids) return
  const a = byId(base),
    l = byId(local),
    r = byId(remote)
  for (const item of base) {
    if (!l.has(item.id) && r.has(item.id) && !same(r.get(item.id), item)) return
    if (!r.has(item.id) && l.has(item.id) && !same(l.get(item.id), item)) return
  }
  const merged: T[] = []
  for (const id of ids) {
    const entry = pick(a.get(id), l.get(id), r.get(id))
    if (!entry) return
    merged.push(entry)
  }
  return merged
}

function data(sheet: Sheet) {
  return { fields: byId(sheet.fields), rows: byId(sheet.rows) }
}
type Data = ReturnType<typeof data>

// A row/column intersection can disappear entirely from the merged grid.
// Detect edits there *before* walking the survivors, including values entered
// on newly inserted rows. Don't transfer an edit to a different field type.
function lostEdit(base: Data, edited: Data, other: Data) {
  for (const row of edited.rows.values()) {
    const before = base.rows.get(row.id)
    const deleted = before && !other.rows.has(row.id)
    for (const [id, field] of edited.fields) {
      const oldField = base.fields.get(id)
      if (row.cells[id] === (before && oldField ? before.cells[id] : ''))
        continue
      const theirs = other.fields.get(id)
      if (
        deleted ||
        (oldField && !theirs) ||
        (theirs && field.type !== theirs.type && oldField?.type === field.type)
      )
        return true
    }
  }
  return false
}

function combine(
  base: Sheet,
  local: Sheet,
  remote: Sheet,
): SheetMergePlan | null {
  const title = pick(base.title, local.title, remote.title)
  const defaultView = pick(
    base.defaultView,
    local.defaultView,
    remote.defaultView,
  )
  const fields = metadata(base.fields, local.fields, remote.fields)
  const views = metadata(base.views, local.views, remote.views)
  const rows = order(base.rows, local.rows, remote.rows)
  if (!title || !defaultView || !fields || !views || !rows) return null
  const a = data(base),
    l = data(local),
    r = data(remote)
  if (lostEdit(a, l, r) || lostEdit(a, r, l)) return null

  const differences: SheetDifference[] = []
  const output: Row[] = []
  for (const [i, id] of rows.entries()) {
    const before = a.rows.get(id),
      mine = l.rows.get(id),
      theirs = r.rows.get(id)
    // If both inserted the same ID independently it is unsafe to assume
    // they meant the same record, even when only different cells are filled.
    if (!before && mine && theirs && !same(mine, theirs)) return null
    const cells: Record<string, string> = {}
    for (const [j, field] of fields.entries()) {
      const key = field.id
      const original = before && a.fields.has(key) ? before.cells[key] : ''
      const left = mine && l.fields.has(key) ? mine.cells[key] : ''
      const right = theirs && r.fields.has(key) ? theirs.cells[key] : ''
      const merged = pick(original, left, right)
      if (merged === undefined) {
        if (!before || !a.fields.has(key)) return null
        differences.push({
          cell: { row: i + 2, column: j + 1 },
          original,
          local: left,
          remote: right,
        })
      }
      cells[key] = merged ?? left
    }
    output.push({ id, cells })
  }
  const sheet: Sheet = {
    ...base,
    title,
    defaultView,
    fields,
    rows: output,
    views,
  }
  function resolve(choices: PickSide[]) {
    const result = { ...sheet, rows: output.slice() }
    const copied = new Set<number>()
    for (const [i, diff] of differences.entries()) {
      const side = choices[i]
      if (!diff.cell || (side !== 'local' && side !== 'remote')) return null
      const n = diff.cell.row - 2
      if (!copied.has(n)) {
        result.rows[n] = { ...output[n], cells: { ...output[n].cells } }
        copied.add(n)
      }
      result.rows[n].cells[sheet.fields[diff.cell.column - 1].id] = diff[side]
    }
    return isValidSheet(result) ? result : null
  }
  // References to a deleted column, duplicate names, type errors and size
  // limits must go through review instead of silently dropping changes.
  if (
    !resolve(differences.map(() => 'local')) ||
    (differences.length && !resolve(differences.map(() => 'remote')))
  )
    return null
  // As both writers changed this sheet, a later buffered update must also
  // agree with the direct merge from the initial base (see session.rebase).
  return { differences, resolve, sharedEdit: true }
}

export function planSheetMerge(
  base: Sheet,
  local: Sheet,
  remote: Sheet,
): SheetMergePlan | null {
  const original = writeSheet(base),
    mine = writeSheet(local),
    theirs = writeSheet(remote)
  if (
    !original ||
    !mine ||
    !theirs ||
    base.id !== local.id ||
    base.id !== remote.id
  )
    return null
  if (original === mine || original === theirs || mine === theirs)
    return {
      differences: [],
      resolve: () => (original === mine ? remote : local),
      sharedEdit: mine === theirs && original !== mine,
    }
  const plan = combine(base, local, remote)
  if (plan) return plan
  return {
    sharedEdit: false,
    differences: [{ original, local: mine, remote: theirs }],
    resolve: ([choice]) =>
      choice === 'local' ? local : choice === 'remote' ? remote : null,
  }
}

export function mergeSheets(base: Sheet, local: Sheet, remote: Sheet) {
  return planSheetMerge(base, local, remote)?.resolve([]) ?? null
}
