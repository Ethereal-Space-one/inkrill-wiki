import { describe, it, expect } from 'vitest'
import { isValidSheet, writeSheet, type Sheet } from './model'
import { mergeSheets, planSheetMerge } from './merge'
import {
  mergeParagraphs,
  planMerge,
  sameMergeProtectedBlocks,
} from '../collaboration/merge'

function sheet(change?: (s: Sheet) => void): Sheet {
  const s: Sheet = {
    kind: 'smartsheet',
    version: 1,
    id: 'library',
    title: '图书馆',
    fields: [
      { id: 'name', name: '名称', type: 'text', options: [] },
      { id: 'count', name: '库存', type: 'number', options: [] },
    ],
    rows: [
      { id: 'first', cells: { name: '相同', count: '1' } },
      { id: 'second', cells: { name: '相同', count: '1' } },
    ],
    views: [
      {
        id: 'main',
        name: '图书',
        kind: 'grid',
        groupBy: '',
        filters: [],
        sorts: [],
      },
    ],
    defaultView: 'main',
  }
  change?.(s)
  expect(isValidSheet(s)).toBe(true)
  return s
}
const base = sheet()
function both(a: Sheet, b: Sheet, expected: Sheet | null) {
  expect(mergeSheets(base, a, b)).toEqual(expected)
  expect(mergeSheets(base, b, a)).toEqual(expected)
}
function removeCount(s: Sheet) {
  s.fields.pop()
  for (const row of s.rows) delete row.cells.count
}
function changeCount(s: Sheet) {
  s.rows[0].cells.count = '2'
}
function addTime(s: Sheet) {
  s.fields.push({ id: 'time', name: '归还日', type: 'date', options: [] })
  for (const row of s.rows) row.cells.time = '2027-01-01'
}

