import { expect, it } from 'vitest'

import { mergeParagraphs, planMerge } from './merge'

it.each([
  ['1块毛巾', '2块毛巾', '1块毛毯', '2块毛毯'],
  [
    '库存 24 件，已发 12 件',
    '库存 28 件，已发 12 件',
    '库存 24 件，已发 15 件',
    '库存 28 件，已发 15 件',
  ],
  [
    '甲区库存：48',
    '初盘：甲区库存：48',
    '甲区库存：48 件',
    '初盘：甲区库存：48 件',
  ],
  ['甲区库存：48', '乙区库存：48', '甲区库存：62', '乙区库存：62'],
  [
    '核对甲区库存，待出库',
    '甲区库存，待出库',
    '核对甲区库存，已出库',
    '甲区库存，已出库',
  ],
  [
    'Start middle end',
    'Start here middle end',
    'Start middle done',
    'Start here middle done',
  ],
])(
  'combines independent edits in %s in either order, preserving its Markdown surroundings',
  (source, mine, theirs, merged) => {
    const wrap = (s: string) => '## 记录\r\n\r\n' + s + '\r\n\r\n---\r\n'
    expect(mergeParagraphs(wrap(source), wrap(mine), wrap(theirs))).toBe(
      wrap(merged),
    )
    expect(mergeParagraphs(wrap(source), wrap(theirs), wrap(mine))).toBe(
      wrap(merged),
    )
  },
)

it.each([
  ['库存', '库存 甲', '库存 乙'],
  ['甲区库存', '甲库', '甲区存'],
  ['重复复核库存', '重复核库存', '重复复核库存完成'],
  ['库存 480', '库存 180', '库存 489'],
  ['金额 48.90 元', '金额 18.90 元', '金额 48.99 元'],
  ['金额 1万2千元', '金额 3万2千元', '金额 1万8千元'],
  ['总计 壹佰贰拾', '总计 叁佰贰拾', '总计 壹佰捌拾'],
  ['总计 1块5毛', '总计 2块5毛', '总计 1块8毛'],
  ["Total 1'000", "Total 2'000", "Total 1'500"],
  ['总计 一百二十', '总计 三百二十', '总计 一百八十'],
  ['总计 1e3', '总计 2e3', '总计 1e4'],
  ['48', '148', '489'],
  ['甲 **库存** 乙', '一 **库存** 乙', '甲 **库存** 二'],
  ['甲 [库存](/p) 乙', '一 [库存](/p) 乙', '甲 [库存](/p) 二'],
  ['姓名和备注', '**姓名和备注', '姓名和备注**'],
  ['甲区\n库存', '乙区\n库存', '甲区\n库存完成'],
  ['甲e\u0301备注', '乙e\u0301备注', '甲e\u0301记录'],
  ['甲👨‍👩‍👧备注', '乙👨‍👩‍👧备注', '甲👨‍👩‍👧记录'],
])(
  'leaves ambiguous text, numbers and rich content for review in %s',
  (source, mine, theirs) => {
    const plan = planMerge(source, mine, theirs)
    expect(plan?.resolve([])).toBeNull()
    expect(plan?.resolve(['local'])).toBe(mine)
    expect(plan?.resolve(['remote'])).toBe(theirs)
  },
)

it('keeps a same-paragraph merge when resolving a competing block', () => {
  const plan = planMerge(
    '甲区库存：48\n\n备注',
    '初盘：甲区库存：48\n\n备注甲',
    '甲区库存：48 件\n\n备注乙',
  )
  expect(plan?.differences.map((item) => item.block)).toEqual([2])
  expect(plan?.resolve(['local'])).toBe('初盘：甲区库存：48 件\n\n备注甲')
  expect(plan?.resolve(['remote'])).toBe('初盘：甲区库存：48 件\n\n备注乙')
})

const table =
  '| Item | Stock | Date |\n| --- | --- | --- |\n| Tea | 48 | 12/16 |\n| Coffee | 80 | 12/17 |'
