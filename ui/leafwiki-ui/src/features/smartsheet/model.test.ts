import { describe, expect, it } from 'vitest'
import {
  csvText,
  filterOps,
  groupRows,
  isValidSheet,
  jsonText,
  newId,
  readSheet,
  validCell,
  viewRows,
  writeSheet,
  type Sheet,
  type SheetView,
} from './model'

function example(): Sheet {
  const views: SheetView[] = [
    {
      id: 'list',
      name: '全部',
      kind: 'grid',
      groupBy: '',
      filters: [],
      sorts: [],
    },
    {
      id: 'board',
      name: '编排',
      kind: 'board',
      groupBy: 'state',
      filters: [{ field: 'state', op: 'neq', value: '归档' }],
      sorts: [{ field: 'cost', direction: 'asc' }],
    },
    {
      id: 'cards',
      name: '卡片',
      kind: 'cards',
      groupBy: '',
      filters: [],
      sorts: [],
    },
  ]
  return {
    kind: 'smartsheet',
    version: 1,
    id: 'mySheet',
    title: '物料',
    fields: [
      { id: 'name', name: '物品', type: 'text', options: [] },
      { id: 'cost', name: '金额', type: 'number', options: [] },
      { id: 'due', name: '日期', type: 'date', options: [] },
      {
        id: 'state',
        name: '状态',
        type: 'select',
        options: ['采购', '入库', '归档'],
      },
      { id: 'done', name: '发放', type: 'checkbox', options: [] },
    ],
    rows: [
      {
        id: 'a',
        cells: {
          name: 'A10',
          cost: '10',
          due: '2028-02-29',
          state: '入库',
          done: 'true',
        },
      },
      {
        id: 'b',
        cells: {
          name: 'A2',
          cost: '2',
          due: '2028-03-01',
          state: '采购',
          done: 'false',
        },
      },
      {
        id: 'c',
        cells: {
          name: 'B',
          cost: '2.00',
          due: '2028-02-01',
          state: '采购',
          done: 'true',
        },
      },
      { id: 'd', cells: { name: '', cost: '', due: '', state: '', done: '' } },
    ],
    views,
    defaultView: 'list',
  }
}

