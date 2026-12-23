import { expect, it } from 'vitest'

import { mergeParagraphs, planMerge } from './merge'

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