it('merges independent width and cell changes but surfaces competing layouts', () => {
  const marker = '\n<!-- leafwiki:table-widths=121,180,125 -->'
  const resized = table + marker
  const edited = table.replace('48', '24')
  expect(mergeParagraphs(table, resized, edited)).toBe(edited + marker)
  expect(mergeParagraphs(table, edited, resized)).toBe(edited + marker)
  expect(mergeParagraphs(resized, table, edited + marker)).toBe(edited)
  expect(
    mergeParagraphs(table, resized, edited + marker.replace('121', '144')),
  ).toBeNull()
})
it('combines separate rows and columns, including escaped delimiters', () => {
  const base = table.replace('Tea', 'Green \\| Tea')
  expect(
    mergeParagraphs(
      base,
      base.replace('48', '12'),
      base.replace('12/16', '01/01').replace('80', '3'),
    ),
  ).toBe(base.replace('48', '12').replace('12/16', '01/01').replace('80', '3'))
})
it('asks per cell and keeps all non-conflicting changes', () => {
  const plan = planMerge(
    table,
    table.replace('48', '24').replace('12/16', '12/22').replace('80', '33'),
    table
      .replace('48', '12')
      .replace('12/16', '12/20')
      .replace('12/17', '01/02'),
  )
  expect(plan?.differences.map((d) => d.cell)).toEqual([
    { row: 2, column: 2 },
    { row: 2, column: 3 },
  ])
  expect(plan?.resolve(['remote'])).toBeNull()
  expect(plan?.resolve(['local', 'remote'])).toBe(
    table
      .replace('48', '24')
      .replace('12/16', '12/20')
      .replace('12/17', '01/02')
      .replace('80', '33'),
  )
})
it('does not put a price into a renamed row or changed column', () => {
  for (const edit of [
    table.replace('Tea', 'Rice'),
    table.replace('Stock', 'Price'),
    table.replace(' | Stock', ' | New | Stock'),
  ]) {
    expect(mergeParagraphs(table, edit, table.replace('48', '9'))).toBeNull()
  }
})
it('merges independent changes to the number of blocks in either order', () => {
  const a = 'A\n\nB\n\nC\n\nD'
  const b = 'A\n\nA2\n\nB\n\nC\n\nD'
  const c = 'A\n\nB\n\nD'
  expect(mergeParagraphs(a, b, c)).toBe('A\n\nA2\n\nB\n\nD')
  expect(mergeParagraphs(a, c, b)).toBe('A\n\nA2\n\nB\n\nD')
})
it('detects delete versus edit, overlapping insertions and ambiguous moves', () => {
  const a = 'A\n\nB\n\nC'
  expect(mergeParagraphs(a, 'A\n\nC', 'A\n\nD\n\nC')).toBeNull()
  expect(mergeParagraphs(a, 'A\n\nX\n\nB\n\nC', 'A\n\nY\n\nB\n\nC')).toBeNull()
  expect(mergeParagraphs(a, 'A\n\nC\n\nB', 'A\n\nB\n\nD')).toBeNull()
  expect(mergeParagraphs('A\n\nB\n\nB', 'A\n\nB', 'A\n\nB\n\nD')).toBeNull()
})
it('keeps multiline code, a list or a quote together even with internal blank lines', () => {
  for (const source of [
    '~~~js\nfoo()\n\nbar()\n~~~',
    '- foo\n\n- bar',
    '> foo\n>\n> bar',
  ]) {
    expect(
      mergeParagraphs(
        source,
        source.replace('foo', 'a'),
        source.replace('bar', 'b'),
      ),
    ).toBeNull()
  }
})
it('preserves untouched sources including CRLF, trailing breaks and reference blocks', () => {
  const base = 'First\r\n\r\n~~~mermaid\r\nA-->B\r\n~~~\r\n\r\nLast\r\n'
  expect(
    mergeParagraphs(
      base,
      base.replace('First', '一'),
      base.replace('Last', '二'),
    ),
  ).toBe(base.replace('First', '一').replace('Last', '二'))
  expect(
    planMerge(base, base.replace('A-->B', 'B-->A'), base.replace('Last', '二')),
  ).toBeNull()
})
it('does not use a choice for one location to resolve another', () => {
  const base = 'Fee 48.90\n\nOn 2026-12-16\n\nStatus'
  const plan = planMerge(
    base,
    base.replace('48', '12').replace('16', '18'),
    base.replace('48', '24').replace('16', '19').replace('Status', 'Ready'),
  )
  expect(plan?.differences).toHaveLength(2)
  expect(plan?.resolve(['remote', 'local'])).toBe(
    'Fee 24.90\n\nOn 2026-12-18\n\nReady',
  )
})
it('bounds ambiguous large diffs instead of allocating an unbounded matrix', () => {
  const pages = (prefix: string) =>
    Array.from({ length: 600 }, (_, i) => prefix + i).join('\n\n')
  expect(planMerge(pages('first'), pages('second'), pages('third'))).toBeNull()
})

