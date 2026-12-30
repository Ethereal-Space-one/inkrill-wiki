import '@/lib/i18n'
import { useState } from 'react'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import type { EditorState } from 'prosemirror-state'
import type { EditorView } from 'prosemirror-view'
import type { Node } from 'prosemirror-model'
import * as downloads from './exports'
import { type Sheet, isValidSheet, viewRows } from './model'
import { SheetEditor } from './SheetEditor'
import { SheetDialog } from './SheetDialog'

function seed(): Sheet {
  return {
    kind: 'smartsheet',
    version: 1,
    id: 'table',
    title: '读书会',
    fields: [
      { id: 'book', name: '书目', type: 'text', options: [] },
      { id: 'status', name: '状态', type: 'select', options: ['待读', '读完'] },
      { id: 'date', name: '日期', type: 'date', options: [] },
      { id: 'pages', name: '页数', type: 'number', options: [] },
      { id: 'done', name: '归还', type: 'checkbox', options: [] },
    ],
    rows: [
      {
        id: 'a',
        cells: {
          book: '诗集',
          status: '待读',
          date: '2026-01-09',
          pages: '42',
          done: '',
        },
      },
      {
        id: 'b',
        cells: {
          book: '童话',
          status: '读完',
          date: '2026-02-10',
          pages: '137',
          done: 'true',
        },
      },
      {
        id: 'c',
        cells: {
          book: '评论',
          status: '',
          date: '',
          pages: '15',
          done: 'false',
        },
      },
    ],
    views: [
      {
        id: 'main',
        name: '全部',
        kind: 'grid',
        groupBy: '',
        filters: [],
        sorts: [],
      },
      {
        id: 'progress',
        name: '进度',
        kind: 'board',
        groupBy: 'status',
        filters: [{ field: 'status', op: 'eq', value: '待读' }],
        sorts: [{ field: 'status', direction: 'asc' }],
      },
    ],
    defaultView: 'main',
  }
}
function item(name: string, i = 0) {
  return screen.getAllByTestId('sheet-' + name)[i]
}
function change(name: string, value: string, i = 0) {
  fireEvent.change(item(name, i), { target: { value } })
}
function click(name: string, i = 0) {
  fireEvent.click(item(name, i))
}
function setup(
  original = seed(),
  initialCell?: { rowId: string; fieldId: string },
) {
  let latest = original
  function Harness() {
    const [value, setValue] = useState(original)
    return (
      <SheetEditor
        value={value}
        initialCell={initialCell}
        onChange={(next) => {
          latest = next
          setValue(next)
        }}
      />
    )
  }
  render(<Harness />)
  return () => latest
}

