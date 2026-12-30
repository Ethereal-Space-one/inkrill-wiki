export type FieldType = 'text' | 'number' | 'date' | 'select' | 'checkbox'
export type Field = {
  id: string
  name: string
  type: FieldType
  options: string[]
}
export type Row = { id: string; cells: Record<string, string> }
export type Filter = {
  field: string
  op: 'contains' | 'eq' | 'neq' | 'gt' | 'lt' | 'empty' | 'notEmpty'
  value: string
}
export type Sort = { field: string; direction: 'asc' | 'desc' }
export type SheetView = {
  id: string
  name: string
  kind: 'grid' | 'board' | 'cards'
  groupBy: string
  filters: Filter[]
  sorts: Sort[]
}
export type Sheet = {
  kind: 'smartsheet'
  version: 1
  id: string
  title: string
  fields: Field[]
  rows: Row[]
  views: SheetView[]
  defaultView: string
}

export function newId(): string {
  // randomUUID is not available on non-HTTPS LAN origins.
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return (
    's' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  )
}

export function filterOps(type: FieldType): Filter['op'][] {
  const ops: Filter['op'][] = ['eq', 'neq']
  if (type === 'text') ops.unshift('contains')
  if (type === 'number' || type === 'date') ops.push('gt', 'lt')
  return [...ops, 'empty', 'notEmpty']
}

const decimal = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/

function validDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000'))
    return false
  const date = new Date(value + 'T00:00:00Z')
  return (
    Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
  )
}

export function validCell(field: Field, value: string): boolean {
  if (value === '') return true
  if (typeof value !== 'string' || value.length > 2000) return false
  switch (field.type) {
    case 'text':
      return !/\p{Cs}/u.test(value) && !value.includes('\0')
    case 'number':
      return decimal.test(value) && Number.isFinite(Number(value))
    case 'date':
      return validDate(value)
    case 'select':
      return field.options.includes(value)
    case 'checkbox':
      return value === 'true' || value === 'false'
    default:
      return false
  }
}

const limit = 1024 * 1024
const open = '```inkrill-smartsheet\n'
const close = '\n```'
const encoder = new TextEncoder()

// Persist only complete v1 data. Unknown keys, orphaned cells, and unknown
// operators must leave a block available as source, not in a lossy editor.
function record(
  value: unknown,
  keys: string[],
): value is Record<string, unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  )
}
function list(value: unknown, max: number, min = 0): value is unknown[] {
  return (
    Array.isArray(value) &&
    value.length >= min &&
    value.length <= max &&
    Object.keys(value).length === value.length
  )
}
function identifier(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(value) &&
    !Object.hasOwn(Object.prototype, value) &&
    value !== 'prototype' &&
    value !== 'toJSON'
  )
}
function label(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 80 &&
    value.trim() === value &&
    !/[\p{Cc}\p{Zl}\p{Zp}\p{Cs}]/u.test(value)
  )
}
function unique(values: string[]) {
  return new Set(values).size === values.length
}
function fieldOk(value: unknown): value is Field {
  if (
    !record(value, ['id', 'name', 'type', 'options']) ||
    !identifier(value.id) ||
    !label(value.name) ||
    !list(value.options, 50)
  )
    return false
  if (value.type === 'select')
    return (
      value.options.length > 0 &&
      value.options.every(label) &&
      unique(value.options)
    )
  return (
    value.options.length === 0 &&
    (value.type === 'text' ||
      value.type === 'number' ||
      value.type === 'checkbox' ||
      value.type === 'date')
  )
}

function viewOk(
  value: unknown,
  fields: Map<string, Field>,
): value is SheetView {
  if (
    !record(value, ['id', 'name', 'kind', 'groupBy', 'filters', 'sorts']) ||
    !identifier(value.id) ||
    !label(value.name) ||
    !list(value.filters, 8) ||
    !list(value.sorts, 8)
  )
    return false
  if (value.kind === 'board') {
    if (typeof value.groupBy !== 'string' || !fields.has(value.groupBy))
      return false
  } else if (
    (value.kind !== 'grid' && value.kind !== 'cards') ||
    value.groupBy !== ''
  )
    return false
  for (const filter of value.filters) {
    if (
      !record(filter, ['field', 'op', 'value']) ||
      typeof filter.field !== 'string' ||
      typeof filter.value !== 'string'
    )
      return false
    const field = fields.get(filter.field)
    if (!field || !filterOps(field.type).some((op) => op === filter.op))
      return false
    const unary = filter.op === 'empty' || filter.op === 'notEmpty'
    if ((filter.value === '') !== unary || !validCell(field, filter.value))
      return false
  }
  const sorted = new Set<string>()
  for (const sort of value.sorts) {
    if (
      !record(sort, ['field', 'direction']) ||
      typeof sort.field !== 'string' ||
      !fields.has(sort.field) ||
      (sort.direction !== 'asc' && sort.direction !== 'desc') ||
      sorted.has(sort.field)
    )
      return false
    sorted.add(sort.field)
  }
  return true
}