it('never assigns a value to an ambiguous record after a sort', () => {
  const a =
    '| ID | Color | Qty |\n| --- | --- | --- |\n| A | Red | 5 |\n| A | Blue | 5 |'
  for (const base of [a, a.replaceAll('| A |', '|  |')]) {
    const sorted = base
      .replace('Red', 'tmp')
      .replace('Blue', 'Red')
      .replace('tmp', 'Blue')
    expect(
      mergeParagraphs(base, sorted, base.replace('Red | 5', 'Red | 10')),
    ).toBeNull()
  }
})

it('guards a deletion masked by a new paragraph even at equal block counts', () => {
  const a = 'Intro\n\nPrice 48\n\nPrice 48\n\nEnd'
  expect(
    mergeParagraphs(
      a,
      'Intro\n\nPrice 48\n\nAdded\n\nEnd',
      a.replace('48', '12'),
    ),
  ).toBeNull()
})

it('tracks the selected block after a multiline insertion with CRLF gaps', () => {
  const original = '初审周二\r\n\r\n备注\r\n\r\n交付周五'
  const plan = planMerge(
    original,
    '初审周一\r\n\r\n新增说明\r\n\r\n备注\r\n\r\n交付周六',
    '初审周三\r\n\r\n备注\r\n\r\n交付周四',
  )!
  expect(plan.preview(['remote'], 0)).toBeNull()
  const last = plan.preview(['local', 'local'], 1)!
  expect(last.text).toBe('初审周一\r\n\r\n新增说明\r\n\r\n备注\r\n\r\n交付周六')
  expect(last.text).toBe(plan.resolve(['local', 'local']))
  expect(last.text.slice(last.from, last.to)).toBe('交付周六')
  expect(last.to).toBe(last.text.length)
  const first = plan.preview(['local', 'remote'], 0)!
  expect(first.text.slice(first.from, first.to)).toBe(
    '初审周一\r\n\r\n新增说明',
  )
})

it('marks the precise table cell even if values repeat and earlier columns change length', () => {
  const plan = planMerge(
    table,
    table.replace('48', '121').replace('12/16', '5000'),
    table.replace('48', '19').replace('12/16', '121'),
  )!
  const { text, from, to } = plan.preview(['local', 'remote'], 1)!
  expect(text.slice(from, to)).toBe('121')
  expect(from).toBe(text.lastIndexOf('121'))
  expect(text).toBe(plan.resolve(['local', 'remote']))
})

it('keeps a zero-width preview anchor at the deletion without inserting any text', () => {
  const plan = planMerge('A\n\nB\n\nC', 'A\n\nC', 'A\n\nD\n\nC')!
  expect(plan.preview(['local'], 0)).toEqual({ text: 'A\n\nC', from: 1, to: 1 })
})