describe('smart sheet records', () => {
  it('matches repeated labels by ID even when fields and rows move', () => {
    const reorder = (s: Sheet) => {
      s.rows.reverse()
      s.fields.reverse()
      s.rows[1].cells.name = '新书'
    }
    both(
      sheet(reorder),
      sheet(changeCount),
      sheet((s) => {
        changeCount(s)
        reorder(s)
      }),
    )
  })
  it('combines parallel row insertions at the same and different positions in either order', () => {
    const apple = { id: 'apple', cells: { name: '🍎', count: '6' } }
    const pear = { id: 'pear', cells: { name: '🍐', count: '2' } }
    const grape = { id: 'grape', cells: { name: '🍇', count: '5' } }
    both(
      sheet((s) => s.rows.splice(1, 0, pear)),
      sheet((s) => {
        s.rows.unshift(grape)
        s.rows.splice(2, 0, apple)
      }),
      sheet((s) => {
        s.rows.unshift(grape)
        s.rows.splice(2, 0, apple, pear)
      }),
    )
  })
  it('keeps a new field, a new row, sorting and unchanged values without inventing defaults', () => {
    const add = (s: Sheet) => {
      s.rows.push({ id: 'third', cells: { name: '延伸阅读', count: '3' } })
      s.views[0].sorts = [{ field: 'count', direction: 'desc' }]
    }
    both(
      sheet(addTime),
      sheet(add),
      sheet((s) => {
        addTime(s)
        add(s)
        s.rows[2].cells.time = ''
      }),
    )
  })
  it('keeps edits outside a deleted column or deleted record', () => {
    const rename = (s: Sheet) => {
      s.rows[0].cells.name = '词典'
    }
    both(
      sheet(removeCount),
      sheet(rename),
      sheet((s) => {
        removeCount(s)
        rename(s)
      }),
    )
    both(
      sheet((s) => s.rows.pop()),
      sheet(rename),
      sheet((s) => {
        s.rows.pop()
        rename(s)
      }),
    )
  })
  it('resolves individual collisions without losing peer edits, even after a reorder', () => {
    const first = sheet((s) => {
      s.rows[0].cells.name = '甲'
      s.rows[0].cells.count = '2'
      s.rows[1].cells.count = '9'
      s.rows.reverse()
    })
    const second = sheet((s) => {
      s.rows[0].cells.count = '3'
      s.rows[1].cells.count = '5'
      s.rows[1].cells.name = '乙'
    })
    const plan = planSheetMerge(base, first, second)!
    expect(plan.differences).toEqual([
      { cell: { row: 2, column: 2 }, original: '1', local: '9', remote: '5' },
      { cell: { row: 3, column: 2 }, original: '1', local: '2', remote: '3' },
    ])
    expect(plan.resolve(['local'])).toBeNull()
    const result = plan.resolve(['remote', 'local'])!
    expect(result.rows.map((x) => x.cells)).toEqual([
      { name: '乙', count: '5' },
      { name: '甲', count: '2' },
    ])
    expect(
      plan.resolve(['local', 'remote'])!.rows.map((x) => x.cells.count),
    ).toEqual(['9', '3'])
    expect(result.rows.map((x) => x.cells.count)).toEqual(['5', '2'])
    expect(first.rows[0].cells.name).toBe('相同')
  })
  it('requires a deliberate sheet choice on deletion vs edit or incompatible structures', () => {
    for (const [a, b] of [
      [sheet((s) => s.rows.shift()), sheet(changeCount)],
      [sheet(removeCount), sheet(changeCount)],
      [
        sheet(removeCount),
        sheet((s) =>
          s.rows.push({ id: 'third', cells: { name: '词典', count: '5' } }),
        ),
      ],
      [
        sheet((s) => {
          s.fields[1].type = 'text'
        }),
        sheet(changeCount),
      ],
      [
        sheet(removeCount),
        sheet((s) =>
          s.views[0].filters.push({ field: 'count', op: 'gt', value: '0' }),
        ),
      ],
      [
        sheet((s) =>
          s.rows.push({ id: 'same', cells: { name: '甲', count: '' } }),
        ),
        sheet((s) =>
          s.rows.push({ id: 'same', cells: { name: '乙', count: '' } }),
        ),
      ],
      [
        sheet((s) => {
          s.title = '甲'
        }),
        sheet((s) => {
          s.title = '乙'
        }),
      ],
    ]) {
      both(a, b, null)
      const plan = planSheetMerge(base, a, b)!
      expect(plan.differences).toHaveLength(1)
      expect(plan.differences[0].cell).toBeUndefined()
      expect(plan.resolve(['local'])).toEqual(a)
      expect(plan.resolve(['remote'])).toEqual(b)
    }
  })
  it('requires rechecking shared edits before a subsequent peer update', () => {
    const left = sheet((s) => {
      changeCount(s)
      s.rows[0].cells.name = '书'
    })
    const right = sheet((s) => {
      changeCount(s)
      s.rows[1].cells.name = '杂志'
    })
    expect(planSheetMerge(base, left, right)?.sharedEdit).toBe(true)
  })
  it('rejects a different ID, orphaned cells or a missing field even when identical on both branches', () => {
    expect(planSheetMerge(base, base, { ...base, id: 'another' })).toBeNull()
    const missing = sheet()
    delete missing.rows[0].cells.name
    expect(planSheetMerge(base, missing, missing)).toBeNull()
    const stray = sheet()
    stray.rows[1].cells.extra = 'lost'
    expect(planSheetMerge(base, stray, base)).toBeNull()
  })
})
const source = (s: Sheet) => writeSheet(s)!
const mixed = (s: Sheet, head = '引文', tail = '后记') =>
  [head, source(s), '~~~mermaid\nA-->B\n~~~', tail]
    .join('\n\n')
    .replaceAll('\n', '\r\n') + '\r\n'