function validShape(value: unknown): value is Sheet {
  if (
    !record(value, [
      'kind',
      'version',
      'id',
      'title',
      'fields',
      'rows',
      'views',
      'defaultView',
    ]) ||
    value.kind !== 'smartsheet' ||
    value.version !== 1 ||
    !identifier(value.id) ||
    !label(value.title) ||
    !list(value.fields, 30, 1) ||
    !value.fields.every(fieldOk) ||
    !list(value.rows, 1000) ||
    !list(value.views, 12, 1)
  )
    return false
  const fields = new Map(value.fields.map((f) => [f.id, f]))
  const keys = Array.from(fields.keys())
  if (
    fields.size !== value.fields.length ||
    !unique(value.fields.map((f) => f.name))
  )
    return false
  const rows = new Set<string>()
  let size = 0
  for (const row of value.rows) {
    if (
      !record(row, ['id', 'cells']) ||
      !identifier(row.id) ||
      rows.has(row.id) ||
      !record(row.cells, keys)
    )
      return false
    rows.add(row.id)
    for (const field of value.fields) {
      const cell = row.cells[field.id]
      if (typeof cell !== 'string' || !validCell(field, cell)) return false
      // Bound work before allocating the complete encoded document.
      size += cell.length + field.id.length
      if (size > limit) return false
    }
  }
  const views = value.views
  return (
    views.every((v): v is SheetView => viewOk(v, fields)) &&
    unique(views.map((v) => v.id)) &&
    unique(views.map((v) => v.name)) &&
    views.some((v) => v.id === value.defaultView)
  )
}

// Keep property order stable even after adding a field or merging another
// session's rows. Identical sheet data must produce identical Markdown.
function encode(value: Sheet): string | undefined {
  const { kind, version, id, title, fields, rows, views, defaultView } = value
  const json = JSON.stringify({
    kind,
    version,
    id,
    title,
    fields: fields.map(({ id, name, type, options }) => ({
      id,
      name,
      type,
      options,
    })),
    rows: rows.map(({ id, cells }) => ({
      id,
      cells: Object.fromEntries(fields.map((f) => [f.id, cells[f.id]])),
    })),
    views: views.map(({ id, name, kind, groupBy, filters, sorts }) => ({
      id,
      name,
      kind,
      groupBy,
      filters: filters.map(({ field, op, value }) => ({ field, op, value })),
      sorts: sorts.map(({ field, direction }) => ({ field, direction })),
    })),
    defaultView,
  })
  if (encoder.encode(json).length + open.length + close.length <= limit)
    return json
}

export function isValidSheet(value: unknown): value is Sheet {
  return validShape(value) && encode(value) !== undefined
}

export function writeSheet(sheet: Sheet): string | undefined {
  const json = validShape(sheet) ? encode(sheet) : undefined
  return json === undefined ? undefined : open + json + close
}

export function readSheet(source: string): Sheet | undefined {
  if (source.length > limit + 2) return
  const normalized = source.replaceAll('\r\n', '\n')
  if (!normalized.startsWith(open) || !normalized.endsWith(close)) return
  const json = normalized.slice(open.length, -close.length)
  try {
    // Exact comparison also detects duplicate JSON object keys.
    const value: unknown = JSON.parse(json)
    if (validShape(value) && encode(value) === json) return value
  } catch {
    return
  }
}

export function jsonText(sheet: Sheet): string {
  const json = validShape(sheet) ? encode(sheet) : undefined
  if (json === undefined) throw new Error('Invalid sheet')
  return json
}