describe('smart sheet editor', () => {
  it('rejects changes before a cross-tab account switch reaches the user store', () => {
    const commandView = vi.fn()
    const key = 'inkrill:session::generation'
    const download = vi
      .spyOn(downloads, 'downloadSheet')
      .mockImplementation(() => {})
    try {
      render(
        <SheetDialog
          target={{
            view: { editable: true, focus: vi.fn() } as unknown as EditorView,
            state: {} as EditorState,
          }}
          userId="local"
          pageId="page"
          session={{ current: { commandView, pastePlainOnce: vi.fn() } }}
          writable
          onClose={vi.fn()}
        />,
      )
      change('title', '仅我可见')
      localStorage.setItem(key, 'new-account')
      click('save')
      expect(commandView).not.toHaveBeenCalled()
      click('draft')
      expect(download).not.toHaveBeenCalled()
    } finally {
      localStorage.removeItem(key)
      download.mockRestore()
    }
  })
  it('blocks pending removal on permission loss and restricts draft export to the owner', () => {
    const props = {
      target: {
        view: { isDestroyed: true } as EditorView,
        state: {} as EditorState,
        original: {} as Node,
        initial: seed(),
      },
      pageId: 'page',
      userId: 'other-user',
      session: { current: null },
      onClose: vi.fn(),
    }
    const download = vi
      .spyOn(downloads, 'downloadSheet')
      .mockImplementation(() => {})
    try {
      const { rerender } = render(<SheetDialog {...props} writable />)
      change('title', '我的草稿')
      click('remove')
      rerender(<SheetDialog {...props} writable={false} />)
      expect(item('confirm-remove')).toBeDisabled()
      click('draft')
      expect(download).not.toHaveBeenCalled()
    } finally {
      download.mockRestore()
    }
  })
  it.each(['blank', 'duplicate'])(
    'preserves unrelated rows when returning from discard during a %s option edit',
    async (edit) => {
      render(
        <SheetDialog
          target={{
            view: { isDestroyed: true } as EditorView,
            state: {} as EditorState,
          }}
          pageId="page"
          userId="local"
          session={{ current: null }}
          writable
          onClose={vi.fn()}
        />,
      )
      const status = item('cell', 1) as HTMLSelectElement
      const untouched = edit === 'blank' ? '' : status.options[2].value
      change('cell', untouched, 1)
      click('tab-fields')
      item('option').focus()
      change('option', untouched)
      fireEvent.keyDown(item('option'), { key: 'Escape', code: 'Escape' })
      await screen.findByTestId('sheet-confirm-discard')
      click('cancel')
      click('tab-fields')
      item('option').focus()
      change('option', '待跟进')
      fireEvent.blur(item('option'))
      click('tab-rows')
      expect(item('cell', 1)).toHaveValue(untouched)
      expect(item('save')).toBeEnabled()
    },
  )
  it('edits all types without mutating the stored document, retaining three checkbox states', () => {
    const before = seed(),
      read = setup(before)
    change('title', '活动')
    change('cell', '随笔\n精选')
    change('cell', '读完', 1)
    change('cell', '2028-02-29', 2)
    change('cell', '-4.75', 3)
    expect(item('cell', 4)).toBePartiallyChecked()
    click('cell', 4)
    expect(read().rows[0].cells).toEqual({
      book: '随笔\n精选',
      status: '读完',
      date: '2028-02-29',
      pages: '-4.75',
      done: 'true',
    })
    click('cell', 4)
    expect(read().rows[0].cells.done).toBe('false')
    click('clear')
    expect(read().rows[0].cells.done).toBe('')
    expect(read().title).toBe('活动')
    expect(before).toEqual(seed())
    expect(isValidSheet(read())).toBe(true)
  })
  it('preserves an incomplete numeric edit for correction rather than silently clearing it', () => {
    const read = setup()
    change('cell', '1.', 3)
    expect(item('cell', 3)).toHaveAttribute('aria-invalid', 'true')
    expect(read().rows[0].cells.pages).toBe('1.')
    expect(isValidSheet(read())).toBe(false)
    change('cell', '1.50', 3)
    expect(isValidSheet(read())).toBe(true)
  })
  it('adds complete empty rows, confirms populated deletions and can cancel', () => {
    const read = setup()
    click('add-row')
    expect(read().rows.at(-1)?.cells).toEqual({
      book: '',
      status: '',
      date: '',
      pages: '',
      done: '',
    })
    click('remove-row', 3)
    click('remove-row', 1)
    click('keep')
    expect(read()).toEqual(seed())
    click('remove-row', 1)
    click('confirm')
    expect(read().rows.map((row) => row.id)).toEqual(['a', 'c'])
    expect(isValidSheet(read())).toBe(true)
  })
  it('opens the right page by stable cell IDs, selecting its text', async () => {
    const sheet = seed()
    sheet.rows = Array.from({ length: 27 }, (_, i) => ({
      id: 'r' + i,
      cells: { ...sheet.rows[0].cells, book: '书' + i },
    }))
    const read = setup(sheet, { rowId: 'r26', fieldId: 'book' })
    await waitFor(() => expect(item('cell', 5)).toHaveFocus())
    const cell = item('cell', 5) as HTMLTextAreaElement
    expect([cell.selectionStart, cell.selectionEnd]).toEqual([0, 3])
    change('cell', '最后一项', 5)
    click('prev')
    expect(item('cell', 5)).toHaveValue('书1')
    click('next')
    expect(item('cell', 5)).toHaveValue('最后一项')
    expect(read().rows.at(-1)?.id).toBe('r26')
  })
  it('uses stable field IDs through renames, adding fields and changing display order', () => {
    const read = setup()
    click('tab-fields')
    click('add-field')
    change('field-name', '地点', 5)
    change('field-type', 'select', 5)
    change('option', '花园', 2)
    click('add-option', 1)
    change('option', '阳台', 3)
    click('field-up', 5)
    const location = read().fields[4]
    expect(location).toMatchObject({
      name: '地点',
      type: 'select',
      options: ['花园', '阳台'],
    })
    click('tab-rows')
    change('cell', '阳台', 4)
    expect(read().rows[0].cells[location.id]).toBe('阳台')
    expect(read().rows[0].cells.done).toBe('')
    expect(isValidSheet(read())).toBe(true)
  })
  it('rejects incompatible conversions without clearing existing values or filters', () => {
    const read = setup()
    click('tab-fields')
    change('field-type', 'number')
    expect(read()).toEqual(seed())
    expect(screen.getByRole('alert')).toBeVisible()
    change('field-type', 'select', 3)
    expect(read().fields[3].options).toEqual(['42', '137', '15'])
    change('field-type', 'number', 3)
    expect(read()).toEqual(seed())
  })
  it('renames referenced options and filters together even when an intermediate name is blank or duplicated', () => {
    const read = setup()
    click('tab-fields')
    click('remove-option')
    expect(read()).toEqual(seed())
    change('option', '')
    expect(isValidSheet(read())).toBe(false)
    change('option', '读完')
    change('option', '未开始')
    expect(read().views[1].filters[0].value).toBe('未开始')
    expect(read().rows.map((r) => r.cells.status)).toEqual([
      '未开始',
      '读完',
      '',
    ])
    expect(isValidSheet(read())).toBe(true)
  })
  it('asks before removing a linked field and cleans board, filter and sort references', () => {
    const read = setup()
    click('tab-fields')
    click('remove-field', 1)
    click('keep')
    expect(read()).toEqual(seed())
    click('remove-field', 1)
    click('confirm')
    expect(read().views[1]).toMatchObject({
      groupBy: 'book',
      filters: [],
      sorts: [],
    })
    expect(read().rows[0].cells).not.toHaveProperty('status')
    expect(isValidSheet(read())).toBe(true)
  })
  it('sets a default card view, configures multiple filters and sort keys and switches back to raw data', () => {
    const read = setup()
    click('tab-views')
    click('add-view')
    change('view-name', '精选')
    change('view-kind', 'cards')
    click('default-view')
    click('add-filter')
    change('filter-field', 'pages')
    change('filter-op', 'gt')
    change('filter-value', '30')
    click('add-filter')
    change('filter-field', 'done', 1)
    change('filter-op', 'notEmpty', 1)
    click('add-sort')
    change('sort-field', 'pages')
    change('sort-direction', 'desc')
    click('add-sort')
    const v = read().views[2]
    expect(v.name).toBe('精选')
    expect(v.kind).toBe('cards')
    expect(read().defaultView).toBe(v.id)
    expect(v.sorts).toEqual([
      { field: 'pages', direction: 'desc' },
      { field: 'book', direction: 'asc' },
    ])
    expect(viewRows(read(), v).map((r) => r.id)).toEqual(['b'])
    click('remove-filter', 1)
    expect(viewRows(read(), read().views[2]).map((r) => r.id)).toEqual([
      'b',
      'a',
    ])
    click('tab-rows')
    expect(screen.getAllByTestId('sheet-row')).toHaveLength(3)
    expect(read().rows).toEqual(seed().rows)
    expect(isValidSheet(read())).toBe(true)
  })
  it('changes board grouping and deletes only a view, preserving the records', () => {
    const read = setup()
    click('tab-views')
    change('view-kind', 'board')
    expect(read().views[0].groupBy).toBe('status')
    change('group-by', 'done')
    expect(read().views[0].groupBy).toBe('done')
    click('remove-view')
    click('confirm')
    expect(read().defaultView).toBe('progress')
    expect(item('remove-view')).toBeDisabled()
    expect(read().rows).toEqual(seed().rows)
    expect(isValidSheet(read())).toBe(true)
  })
  it('drops a pending deletion when moving to another page or view', () => {
    const sheet = seed()
    sheet.rows = Array.from({ length: 26 }, (_, i) => ({
      id: 'r' + i,
      cells: { ...sheet.rows[0].cells },
    }))
    const read = setup(sheet)
    click('remove-row')
    expect(item('confirm')).toBeVisible()
    click('next')
    expect(screen.queryByTestId('sheet-confirm')).toBeNull()
    click('tab-views')
    click('remove-view')
    change('view', 'progress')
    expect(screen.queryByTestId('sheet-confirm')).toBeNull()
    expect(read()).toEqual(sheet)
  })
  it('prevents empty or duplicate option edits from remapping other rows on blur', () => {
    const read = setup()
    click('tab-fields')
    fireEvent.focus(item('option'))
    change('option', '读')
    change('option', '读完')
    expect(isValidSheet(read())).toBe(false)
    fireEvent.blur(item('option'))
    expect(read()).toEqual(seed())
  })
  it('blocks a type switch when that would break a filter in a different view', () => {
    const sheet = seed()
    sheet.views[1].filters = [{ field: 'pages', op: 'gt', value: '10' }]
    const read = setup(sheet)
    click('tab-fields')
    change('field-type', 'text', 3)
    expect(screen.getByRole('alert')).toBeVisible()
    expect(read()).toEqual(sheet)
  })
})