describe('document smart sheet format', () => {
  it('generates portable IDs and validates an empty sheet', () => {
    const ids = new Set(Array.from({ length: 50 }, () => newId()))
    expect(ids.size).toBe(50)
    const sheet = example()
    sheet.id = newId()
    sheet.rows = []
    expect(readSheet(writeSheet(sheet)!)).toEqual(sheet)
  })
  it('round-trips multiline cells and Markdown punctuation in one fenced block with LF or CRLF', () => {
    const sheet = example()
    sheet.rows[0].cells.name =
      '前🙂\n```\n标题\t[[wiki]] & <em>正文</em>\r\n:::'
    const source = writeSheet(sheet)!
    expect(source.split('\n')).toEqual([
      '```inkrill-smartsheet',
      jsonText(sheet),
      '```',
    ])
    expect(readSheet(source)).toEqual(sheet)
    expect(readSheet(source.replaceAll('\n', '\r\n'))).toEqual(sheet)
  })
  it('writes fields and rows in a stable order without changing the input', () => {
    const a = example()
    const b = example()
    const reversed = Object.fromEntries(
      Object.entries(b.rows[0].cells).reverse(),
    )
    b.rows[0] = { cells: reversed, id: 'a' }
    expect(writeSheet(a)).toBe(writeSheet(b))
    expect(Object.keys(reversed)[0]).toBe('done')
  })
  it('does not rewrite non-canonical, ambiguous, or unknown source', () => {
    const source = writeSheet(example())!
    for (const malformed of [
      source + ' ',
      source + '\n',
      source.replace('{', '{\n'),
      source.slice(0, -3),
      source.replace('"version":1', '"version":1,"version":1'),
      source.replace('"version":1', '"version":2'),
      source.replace('{"kind"', '{"__proto__":{},"kind"'),
      source.replace('{"kind"', '{"unknown":0,"kind"'),
      source.replace('inkrill-smartsheet', 'json'),
      'not json',
    ]) {
      expect(readSheet(malformed)).toBeUndefined()
    }
  })
  it('rejects unknown keys, reserved or duplicate IDs, invalid names and stale references', () => {
    const changes: ((s: Sheet) => void)[] = [
      (s) => {
        s.id = 'constructor'
      },
      (s) => {
        s.id = '__proto__'
      },
      (s) => {
        s.id = 'toString'
      },
      (s) => {
        s.id = '9start'
      },
      (s) => {
        s.id = 'x'.repeat(65)
      },
      (s) => {
        s.title = ' 物料'
      },
      (s) => {
        s.title = '\t'
      },
      (s) => {
        s.fields[0].name = '金额'
      },
      (s) => {
        s.fields[0].id = 'cost'
      },
      (s) => {
        s.rows[0].id = 'b'
      },
      (s) => {
        s.views[0].id = 'cards'
      },
      (s) => {
        s.views[0].name = '编排'
      },
      (s) => {
        s.views[1].groupBy = 'gone'
      },
      (s) => {
        s.views[0].groupBy = 'name'
      },
      (s) => {
        s.defaultView = 'gone'
      },
      (s) => {
        s.views[1].filters[0].field = 'gone'
      },
      (s) => {
        s.views[1].sorts[0].field = 'gone'
      },
      (s) => {
        s.views[1].sorts.push({ field: 'cost', direction: 'desc' })
      },
      (s) => {
        s.views[1].filters[0].op = 'empty'
      },
      (s) => {
        s.views[1].filters[0].op = 'gt'
      },
      (s) => {
        s.views[1].filters[0].value = ''
      },
      (s) => {
        s.views[1].filters[0].value = '已删除的选项'
      },
      (s) => {
        s.fields[0].options.push('surprise')
      },
      (s) => {
        s.fields[3].options.push('采购')
      },
      (s) => {
        s.fields[3].options.pop()
      },
      (s) => {
        delete s.rows[0].cells.due
      },
      (s) => {
        s.rows[0].cells.other = 'orphan'
      },
      (s) => {
        Object.assign(s.views[1].filters[0], { other: true })
      },
    ]
    for (const change of changes) {
      const s = example()
      change(s)
      expect(isValidSheet(s), change.toString()).toBe(false)
      expect(writeSheet(s)).toBeUndefined()
    }
    for (const value of [
      undefined,
      null,
      5,
      {},
      [],
      { ...example(), fields: [null] },
      { ...example(), rows: [{}] },
    ])
      expect(isValidSheet(value)).toBe(false)
  })
  it('bounds field, row, view, filter, sort and option counts', () => {
    const s = example()
    s.rows = []
    s.fields = Array.from({ length: 30 }, (_, i) => ({
      id: 'f' + i,
      name: '字段' + i,
      type: 'text',
      options: [],
    }))
    s.views = Array.from({ length: 12 }, (_, i) => ({
      ...s.views[0],
      id: 'v' + i,
      name: '视图' + i,
    }))
    s.defaultView = 'v0'
    s.views[0].filters = Array.from({ length: 8 }, (_, i) => ({
      field: 'f' + i,
      op: 'notEmpty',
      value: '',
    }))
    s.views[0].sorts = Array.from({ length: 8 }, (_, i) => ({
      field: 'f' + i,
      direction: 'asc',
    }))
    expect(isValidSheet(s)).toBe(true)
    expect(
      isValidSheet({
        ...s,
        fields: [...s.fields, { ...s.fields[0], id: 'extra', name: 'extra' }],
      }),
    ).toBe(false)
    expect(
      isValidSheet({
        ...s,
        views: [...s.views, { ...s.views[0], id: 'extra', name: 'extra' }],
      }),
    ).toBe(false)
    s.views[0].sorts.push({ field: 'f8', direction: 'desc' })
    expect(isValidSheet(s)).toBe(false)
    s.views[0].sorts.pop()
    s.views[0].filters.push({ field: 'f8', op: 'empty', value: '' })
    expect(isValidSheet(s)).toBe(false)
    const sheet = example()
    sheet.rows = Array.from({ length: 1000 }, (_, i) => ({
      id: 'r' + i,
      cells: sheet.rows[0].cells,
    }))
    expect(isValidSheet(sheet)).toBe(true)
    sheet.rows.push({ id: 'r1000', cells: sheet.rows[0].cells })
    expect(isValidSheet(sheet)).toBe(false)
    sheet.rows = []
    sheet.fields[3].options.push(
      ...Array.from({ length: 47 }, (_, i) => '选项' + i),
    )
    expect(isValidSheet(sheet)).toBe(true)
    sheet.fields[3].options.push('超出限制')
    expect(isValidSheet(sheet)).toBe(false)
  })
  it('uses a byte limit for both the document block and downloads', () => {
    const s = example()
    const cells = { ...s.rows[0].cells, name: '冬'.repeat(2000) }
    s.rows = Array.from({ length: 175 }, (_, i) => ({ id: 'r' + i, cells }))
    expect(writeSheet(s)).toBeUndefined()
    expect(() => jsonText(s)).toThrow()
    expect(() => csvText(s, s.rows)).toThrow()
    s.rows.length = 160
    expect(readSheet(writeSheet(s)!)?.rows).toHaveLength(160)
  })
})

