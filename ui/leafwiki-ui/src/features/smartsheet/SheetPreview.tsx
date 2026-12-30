import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Columns3,
  Download,
  LayoutGrid,
  Pencil,
  Search,
  TableProperties,
} from 'lucide-react'
import { toast } from 'sonner'
import { sessionGuard } from '@/lib/api/browserSession'
import { useSessionStore } from '@/stores/session'
import { sessionMatches } from '../editor/editorSession'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
  DropdownMenuItem,
} from '@/components/ui/dropdown-menu'
import {
  groupRows,
  viewRows,
  type Sheet,
  type Row,
  type Field,
  type Sort,
} from './model'
import { downloadSheet } from './exports'
import './SheetPreview.css'

export type SheetCell = { rowId: string; fieldId: string }
const icons = { grid: TableProperties, board: Columns3, cards: LayoutGrid }
const size = 40
export function SheetPreview({
  sheet,
  onEdit,
}: {
  sheet: Sheet
  onEdit?: (cell?: SheetCell) => void
}) {
  const { t } = useTranslation('editor')
  const userId = useSessionStore((s) => s.user?.id)
  const [currentSession] = useState(sessionGuard)
  const [active, setActive] = useState(sheet.defaultView)
  const [query, setQuery] = useState('')
  const [order, setOrder] = useState<Sort>()
  const [page, setPage] = useState(0)
  const { view, rows } = useMemo(() => {
    const view =
      sheet.views.find((v) => v.id === active) ??
      sheet.views.find((v) => v.id === sheet.defaultView)!
    const text = query.toLowerCase().trim()
    const list = viewRows(sheet, order ? { ...view, sorts: [order] } : view)
    const rows = text
      ? list.filter((row) =>
          sheet.fields.some((field) =>
            row.cells[field.id].toLowerCase().includes(text),
          ),
        )
      : list
    return { view, rows }
  }, [active, sheet, order, query])
  const sorts = order ? [order] : view.sorts
  const last = Math.max(0, Math.ceil(rows.length / size) - 1)
  const current = Math.min(last, page)
  const shown = rows.slice(current * size, (current + 1) * size)
  const group = sheet.fields.find((f) => f.id === view.groupBy)
  const ordinal = new Map(sheet.rows.map((r, i) => [r.id, i + 1]))
  function download(csv: boolean) {
    if (!userId || !currentSession() || !sessionMatches(userId)) return
    try {
      if (csv) downloadSheet(sheet, rows, view.name)
      else downloadSheet(sheet)
    } catch {
      toast.error(t('smartSheet.exportFailed'))
    }
  }
  function cellText(f: Field, value: string) {
    if (!value) return '—'
    return f.type === 'checkbox'
      ? t(value === 'true' ? 'sheetEditor.true' : 'sheetEditor.false')
      : value
  }
  function cell(row: Row, f: Field) {
    const raw = row.cells[f.id]
    const text = cellText(f, raw)
    const child = (
      <span className="smart-cell" data-type={raw ? f.type : 'empty'}>
        {text}
      </span>
    )
    return onEdit ? (
      <button
        type="button"
        data-testid="smart-cell"
        title={text}
        aria-label={
          t('smartSheet.cell', { row: ordinal.get(row.id), field: f.name }) +
          ' · ' +
          text
        }
        onClick={() => onEdit({ rowId: row.id, fieldId: f.id })}
      >
        {child}
      </button>
    ) : (
      child
    )
  }
  function card(row: Row) {
    return (
      <div
        key={row.id}
        className="smart-card"
        data-testid="smart-card"
        data-row-id={row.id}
      >
        <div className="smart-heading">{cell(row, sheet.fields[0])}</div>
        {sheet.fields
          .slice(1)
          .filter((f) => f !== group)
          .map((f) => (
            <div key={f.id} className="smart-pair">
              <span>{f.name}</span>
              <div>{cell(row, f)}</div>
            </div>
          ))}
      </div>
    )
  }
  function sort(field: string) {
    setPage(0)
    const saved = view.sorts[0]
    const dir = sorts[0]?.field === field ? sorts[0].direction : undefined
    // Return to the saved sort when the next click would duplicate it.
    if (order?.field === field && (dir === 'desc' || saved?.field === field))
      setOrder(undefined)
    else setOrder({ field, direction: dir === 'asc' ? 'desc' : 'asc' })
  }
  return (
    <section
      className="smart-preview not-prose"
      data-testid="smart-sheet"
      aria-label={sheet.title}
      data-view={view.kind}
    >
      <div className="smart-head">
        <TableProperties aria-hidden />
        <strong>{sheet.title}</strong>
        <span data-testid="smart-count" className="smart-count">
          {t('smartSheet.count', {
            shown: rows.length,
            total: sheet.rows.length,
          })}
        </span>
        {userId && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                data-testid="smart-export"
                title={t('smartSheet.export')}
                aria-label={t('smartSheet.export')}
              >
                <Download aria-hidden />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              data-local-escape=""
              className="max-w-[calc(100vw-1rem)]"
            >
              <DropdownMenuItem
                data-testid="smart-export-csv"
                onSelect={() => download(true)}
              >
                {t('smartSheet.csv', { rows: rows.length })}
              </DropdownMenuItem>
              <DropdownMenuItem
                data-testid="smart-export-json"
                onSelect={() => download(false)}
              >
                {t('smartSheet.json')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        {onEdit && (
          <button
            type="button"
            data-testid="live-edit-structured"
            title={t('smartSheet.edit')}
            aria-label={t('smartSheet.edit')}
            onClick={() => onEdit()}
          >
            <Pencil aria-hidden />
          </button>
        )}
      </div>
      <div className="smart-controls">
        <div
          className="smart-tabs custom-scrollbar"
          role="group"
          aria-label={t('sheetEditor.views')}
        >
          {sheet.views.map((v) => {
            const Icon = icons[v.kind]
            return (
              <button
                type="button"
                key={v.id}
                data-testid="smart-view"
                data-kind={v.kind}
                title={v.name}
                aria-pressed={v === view}
                onClick={() => {
                  setActive(v.id)
                  setPage(0)
                  setOrder(undefined)
                  setQuery('')
                }}
              >
                <Icon aria-hidden />
                <span>{v.name}</span>
              </button>
            )
          })}
        </div>
        <label className="smart-search">
          <Search aria-hidden />
          <input
            type="search"
            data-testid="smart-search"
            placeholder={t('smartSheet.search')}
            aria-label={t('smartSheet.search')}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setPage(0)
            }}
          />
        </label>
      </div>
      {(view.filters.length > 0 || sorts.length > 0) && (
        <div className="smart-filters">
          {view.filters.map((filter, i) => {
            const f = sheet.fields.find((field) => field.id === filter.field)!
            const op = filter.op === 'empty' ? 'emptyOp' : filter.op
            return (
              <span key={i}>
                {f.name} {t(`sheetEditor.${op}`)}{' '}
                {filter.value && cellText(f, filter.value)}
              </span>
            )
          })}
          {sorts.map((s) => (
            <span key={s.field}>
              {sheet.fields.find((f) => f.id === s.field)?.name}{' '}
              {t(`sheetEditor.${s.direction}`)}
            </span>
          ))}
          {order && (
            <button
              type="button"
              onClick={() => {
                setPage(0)
                setOrder(undefined)
              }}
            >
              {t('smartSheet.reset')}
            </button>
          )}
        </div>
      )}
      {!rows.length ? (
        <div className="smart-empty" data-testid="smart-empty">
          {t(sheet.rows.length ? 'smartSheet.none' : 'smartSheet.empty')}
        </div>
      ) : view.kind === 'grid' ? (
        <div
          className="smart-scroll custom-scrollbar"
          role="region"
          aria-label={view.name}
          tabIndex={0}
        >
          <table>
            <thead>
              <tr>
                {sheet.fields.map((f) => {
                  const dir = sorts.find((s) => s.field === f.id)?.direction
                  const Icon =
                    dir === 'asc'
                      ? ArrowUp
                      : dir === 'desc'
                        ? ArrowDown
                        : ArrowUpDown
                  return (
                    <th
                      scope="col"
                      key={f.id}
                      aria-sort={
                        dir === 'asc'
                          ? 'ascending'
                          : dir === 'desc'
                            ? 'descending'
                            : 'none'
                      }
                    >
                      <button
                        type="button"
                        data-testid="smart-sort"
                        title={f.name}
                        onClick={() => sort(f.id)}
                      >
                        <span>{f.name}</span>
                        <Icon aria-hidden />
                      </button>
                    </th>
                  )
                })}
              </tr>
            </thead>
            <tbody>
              {shown.map((row) => (
                <tr key={row.id} data-testid="smart-row" data-row-id={row.id}>
                  {sheet.fields.map((f) => (
                    <td key={f.id} data-type={f.type}>
                      {cell(row, f)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : view.kind === 'board' && group ? (
        <div
          className="smart-board custom-scrollbar"
          role="region"
          aria-label={group.name}
          tabIndex={0}
        >
          {[...groupRows(shown, group)].map(([key, bucket]) => (
            <div key={key} data-testid="smart-lane" className="smart-lane">
              <div className="smart-bucket">
                {key ? cellText(group, key) : t('smartSheet.ungrouped')}
                <span>{bucket.length}</span>
              </div>
              {bucket.map(card)}
            </div>
          ))}
        </div>
      ) : (
        <div className="smart-cards">{shown.map(card)}</div>
      )}
      {last > 0 && (
        <div className="smart-pager">
          <button
            type="button"
            aria-label={t('smartSheet.prev')}
            disabled={current === 0}
            onClick={() => setPage(current - 1)}
          >
            <ChevronLeft />
          </button>
          <span>
            {current + 1} / {last + 1}
          </span>
          <button
            type="button"
            aria-label={t('smartSheet.next')}
            disabled={current === last}
            onClick={() => setPage(current + 1)}
          >
            <ChevronRight />
          </button>
        </div>
      )}
    </section>
  )
}
