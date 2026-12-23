import type {
  FrontmatterChange,
  FrontmatterField,
  FrontmatterScalarType,
} from '@/lib/api/pages'
import i18next from '@/lib/i18n'

export type EditorPropertyField = {
  key: string
  value: string
  type: FrontmatterField['type']
  path?: string[]
  editable?: boolean
  internal?: boolean
  id?: string
  multiline?: boolean
}

export function isFrontmatterScalar(
  type: FrontmatterField['type'],
): type is FrontmatterScalarType {
  return type === 'text' || type === 'number' || type === 'boolean'
}

export function isEditableProperty(field: EditorPropertyField) {
  return (
    !field.internal &&
    field.editable !== false &&
    isFrontmatterScalar(field.type)
  )
}

function propertyPath(field: EditorPropertyField) {
  return field.path && field.path.length > 1 ? field.path : [field.key]
}

function propertyPathKey(field: EditorPropertyField) {
  return JSON.stringify(propertyPath(field))
}

export function toEditorPropertyFields(
  fields: FrontmatterField[],
): EditorPropertyField[] {
  const occurrences = new Map<string, number>()
  return fields.map((field) => {
    const key = JSON.stringify(field.path)
    const occurrence = occurrences.get(key) ?? 0
    occurrences.set(key, occurrence + 1)
    return {
      id: occurrence === 0 ? key : `${key}:${occurrence}`,
      key: field.path.join(' › '),
      path: field.path,
      value: field.value,
      type: field.type,
      editable: field.editable,
      multiline: field.value.includes('\n'),
    }
  })
}

export function buildFrontmatterChanges(
  fields: EditorPropertyField[],
  baseline: FrontmatterField[],
): FrontmatterChange[] {
  const original = new Map(
    baseline.map((field) => [JSON.stringify(field.path), field]),
  )
  const current = new Set(
    fields.filter(isEditableProperty).map(propertyPathKey),
  )
  const changes: FrontmatterChange[] = baseline
    .filter(
      (field) =>
        field.editable &&
        isFrontmatterScalar(field.type) &&
        !current.has(JSON.stringify(field.path)),
    )
    .map(({ path }) => ({ op: 'delete', path }))

  for (const field of fields) {
    if (!isEditableProperty(field) || !isFrontmatterScalar(field.type)) continue
    const before = original.get(propertyPathKey(field))
    if (before?.value === field.value && before.type === field.type) continue
    changes.push({
      op: 'set',
      path: propertyPath(field),
      type: field.type,
      value: field.value,
    })
  }
  return changes
}

const decimal = /^(-?(?:0|[1-9]\d*)(?:\.\d+)?)([eE][+-]?\d+)?$/

function isEditableNumber(value: string) {
  const parsed = decimal.exec(value)
  if (!parsed) return false
  const [, mantissa, exponent] = parsed
  if (exponent || mantissa.includes('.')) {
    const number = Number(value)
    // A nonzero mantissa that rounds to zero has underflowed.
    return Number.isFinite(number) && (number !== 0 || !/[1-9]/.test(mantissa))
  }
  // YAML integers accepted by the API may use signed int64 or positive uint64.
  if (value.length > 20) return false
  const integer = BigInt(value)
  return integer >= -(2n ** 63n) && integer < 2n ** 64n
}

export function validateTypedFrontmatter(
  fields: EditorPropertyField[],
  baseline: FrontmatterField[],
) {
  const t = (key: string) =>
    i18next.t(`frontmatterValidation.${key}`, { ns: 'editor' })
  const errors: Record<string, string> = {}
  const originals = new Map(
    baseline.map((field) => [JSON.stringify(field.path), field]),
  )
  const mappingKeys = new Set(
    baseline.flatMap(({ path }) => (path.length > 1 ? [path[0]] : [])),
  )
  const seen = new Map<string, { index: number; editable: boolean }>()

  fields.forEach((field, index) => {
    const keyField = `properties.${index}.key`
    const valueField = `properties.${index}.value`
    const pathKey = propertyPathKey(field)
    const editable = isEditableProperty(field)
    const other = seen.get(pathKey)
    if (other && (editable || other.editable)) {
      errors[keyField] = t('keyUnique')
      errors[`properties.${other.index}.key`] = t('keyUnique')
    }
    if (!other || !other.editable) seen.set(pathKey, { index, editable })
    if (!editable) return
    const original = originals.get(pathKey)
    if (original && !original.editable) {
      errors[keyField] = t('keyUnique')
      return
    }
    if (!original && propertyPath(field).length === 1) {
      const key = field.key.trim()
      const lowerKey = key.toLowerCase()
      if (key === '') errors[keyField] = t('keyEmpty')
      else if (key !== field.key) errors[keyField] = t('keyWhitespace')
      else if (lowerKey === 'tags') errors[keyField] = t('keyReserved')
      else if (lowerKey.startsWith('leafwiki_'))
        errors[keyField] = t('keyReservedPrefix')
      else if (mappingKeys.has(key)) errors[keyField] = t('keyUnique')
    }
    if (original?.type === field.type && original.value === field.value) return
    if (field.type === 'number' && !isEditableNumber(field.value)) {
      errors[valueField] = t('numberValue')
    } else if (
      field.type === 'boolean' &&
      field.value !== 'true' &&
      field.value !== 'false'
    ) {
      errors[valueField] = t('booleanValue')
    }
  })
  return errors
}

// Reconcile the server snapshot and the draft captured at submission. Keep
// local edits made during the request, including temporarily invalid fields.
export function reconcileSavedProperties(
  savedFields: EditorPropertyField[],
  submittedFields: EditorPropertyField[],
  currentFields: EditorPropertyField[],
): EditorPropertyField[] {
  const rowKey = (field: EditorPropertyField) =>
    field.id ?? propertyPathKey(field)
  const savedKey = (field: EditorPropertyField) =>
    isEditableProperty(field)
      ? `editable:${propertyPathKey(field)}`
      : `readonly:${rowKey(field)}`
  const saved = new Map(savedFields.map((field) => [savedKey(field), field]))
  const submitted = new Map(
    submittedFields.map((field) => [rowKey(field), field]),
  )
  const current = new Set(currentFields.map(rowKey))
  for (const field of submittedFields) {
    if (!current.has(rowKey(field))) saved.delete(savedKey(field))
  }

  const reconciled = currentFields.flatMap((field) => {
    const sent = submitted.get(rowKey(field))
    if (!sent) return [field]
    const key = savedKey(sent)
    const canonical = saved.get(key)
    saved.delete(key)
    if (field !== sent) return [field]
    return canonical ? [{ ...canonical, id: field.id }] : []
  })
  return [...reconciled, ...saved.values()]
}