describe('field constraints and views', () => {
  it('checks typed values including leap days and decimal syntax', () => {
    const { fields } = example()
    for (const field of fields) expect(validCell(field, '')).toBe(true)
    const data: [string[], string[]][] = [
      [
        ['文档📚', 'x'.repeat(2000)],
        ['x'.repeat(2001), '\0', '\ud800'],
      ],
      [
        ['0', '-3.25', '.50'],
        ['1e3', '0x01', 'NaN', 'Infinity', '12.34.56', '1,000', ' 1', '3#'],
      ],
      [
        ['2000-02-29', '2028-02-29'],
        ['1900-02-29', '2028-04-31', '2028-13-01', '2028-1-01', '0000-01-01'],
      ],
      [['入库'], ['已删除', '入库 ']],
      [
        ['false', 'true'],
        ['yes', 'TRUE', '0', '1'],
      ],
    ]
    for (const [i, [ok, bad]] of data.entries()) {
      for (const cell of ok) expect(validCell(fields[i], cell)).toBe(true)
      for (const cell of bad) expect(validCell(fields[i], cell)).toBe(false)
    }
    expect(filterOps('text')).toContain('contains')
    expect(filterOps('checkbox')).not.toContain('gt')
    expect(filterOps('date')).toContain('lt')
  })
  it('combines filters with AND and distinguishes false from blank', () => {
    const s = example(),
      v = s.views[0]
    const result = () => viewRows(s, v).map((r) => r.id)
    v.filters = [
      { field: 'cost', op: 'gt', value: '1.5' },
      { field: 'name', op: 'contains', value: 'a' },
      { field: 'due', op: 'lt', value: '2028-03-01' },
    ]
    expect(result()).toEqual(['a'])
    v.filters = [{ field: 'done', op: 'eq', value: 'false' }]
    expect(result()).toEqual(['b'])
    v.filters = [{ field: 'done', op: 'notEmpty', value: '' }]
    expect(result()).toEqual(['a', 'b', 'c'])
    v.filters[0].op = 'empty'
    expect(result()).toEqual(['d'])
    v.filters = [{ field: 'cost', op: 'eq', value: '2.0' }]
    expect(result()).toEqual(['b', 'c'])
    v.filters = [{ field: 'state', op: 'neq', value: '采购' }]
    expect(result()).toEqual(['a', 'd'])
  })
  it('sorts by field type and secondary rules, keeps blanks last and leaves source order intact', () => {
    const s = example(),
      v = s.views[1]
    const result = () => viewRows(s, v).map((r) => r.id)
    expect(result()).toEqual(['b', 'c', 'a', 'd'])
    v.sorts.push({ field: 'due', direction: 'asc' })
    expect(result()).toEqual(['c', 'b', 'a', 'd'])
    v.sorts[0].direction = 'desc'
    expect(result()).toEqual(['a', 'c', 'b', 'd'])
    v.sorts = [{ field: 'name', direction: 'asc' }]
    expect(result()).toEqual(['b', 'a', 'c', 'd'])
    expect(s.rows.map((r) => r.id)).toEqual(['a', 'b', 'c', 'd'])
  })
  it('does not collapse large integers or decimal fractions during sort or filtering', () => {
    const s = example(),
      v = s.views[1]
    const tiny = '0.' + '0'.repeat(1997) + '1'
    const values = [
      '9007199254740993',
      '9007199254740992',
      '-0.000001',
      '-10.1',
      tiny,
      '+000.00',
      '0.999999999999999999999',
      '.100',
      '0.111',
    ]
    s.rows = values.map((cost, i) => ({
      id: 'r' + i,
      cells: { ...s.rows[0].cells, cost },
    }))
    expect(viewRows(s, v).map((r) => r.cells.cost)).toEqual([
      '-10.1',
      '-0.000001',
      '+000.00',
      tiny,
      '.100',
      '0.111',
      '0.999999999999999999999',
      '9007199254740992',
      '9007199254740993',
    ])
    v.filters = [{ field: 'cost', op: 'gt', value: '9007199254740992' }]
    expect(viewRows(s, v).map((r) => r.cells.cost)).toEqual([
      '9007199254740993',
    ])
  })
  it('groups only visible rows in order and includes unused select options', () => {
    const s = example(),
      v = s.views[1]
    const groups = groupRows(viewRows(s, v), s.fields[3])
    expect([...groups.keys()]).toEqual(['采购', '入库', '归档', ''])
    expect(groups.get('采购')?.map((r) => r.id)).toEqual(['b', 'c'])
    expect(groups.get('归档')).toEqual([])
    expect([...groupRows(s.rows, s.fields[4]).keys()]).toEqual([
      'false',
      'true',
      '',
    ])
  })
})