// Decimal inputs are stored as entered, not converted to binary floating
// point. Compare magnitudes digit by digit, including values past 2^53.
function decimalParts(value: string) {
  const [raw, fraction = ''] = value.replace(/^[+-]/, '').split('.')
  const whole = raw.replace(/^0+/, '')
  let end = fraction.length
  while (end && fraction[end - 1] === '0') end--
  const tail = fraction.slice(0, end)
  return {
    whole,
    tail,
    sign: value.startsWith('-') && (whole || tail) ? -1 : 1,
  }
}
function lexical(a: string, b: string) {
  return a < b ? -1 : a > b ? 1 : 0
}
function compareNumber(a: string, b: string) {
  const left = decimalParts(a),
    right = decimalParts(b)
  return (
    left.sign - right.sign ||
    left.sign *
      (left.whole.length - right.whole.length ||
        lexical(left.whole, right.whole) ||
        lexical(left.tail, right.tail))
  )
}
function matches(field: Field, cell: string, filter: Filter) {
  const { op, value } = filter
  if (op === 'empty') return cell === ''
  if (op === 'notEmpty') return cell !== ''
  if (value === '') return true // A partially configured filter in the editor.
  if (cell === '') return op === 'neq'
  if (op === 'contains') return cell.toLowerCase().includes(value.toLowerCase())
  const result =
    field.type === 'number' ? compareNumber(cell, value) : lexical(cell, value)
  switch (op) {
    case 'eq':
      return result === 0
    case 'neq':
      return result !== 0
    case 'gt':
      return result > 0
    case 'lt':
      return result < 0
  }
}

const collator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: 'base',
})
function compare(field: Field, a: string, b: string) {
  switch (field.type) {
    case 'number':
      return compareNumber(a, b)
    case 'select':
      return field.options.indexOf(a) - field.options.indexOf(b)
    case 'text':
      return collator.compare(a, b)
    default:
      return lexical(a, b)
  }
}

export function viewRows(sheet: Sheet, view: SheetView): Row[] {
  const fields = new Map(sheet.fields.map((f) => [f.id, f]))
  const rows = sheet.rows.filter((row) =>
    view.filters.every((filter) => {
      const field = fields.get(filter.field)
      return !!field && matches(field, row.cells[field.id], filter)
    }),
  )
  if (!view.sorts.length) return rows
  return rows.sort((a, b) => {
    for (const rule of view.sorts) {
      const field = fields.get(rule.field)
      if (!field) continue
      const left = a.cells[field.id],
        right = b.cells[field.id]
      if (left === right) continue
      // Leave blanks at the bottom for both sort directions.
      if (left === '') return 1
      if (right === '') return -1
      const order = compare(field, left, right)
      if (order) return rule.direction === 'asc' ? order : -order
    }
    return 0
  })
}

export function groupRows(rows: Row[], field: Field): Map<string, Row[]> {
  const groups = new Map<string, Row[]>()
  if (field.type === 'select')
    for (const option of field.options) groups.set(option, [])
  if (field.type === 'checkbox') {
    groups.set('false', [])
    groups.set('true', [])
  }
  const empty: Row[] = []
  for (const row of rows) {
    const key = row.cells[field.id]
    if (!key) empty.push(row)
    else {
      const group = groups.get(key)
      if (group) group.push(row)
      else groups.set(key, [row])
    }
  }
  if (empty.length) groups.set('', empty)
  return groups
}

function csvCell(value: string, numeric = false) {
  // CSV quotes delimit a cell but do not prevent spreadsheet evaluation.
  // Protect headers too, and account for leading spaces and invisible marks.
  const risky = /^[\t\r\n]|^[\s\p{Cf}\p{Cc}]*[=+@＝＋＠－-]/u.test(value)
  const text = risky && !numeric ? "'" + value : value
  return '"' + text.replaceAll('"', '""') + '"'
}

export function csvText(sheet: Sheet, rows: Row[]): string {
  if (!isValidSheet(sheet) || rows.length > sheet.rows.length)
    throw new Error('Invalid sheet')
  const available = new Map(sheet.rows.map((r) => [r.id, r]))
  const lines = [sheet.fields.map((f) => csvCell(f.name)).join(',')]
  for (const row of rows) {
    const original = available.get(row.id)
    if (!original) throw new Error('Invalid row selection')
    available.delete(row.id)
    lines.push(
      sheet.fields
        .map((f) => csvCell(original.cells[f.id], f.type === 'number'))
        .join(','),
    )
  }
  const csv = '\ufeff' + lines.join('\r\n') + '\r\n'
  if (encoder.encode(csv).length > limit) throw new Error('CSV too large')
  return csv
}