describe('smart sheet in Markdown merge plan', () => {
  it.each([
    ':::inkrill-video\n[演示](/assets/p/clip.webm)\n:::',
    ':::inkrill-carousel\n![一](/assets/p/photo.png)\n\n![二](/assets/p/b.png)\n:::',
    ':::inkrill-columns 2\n\n![一](/assets/p/photo.png)\n\n<!-- inkrill:card -->\n\n文字\n\n:::',
  ])(
    'keeps media references intact through a merge and refuses automatic rewrites of %s',
    (media) => {
      const doc = (s: Sheet, tail: string) =>
        [source(s), media, tail].join('\n\n')
      const before = doc(base, '原文')
      const local = doc(sheet(changeCount), '原文')
      const remote = doc(base, '更新')
      expect(mergeParagraphs(before, local, remote)).toBe(
        doc(sheet(changeCount), '更新'),
      )
      expect(
        planMerge(before, local, remote.replace('/assets/p/', '/assets/q/')),
      ).toBeNull()
    },
  )
  it('merges a sheet edit alongside unrelated paragraphs and exact protected CRLF blocks', () => {
    const a = sheet(changeCount),
      b = sheet((s) => {
        s.rows[1].cells.name = '书架'
      })
    const both = sheet((s) => {
      changeCount(s)
      s.rows[1].cells.name = '书架'
    })
    expect(
      mergeParagraphs(
        mixed(base),
        mixed(a, '前言'),
        mixed(b, undefined, '附录'),
      ),
    ).toBe(mixed(both, '前言', '附录'))
    expect(mergeParagraphs(mixed(base), mixed(a), mixed(base, '前言'))).toBe(
      mixed(a, '前言'),
    )
    expect(sameMergeProtectedBlocks(mixed(a), mixed(both))).toBe(true)
    expect(
      planMerge(mixed(base), mixed(a), mixed(b).replace('A-->B', 'A-->C')),
    ).toBeNull()
  })
  it('accounts for earlier decisions and highlights only the selected repeated and escaped value', () => {
    const repeated = '书"名\n单'
    const left = sheet((s) => {
      s.rows[0].cells.name = repeated
      s.rows[1].cells.name = repeated
      s.rows[1].cells.count = '7'
    })
    const right = sheet((s) => {
      s.rows[1].cells.name = '另一个值'
      s.rows[0].cells.count = '5'
    })
    const plan = planMerge(mixed(base), mixed(left, '甲'), mixed(right, '乙'))!
    expect(plan.differences.map((d) => d.cell)).toEqual([
      undefined,
      { row: 3, column: 1 },
    ])
    expect(plan.resolve(['local'])).toBeNull()
    const preview = plan.preview(['remote', 'local'], 1)!
    const value = JSON.stringify(repeated).slice(1, -1)
    expect(preview.text.slice(preview.from, preview.to)).toBe(value)
    expect(preview.from).toBe(preview.text.lastIndexOf(value))
    expect(preview.text).toBe(
      mixed(
        sheet((s) => {
          s.rows[0].cells.name = repeated
          s.rows[1].cells.name = repeated
          s.rows[1].cells.count = '7'
          s.rows[0].cells.count = '5'
        }),
        '乙',
      ),
    )
  })
  it('does not treat damaged or duplicated IDs, replacements or missing blocks as a field edit', () => {
    const before = source(base)
    const changed = source(sheet(changeCount))
    const duplicate = before + '\n\n' + changed
    expect(
      sameMergeProtectedBlocks(
        before,
        before.replace('"version":1', '"version":2'),
      ),
    ).toBe(false)
    expect(
      sameMergeProtectedBlocks(before, source({ ...base, id: 'unknown' })),
    ).toBe(false)
    expect(sameMergeProtectedBlocks(before, 'plain')).toBe(false)
    expect(
      sameMergeProtectedBlocks(duplicate, changed + '\n\n' + changed),
    ).toBe(false)
    expect(sameMergeProtectedBlocks(duplicate, before + '\n\n' + before)).toBe(
      false,
    )
    expect(sameMergeProtectedBlocks(duplicate, duplicate)).toBe(true)
  })
})