describe('exports', () => {
  it('quotes multiline cells, UTF-8 headers and only the requested rows in order', () => {
    const s = example()
    s.rows[0].cells.name = '他说"你好",\r\n下次见'
    const data = csvText(s, [s.rows[1], s.rows[0]])
    expect(data).toBe(
      '\ufeff"物品","金额","日期","状态","发放"\r\n"A2","2","2028-03-01","采购","false"\r\n"他说""你好"",\r\n下次见","10","2028-02-29","入库","true"\r\n',
    )
    expect(() => csvText(s, [{ id: 'absent', cells: {} }])).toThrow()
    expect(JSON.parse(jsonText(s))).toEqual(s)
  })
  it('neutralizes formulas in text, options and headers without rewriting safe numbers or source data', () => {
    const s = example()
    s.fields[0].name = '=1+2'
    s.fields[3].options.push('@someone')
    s.rows[0].cells.state = '@someone'
    s.rows[0].cells.cost = '-2'
    for (const name of [
      '=1+2',
      '+1',
      '-1',
      '@note',
      '\t=1',
      ' \ufeff+1',
      '＝1',
      '＠test',
    ]) {
      s.rows[0].cells.name = name
      const data = csvText(s, [s.rows[0]])
      expect(data).toContain('"\'=1+2"')
      expect(data).toContain('"\'' + name + '","-2"')
      expect(data).toContain('"\'@someone"')
      expect(JSON.parse(jsonText(s)).rows[0].cells.name).toBe(name)
    }
  })
})
