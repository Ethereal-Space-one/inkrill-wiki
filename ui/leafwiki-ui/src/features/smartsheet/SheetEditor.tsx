import { useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  Plus,
  Trash2,
  X,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  filterOps,
  newId,
  validCell,
  viewRows,
  type Field,
  type FieldType,
  type Filter,
  type Sheet,
  type SheetView,
  type Sort,
} from './model'
import './SheetEditor.css'

const types: FieldType[] = ['text', 'number', 'date', 'select', 'checkbox']
const pageSize = 25
type Props = {
  value: Sheet
  onChange: (next: Sheet) => void
  initialCell?: { rowId: string; fieldId: string }
}
type PanelProps = {
  sheet: Sheet
  edit: (patch: Partial<Sheet>) => void
  ask: (question: string, remove: () => void) => void
  dismiss: () => void
  focus: (testId: string, index: number) => void
}
type Tab = 'rows' | 'fields' | 'views'

function labelOK(name: string, names: string[]) {
  return (
    !!name &&
    name === name.trim() &&
    name.length <= 80 &&
    !/[\p{Cc}\p{Zl}\p{Zp}\p{Cs}]/u.test(name) &&
    names.filter((n) => n === name).length < 2
  )
}
function label(base: string, names: string[]) {
  let n = names.length + 1
  while (names.includes(base + ' ' + n)) n++
  return base + ' ' + n
}
function replace<T>(list: T[], index: number, next: T) {
  return list.map((item, i) => (i === index ? next : item))
}
function removeAt<T>(list: T[], index: number) {
  return list.filter((_, i) => i !== index)
}
function IconAction({
  name,
  id,
  disabled,
  click,
  children,
}: {
  name: string
  id: string
  disabled?: boolean
  click: () => void
  children: React.ReactNode
}) {
  return (
    <Button
      size="icon"
      type="button"
      variant="ghost"
      aria-label={name}
      title={name}
      className="shrink-0"
      data-testid={'sheet-' + id}
      onClick={click}
      disabled={disabled}
    >
      {children}
    </Button>
  )
}
function Add({
  children,
  id,
  click,
  disabled,
}: {
  children: React.ReactNode
  id: string
  click: () => void
  disabled: boolean
}) {
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      className="h-9"
      disabled={disabled}
      onClick={click}
      data-testid={'sheet-add-' + id}
    >
      <Plus aria-hidden />
      {children}
    </Button>
  )
}

export function SheetEditor({ value, onChange, initialCell }: Props) {
  const { t } = useTranslation('editor', { keyPrefix: 'sheetEditor' })
  const [tab, setTab] = useState<Tab>('rows')
  const [confirm, setConfirm] = useState<{
    question: string
    remove: () => void
    sheet: Sheet
  }>()
  const root = useRef<HTMLDivElement>(null)
  const answer = useRef<HTMLButtonElement>(null)
  function edit(patch: Partial<Sheet>) {
    setConfirm(undefined)
    onChange({ ...value, ...patch })
  }
  function ask(question: string, remove: () => void) {
    setConfirm({ question, remove, sheet: value })
  }
  useLayoutEffect(() => {
    if (confirm) answer.current?.focus()
  }, [confirm])
  function focus(testId: string, index: number) {
    requestAnimationFrame(() => {
      const el = root.current
        ?.querySelectorAll<HTMLElement>('[data-testid="sheet-' + testId + '"]')
        .item(index)
      el?.focus()
      if (el instanceof HTMLInputElement && el.type === 'text') el.select()
    })
  }
  const shared = {
    sheet: value,
    edit,
    ask,
    focus,
    dismiss: () => setConfirm(undefined),
  }
  return (
    <div className="sheet-editor" data-testid="sheet-editor" ref={root}>
      <Input
        aria-label={t('title')}
        data-testid="sheet-title"
        value={value.title}
        className="min-w-0 font-medium"
        maxLength={80}
        aria-invalid={!labelOK(value.title, [])}
        onChange={(e) => edit({ title: e.target.value })}
        placeholder={t('title')}
      />
      <div className="sheet-editor-tabs" role="group" aria-label={t('title')}>
        {(['rows', 'fields', 'views'] as const).map((mode) => (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            key={mode}
            data-testid={'sheet-tab-' + mode}
            aria-pressed={tab === mode}
            onClick={() => {
              setTab(mode)
              setConfirm(undefined)
            }}
          >
            <span className="truncate">{t(mode)}</span>
            <span className="tabular-nums">{value[mode].length}</span>
          </Button>
        ))}
      </div>
      {confirm && confirm.sheet === value && (
        <div role="alert" className="sheet-editor-confirm">
          <p>{confirm.question}</p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            ref={answer}
            data-testid="sheet-keep"
            onClick={() => setConfirm(undefined)}
          >
            {t('cancel')}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="destructive"
            data-testid="sheet-confirm"
            onClick={confirm.remove}
          >
            {t('confirm')}
          </Button>
        </div>
      )}
      {tab === 'rows' && <Rows {...shared} initial={initialCell} />}
      {tab === 'fields' && <Fields {...shared} />}
      {tab === 'views' && <Views {...shared} />}
    </div>
  )
}

function Rows({
  sheet: { fields, rows, views, title },
  edit,
  ask,
  focus,
  dismiss,
  initial,
}: PanelProps & { initial?: Props['initialCell'] }) {
  const { t } = useTranslation('editor', { keyPrefix: 'sheetEditor' })
  const [page, setPage] = useState(() =>
    Math.floor(
      Math.max(
        rows.findIndex((r) => r.id === initial?.rowId),
        0,
      ) / pageSize,
    ),
  )
  const pages = Math.max(1, Math.ceil(rows.length / pageSize))
  const start = Math.min(page, pages - 1) * pageSize
  const grid = useRef<HTMLDivElement>(null)
  const first = useRef(initial)
  useLayoutEffect(() => {
    const pos = first.current
    if (!pos) return
    // Dialog autofocus runs after React's layout effects.
    const frame = requestAnimationFrame(() => {
      const el = grid.current?.querySelector<HTMLElement>(
        '[data-row-id="' +
          pos.rowId +
          '"] [data-field-id="' +
          pos.fieldId +
          '"] [data-testid="sheet-cell"]',
      )
      el?.focus()
      if (
        el instanceof HTMLTextAreaElement ||
        (el instanceof HTMLInputElement && el.type === 'text')
      )
        el.select()
      first.current = undefined
    })
    return () => cancelAnimationFrame(frame)
  }, [])
  function add() {
    const cells = Object.fromEntries(fields.map((field) => [field.id, '']))
    edit({ rows: [...rows, { id: newId(), cells }] })
    setPage(Math.floor(rows.length / pageSize))
    focus('cell', (rows.length % pageSize) * fields.length)
  }
  function del(index: number) {
    const next = removeAt(rows, index)
    const run = () => {
      edit({ rows: next })
      setPage(
        Math.min(page, Math.floor(Math.max(0, next.length - 1) / pageSize)),
      )
    }
    if (Object.values(rows[index].cells).some(Boolean))
      ask(t('removeRow', { row: index + 1 }), run)
    else run()
  }
  function move(n: number) {
    dismiss()
    setPage(n)
    grid.current?.scrollTo?.({ top: 0 })
  }
  const visible = rows.slice(start, start + pageSize)
  const invalid = visible.some((row) =>
    fields.some((field) => !validCell(field, row.cells[field.id])),
  )
  const width = fields.map(
    (field) =>
      ({ text: 176, number: 112, date: 158, select: 144, checkbox: 100 })[
        field.type
      ],
  )
  return (
    <>
      <div className="sheet-editor-head">
        <Add id="row" disabled={rows.length >= 1000} click={add}>
          {t('addRow')}
        </Add>
        {pages > 1 && (
          <div className="sheet-editor-tools">
            <IconAction
              name={t('prev')}
              id="prev"
              disabled={!start}
              click={() => move(page - 1)}
            >
              <ChevronLeft />
            </IconAction>
            <span className="tabular-nums">
              {page + 1} / {pages}
            </span>
            <IconAction
              name={t('next')}
              id="next"
              disabled={page >= pages - 1}
              click={() => move(page + 1)}
            >
              <ChevronRight />
            </IconAction>
          </div>
        )}
      </div>
      {views.some((v) => v.filters.length || v.sorts.length) && (
        <p className="sheet-editor-note">{t('editAll')}</p>
      )}
      {invalid && (
        <p className="sheet-editor-error" role="alert">
          {t('invalidCell')}
        </p>
      )}
      <div
        className="sheet-editor-grid custom-scrollbar"
        ref={grid}
        role="region"
        aria-label={t('rows')}
        tabIndex={0}
      >
        <table
          aria-label={title}
          style={{ minWidth: width.reduce((n, w) => n + w, 92) }}
        >
          <colgroup>
            <col style={{ width: 48 }} />
            {fields.map((field, j) => (
              <col key={field.id} style={{ width: width[j] }} />
            ))}
            <col style={{ width: 44 }} />
          </colgroup>
          <thead>
            <tr>
              <th scope="col">#</th>
              {fields.map((field) => (
                <th
                  key={field.id}
                  scope="col"
                  title={field.name + ' · ' + t(field.type)}
                >
                  {field.name}
                </th>
              ))}
              <th scope="col" />
            </tr>
          </thead>
          <tbody>
            {visible.map((row, i) => {
              const index = start + i
              return (
                <tr key={row.id} data-testid="sheet-row" data-row-id={row.id}>
                  <th scope="row">{index + 1}</th>
                  {fields.map((field) => (
                    <td key={field.id} data-field-id={field.id}>
                      <Cell
                        field={field}
                        value={row.cells[field.id]}
                        name={t('rowLabel', {
                          row: index + 1,
                          name: field.name,
                        })}
                        change={(value) =>
                          edit({
                            rows: replace(rows, index, {
                              ...row,
                              cells: { ...row.cells, [field.id]: value },
                            }),
                          })
                        }
                      />
                    </td>
                  ))}
                  <td>
                    <IconAction
                      name={t('removeRow', { row: index + 1 })}
                      id="remove-row"
                      click={() => del(index)}
                    >
                      <Trash2 />
                    </IconAction>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {!rows.length && <p className="sheet-editor-note">{t('empty')}</p>}
    </>
  )
}

function Cell({
  field,
  value,
  name,
  change,
  filter = false,
}: {
  field: Field
  value: string
  name: string
  change: (value: string) => void
  filter?: boolean
}) {
  const { t } = useTranslation('editor', { keyPrefix: 'sheetEditor' })
  const attrs = {
    'aria-label': name,
    'data-testid': filter ? 'sheet-filter-value' : 'sheet-cell',
    'aria-invalid': !validCell(field, value) || (filter && !value),
  }
  if (field.type === 'checkbox' && !filter)
    return (
      <div className="sheet-editor-check">
        <input
          {...attrs}
          type="checkbox"
          ref={(el) => {
            if (el) el.indeterminate = value === ''
          }}
          checked={value === 'true'}
          onChange={(e) => change(e.target.checked ? 'true' : 'false')}
        />
        <IconAction
          name={t('clear')}
          id="clear"
          disabled={!value}
          click={() => change('')}
        >
          <X />
        </IconAction>
      </div>
    )
  if (field.type === 'select' || field.type === 'checkbox')
    return (
      <select {...attrs} value={value} onChange={(e) => change(e.target.value)}>
        <option value="">—</option>
        {field.type === 'checkbox' ? (
          <>
            <option value="true">{t('true')}</option>
            <option value="false">{t('false')}</option>
          </>
        ) : (
          field.options.map((option, i) => (
            <option key={i} value={option}>
              {option}
            </option>
          ))
        )}
      </select>
    )
  if (field.type === 'text')
    return (
      <textarea
        rows={1}
        {...attrs}
        value={value}
        maxLength={2000}
        onChange={(e) => change(e.target.value)}
      />
    )
  return (
    <input
      {...attrs}
      type={field.type === 'date' ? 'date' : 'text'}
      inputMode={field.type === 'number' ? 'decimal' : undefined}
      maxLength={2000}
      min={field.type === 'date' ? '0001-01-01' : undefined}
      max={field.type === 'date' ? '9999-12-31' : undefined}
      value={value}
      onChange={(e) => change(e.target.value)}
    />
  )
}
function Fields({
  sheet: { fields, rows, views },
  edit,
  ask,
  focus,
}: PanelProps) {
  const { t } = useTranslation('editor', { keyPrefix: 'sheetEditor' })
  const [problem, warn] = useState('')
  const names = fields.map((f) => f.name)
  const invalid = fields.some(
    (f) =>
      !labelOK(f.name, names) || f.options.some((n) => !labelOK(n, f.options)),
  )
  function update(patch: Partial<Sheet>) {
    warn('')
    edit(patch)
  }
  function change(index: number, patch: Partial<Field>) {
    update({ fields: replace(fields, index, { ...fields[index], ...patch }) })
  }
  function add() {
    const field: Field = {
      id: newId(),
      name: label(t('field'), names),
      type: 'text',
      options: [],
    }
    update({
      fields: [...fields, field],
      rows: rows.map((row) => ({
        ...row,
        cells: { ...row.cells, [field.id]: '' },
      })),
    })
    focus('field-name', fields.length)
  }
  function move(i: number, to: number) {
    const next = fields.slice()
    ;[next[i], next[to]] = [next[to], next[i]]
    update({ fields: next })
    focus('field-name', to)
  }
  function del(index: number) {
    const field = fields[index],
      id = field.id
    const next = removeAt(fields, index)
    if (!next.length) return
    const affectsData =
      rows.some((r) => r.cells[id]) ||
      views.some(
        (v) =>
          v.groupBy === id ||
          v.filters.some((f) => f.field === id) ||
          v.sorts.some((s) => s.field === id),
      )
    const run = () =>
      update({
        fields: next,
        rows: rows.map((row) => {
          const cells = { ...row.cells }
          delete cells[id]
          return { ...row, cells }
        }),
        views: views.map((v) => ({
          ...v,
          groupBy: v.groupBy === id ? next[0].id : v.groupBy,
          filters: v.filters.filter((f) => f.field !== id),
          sorts: v.sorts.filter((s) => s.field !== id),
        })),
      })
    if (affectsData) ask(t('fieldWarning', { name: field.name }), run)
    else run()
  }
  function convert(index: number, type: FieldType) {
    const field = fields[index]
    const filters = views.flatMap((v) =>
      v.filters.filter((f) => f.field === field.id),
    )
    const used = [
      ...new Set(
        [
          ...rows.map((row) => row.cells[field.id]),
          ...filters.map((f) => f.value),
        ].filter(Boolean),
      ),
    ]
    const options =
      type === 'select' ? (used.length ? used : [label(t('option'), [])]) : []
    const next = { ...field, type, options }
    if (
      options.length > 50 ||
      options.some((opt) => !labelOK(opt, options)) ||
      used.some((v) => !validCell(next, v)) ||
      filters.some((f) => !filterOps(type).includes(f.op))
    ) {
      warn(t('typeConflict'))
      return
    }
    change(index, next)
  }
  function delOption(index: number, j: number) {
    const { id, options } = fields[index]
    const before = options[j]
    if (
      rows.some((row) => row.cells[id] === before) ||
      views.some((v) =>
        v.filters.some((f) => f.field === id && f.value === before),
      )
    ) {
      warn(t('inUse'))
      return
    }
    change(index, { options: removeAt(options, j) })
  }
  // Option labels are also stored as cell and filter values. While an option
  // is being typed, a blank or duplicate label must never match their values.
  function rename(index: number, j: number, before: string, name: string) {
    const field = fields[index]
    const options = replace(field.options, j, name)
    const next = replace(fields, index, { ...field, options })
    if (!labelOK(name, options)) {
      update({ fields: next })
      return false
    }
    // An empty cell and another option's label are never rename sources.
    if (!before || (before !== name && options.includes(before))) {
      update({ fields: next })
      return true
    }
    update({
      fields: next,
      rows: rows.map((row) =>
        row.cells[field.id] === before
          ? { ...row, cells: { ...row.cells, [field.id]: name } }
          : row,
      ),
      views: views.map((view) => ({
        ...view,
        filters: view.filters.map((f) =>
          f.field === field.id && f.value === before
            ? { ...f, value: name }
            : f,
        ),
      })),
    })
    return true
  }
  return (
    <>
      <div className="sheet-editor-head">
        <Add id="field" disabled={fields.length >= 30} click={add}>
          {t('addField')}
        </Add>
      </div>
      {(problem || invalid) && (
        <p className="sheet-editor-error" role="alert">
          {problem || t('invalidName')}
        </p>
      )}
      <div className="sheet-editor-fields">
        {fields.map((field, index) => (
          <div
            key={field.id}
            data-testid="sheet-field"
            className="sheet-editor-field"
          >
            <div className="sheet-editor-attributes">
              <Input
                data-testid="sheet-field-name"
                aria-label={t('fieldName')}
                aria-invalid={!labelOK(field.name, names)}
                value={field.name}
                maxLength={80}
                onChange={(e) => change(index, { name: e.target.value })}
              />
              <select
                data-testid="sheet-field-type"
                aria-label={t('fieldType')}
                value={field.type}
                onChange={(e) => convert(index, e.target.value as FieldType)}
              >
                {types.map((type) => (
                  <option key={type} value={type}>
                    {t(type)}
                  </option>
                ))}
              </select>
              <div className="sheet-editor-tools">
                <IconAction
                  id="field-up"
                  name={t('moveUp')}
                  disabled={!index}
                  click={() => move(index, index - 1)}
                >
                  <ArrowUp />
                </IconAction>
                <IconAction
                  id="field-down"
                  name={t('moveDown')}
                  disabled={index === fields.length - 1}
                  click={() => move(index, index + 1)}
                >
                  <ArrowDown />
                </IconAction>
                <IconAction
                  id="remove-field"
                  name={t('removeField')}
                  disabled={fields.length === 1}
                  click={() => del(index)}
                >
                  <Trash2 />
                </IconAction>
              </div>
            </div>
            {field.type === 'select' && (
              <div className="sheet-editor-options">
                {field.options.map((option, j) => (
                  <div key={j}>
                    <OptionName
                      name={option}
                      options={field.options}
                      rename={(before, next) => rename(index, j, before, next)}
                    />
                    <IconAction
                      id="remove-option"
                      name={t('removeOption')}
                      disabled={field.options.length === 1}
                      click={() => delOption(index, j)}
                    >
                      <X />
                    </IconAction>
                  </div>
                ))}
                <Add
                  id="option"
                  disabled={field.options.length >= 50}
                  click={() => {
                    change(index, {
                      options: [
                        ...field.options,
                        label(t('option'), field.options),
                      ],
                    })
                    focus(
                      'option',
                      fields
                        .slice(0, index + 1)
                        .reduce((n, f) => n + f.options.length, 0),
                    )
                  }}
                >
                  {t('addOption')}
                </Add>
              </div>
            )}
          </div>
        ))}
      </div>
    </>
  )
}

function OptionName({
  name,
  options,
  rename,
}: {
  name: string
  options: string[]
  rename: (before: string, next: string) => boolean
}) {
  const { t } = useTranslation('editor', { keyPrefix: 'sheetEditor' })
  const original = useRef(name)
  const previous = useRef(name)
  const valid = labelOK(name, options)
  return (
    <Input
      aria-label={t('option')}
      data-testid="sheet-option"
      aria-invalid={!valid}
      value={name}
      maxLength={80}
      onFocus={() => {
        if (!valid) return
        original.current = name
        previous.current = name
      }}
      onChange={(e) => {
        if (rename(previous.current, e.target.value))
          previous.current = e.target.value
      }}
      onBlur={() => {
        if (!valid) rename(previous.current, original.current)
      }}
    />
  )
}
function Views({ sheet, edit, ask, focus, dismiss }: PanelProps) {
  const { t } = useTranslation('editor', { keyPrefix: 'sheetEditor' })
  const { fields, views, defaultView } = sheet
  const [active, setActive] = useState(defaultView)
  const index = Math.max(
    views.findIndex((v) => v.id === active),
    0,
  )
  const current = views[index]
  const { sorts, filters } = current
  const names = views.map((v) => v.name)
  const options = fields.map((f) => (
    <option key={f.id} value={f.id}>
      {f.name}
    </option>
  ))
  const nextSort = fields.find(
    (f) => !sorts.some((sort) => sort.field === f.id),
  )
  function patch(change: Partial<SheetView>) {
    edit({ views: replace(views, index, { ...current, ...change }) })
  }
  function add() {
    const id = newId()
    edit({
      views: [
        ...views,
        {
          id,
          name: label(t('view'), names),
          kind: 'grid',
          groupBy: '',
          sorts: [],
          filters: [],
        },
      ],
    })
    setActive(id)
    focus('view-name', 0)
  }
  function del() {
    const next = removeAt(views, index)
    if (!next.length) return
    ask(t('viewWarning', { name: current.name }), () => {
      const fallback = defaultView === current.id ? next[0].id : defaultView
      edit({ views: next, defaultView: fallback })
      setActive(fallback)
    })
  }
  function layout(kind: SheetView['kind']) {
    patch({
      kind,
      groupBy:
        kind === 'board'
          ? (fields.find((f) => f.type === 'select')?.id ?? fields[0].id)
          : '',
    })
  }
  function initial(field: Field): Filter {
    return { field: field.id, op: filterOps(field.type)[0], value: '' }
  }
  function updateFilter(i: number, change: Partial<Filter>) {
    patch({ filters: replace(filters, i, { ...filters[i], ...change }) })
  }
  function updateSort(i: number, change: Partial<Sort>) {
    patch({ sorts: replace(sorts, i, { ...sorts[i], ...change }) })
  }
  return (
    <>
      <div className="sheet-editor-head">
        <select
          aria-label={t('view')}
          data-testid="sheet-view"
          value={current.id}
          onChange={(e) => {
            dismiss()
            setActive(e.target.value)
          }}
        >
          {views.map((v) => (
            <option key={v.id} value={v.id}>
              {v.name || t('view')}
            </option>
          ))}
        </select>
        <div className="sheet-editor-tools">
          <Add id="view" click={add} disabled={views.length >= 12}>
            {t('addView')}
          </Add>
          <IconAction
            id="remove-view"
            disabled={views.length === 1}
            name={t('removeView')}
            click={del}
          >
            <Trash2 />
          </IconAction>
        </div>
      </div>
      <div className="sheet-editor-view" key={current.id}>
        <label>
          {t('viewName')}
          <Input
            data-testid="sheet-view-name"
            value={current.name}
            aria-invalid={!labelOK(current.name, names)}
            maxLength={80}
            onChange={(e) => patch({ name: e.target.value })}
          />
        </label>
        <label>
          {t('viewKind')}
          <select
            data-testid="sheet-view-kind"
            value={current.kind}
            onChange={(e) => layout(e.target.value as SheetView['kind'])}
          >
            {(['grid', 'board', 'cards'] as const).map((k) => (
              <option key={k} value={k}>
                {t(k)}
              </option>
            ))}
          </select>
        </label>
        {current.kind === 'board' && (
          <label>
            {t('groupBy')}
            <select
              data-testid="sheet-group-by"
              value={current.groupBy}
              onChange={(e) => patch({ groupBy: e.target.value })}
            >
              {options}
            </select>
          </label>
        )}
        <label className="sheet-editor-default">
          <input
            type="checkbox"
            data-testid="sheet-default-view"
            checked={defaultView === current.id}
            disabled={defaultView === current.id}
            onChange={() => edit({ defaultView: current.id })}
          />
          {t('defaultView')}
        </label>
      </div>
      {!labelOK(current.name, names) && (
        <p role="alert" className="sheet-editor-error">
          {t('invalidName')}
        </p>
      )}
      <div className="sheet-editor-head sheet-editor-divider">
        <strong>{t('filter')}</strong>
        <Add
          id="filter"
          disabled={filters.length >= 8}
          click={() => {
            patch({ filters: [...filters, initial(fields[0])] })
            focus('filter-field', filters.length)
          }}
        >
          {t('addFilter')}
        </Add>
      </div>
      {filters.map((f, i) => {
        const field = fields.find((entry) => entry.id === f.field)!
        const empty = f.op === 'empty' || f.op === 'notEmpty'
        return (
          <div key={i} data-testid="sheet-filter" className="sheet-editor-rule">
            <select
              aria-label={t('filterField')}
              data-testid="sheet-filter-field"
              value={f.field}
              onChange={(e) =>
                updateFilter(
                  i,
                  initial(fields.find((entry) => entry.id === e.target.value)!),
                )
              }
            >
              {options}
            </select>
            <select
              aria-label={t('op')}
              data-testid="sheet-filter-op"
              value={f.op}
              onChange={(e) => {
                const op = e.target.value as Filter['op']
                updateFilter(i, {
                  op,
                  value: op === 'empty' || op === 'notEmpty' ? '' : f.value,
                })
              }}
            >
              {filterOps(field.type).map((op) => (
                <option key={op} value={op}>
                  {t(op === 'empty' ? 'emptyOp' : op)}
                </option>
              ))}
            </select>
            {!empty && (
              <Cell
                field={field}
                filter
                name={t('value')}
                value={f.value}
                change={(value) => updateFilter(i, { value })}
              />
            )}
            <IconAction
              id="remove-filter"
              name={t('removeFilter')}
              click={() => patch({ filters: removeAt(filters, i) })}
            >
              <X />
            </IconAction>
          </div>
        )
      })}
      <p
        className="sheet-editor-note"
        role="status"
        data-testid="sheet-matches"
      >
        {t('matches', {
          matches: viewRows(sheet, current).length,
          total: sheet.rows.length,
        })}
      </p>
      <div className="sheet-editor-head sheet-editor-divider">
        <strong>{t('sort')}</strong>
        <Add
          id="sort"
          disabled={sorts.length >= 8 || !nextSort}
          click={() => {
            if (nextSort) {
              patch({
                sorts: [...sorts, { field: nextSort.id, direction: 'asc' }],
              })
              focus('sort-field', sorts.length)
            }
          }}
        >
          {t('addSort')}
        </Add>
      </div>
      {sorts.map((s, i) => (
        <div
          key={i}
          data-testid="sheet-sort"
          className="sheet-editor-rule sheet-editor-sort"
        >
          <select
            aria-label={t('sortField')}
            data-testid="sheet-sort-field"
            value={s.field}
            onChange={(e) => updateSort(i, { field: e.target.value })}
          >
            {fields.map((f) => (
              <option
                key={f.id}
                value={f.id}
                disabled={sorts.some((r, j) => j !== i && r.field === f.id)}
              >
                {f.name}
              </option>
            ))}
          </select>
          <select
            aria-label={t('direction')}
            data-testid="sheet-sort-direction"
            value={s.direction}
            onChange={(e) =>
              updateSort(i, { direction: e.target.value as Sort['direction'] })
            }
          >
            <option value="asc">{t('asc')}</option>
            <option value="desc">{t('desc')}</option>
          </select>
          <IconAction
            id="remove-sort"
            name={t('removeSort')}
            click={() => patch({ sorts: removeAt(sorts, i) })}
          >
            <X />
          </IconAction>
        </div>
      ))}
    </>
  )
}
