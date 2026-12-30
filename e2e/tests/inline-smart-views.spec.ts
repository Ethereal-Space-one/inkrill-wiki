import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type Page, expect, test } from '@playwright/test';
import { browserFetch, createPage, expectOk, pageByPathUrl } from '../helpers/api';
import { loginEditor, placeCaret } from '../helpers/visualEditor';
import LoginPage from '../pages/LoginPage';
import { toAppPath } from '../pages/appPath';

test.skip(
  process.env.E2E_INLINE_EDITING !== '1' || process.env.E2E_COLLABORATION !== '1',
  'Enable inline editing and collaboration',
);

// An independent v1 fixture also exercises documents imported from Markdown.
const states = ['待办', '进行中', '完成', '归档'];
const names = ['会场,"签到"\n清单', '可选方案', '签到牌 🖋️', '物料调拨', '[[资料]] 和 **样例**'];
const sheet = {
  kind: 'smartsheet',
  version: 1,
  id: 'planning',
  title: '读书会筹备',
  fields: [
    { id: 'name', name: '事项', type: 'text', options: [] },
    { id: 'cost', name: '预算', type: 'number', options: [] },
    { id: 'due', name: '日期', type: 'date', options: [] },
    { id: 'state', name: '进度', type: 'select', options: states },
    { id: 'done', name: '确认', type: 'checkbox', options: [] },
  ],
  rows: Array.from({ length: 45 }, (_, i) => {
    const n = i + 1;
    return {
      id: 'r' + n,
      cells: {
        name: n === 42 ? '=2+3' : n === 43 ? '@提醒' : (names[i] ?? '准备事项 ' + n),
        cost: n === 2 ? '-3.50' : String(n),
        due: '2027-01-08',
        state: n > 43 ? '归档' : states[i % 3],
        done: String(n % 2 === 0),
      },
    };
  }),
  views: [
    {
      id: 'overview',
      name: '筹备清单',
      kind: 'grid',
      groupBy: '',
      filters: [{ field: 'state', op: 'neq', value: '归档' }],
      sorts: [],
    },
    {
      id: 'status',
      name: '进度看板',
      kind: 'board',
      groupBy: 'state',
      filters: [{ field: 'cost', op: 'lt', value: '5' }],
      sorts: [{ field: 'cost', direction: 'desc' }],
    },
    {
      id: 'confirmed',
      name: '已确认',
      kind: 'cards',
      groupBy: '',
      filters: [
        { field: 'done', op: 'eq', value: 'true' },
        { field: 'cost', op: 'lt', value: '8' },
      ],
      sorts: [{ field: 'cost', direction: 'desc' }],
    },
  ],
  defaultView: 'overview',
};
const fence = (data: string) => ['```inkrill-smartsheet', data, '```'].join('\n');
const markdown = ['本周安排', fence(JSON.stringify(sheet)), '附注'].join('\n\n');
const smart = (page: Page) =>
  page.locator('article.page-viewer__content').getByTestId('smart-sheet');
const cardIDs = async (page: Page) =>
  smart(page)
    .getByTestId('smart-card')
    .evaluateAll((cards) => cards.map((card) => card.dataset.rowId));

async function fixture(page: Page, content = markdown) {
  await loginEditor(page);
  const slug = 'smart-' + randomUUID();
  await createPage(page, { title: '编辑部活动', slug, content });
  await page.goto(toAppPath('/' + slug));
  await expect(page.getByTestId('live-status')).toHaveAttribute('data-status', 'saved');
  const read = async () => {
    const snapshot = expectOk(
      await browserFetch<{ version: string; content: string }>(
        page,
        toAppPath(pageByPathUrl(slug)),
      ),
      'read document',
    );
    return { version: snapshot.version, content: snapshot.content };
  };
  const before = await read();
  expect(before.content).toBe(content);
  return { read, before };
}
async function shot(page: Page, name: string) {
  if (process.env.SHEET_SHOTS)
    await page.screenshot({
      path: join(process.env.SHEET_SHOTS, name + '.png'),
      animations: 'disabled',
    });
}
async function download(page: Page, format: 'csv' | 'json') {
  await smart(page).getByTestId('smart-export').click();
  const waiting = page.waitForEvent('download');
  await page.getByTestId('smart-export-' + format).click();
  const file = await waiting;
  expect(file.suggestedFilename()).toMatch(new RegExp('\\.' + format + '$'));
  return readFile(await file.path(), 'utf8');
}
async function switchView(page: Page, name: string, kind: string) {
  const tab = smart(page).getByTestId('smart-view').filter({ hasText: name });
  await tab.click();
  await expect(tab).toHaveAttribute('aria-pressed', 'true');
  await expect(smart(page)).toHaveAttribute('data-view', kind);
}
async function fits(page: Page) {
  expect(
    await smart(page).evaluate(
      (n) =>
        n.getBoundingClientRect().right <= innerWidth + 1 && n.getBoundingClientRect().left >= -1,
    ),
  ).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

test('personal sorting and paging export the entire filtered view while JSON retains all fields, rows and views', async ({
  page,
}) => {
  const { read, before } = await fixture(page);
  const preview = smart(page),
    rows = preview.getByTestId('smart-row');
  await expect(preview.getByTestId('live-edit-structured')).toBeVisible();
  await expect(rows).toHaveCount(40);
  await expect(rows.first()).toHaveAttribute('data-row-id', 'r1');
  await expect(rows.nth(4)).toContainText(names[4]);
  const next = preview.locator('.smart-pager').getByRole('button').last();
  await next.click();
  await expect(rows).toHaveCount(3);
  await expect(rows.last()).toHaveAttribute('data-row-id', 'r43');
  await expect(next).toBeDisabled();
  const budget = preview.getByTestId('smart-sort').filter({ hasText: '预算' });
  await budget.click();
  await expect(rows).toHaveCount(40);
  await expect(rows.first()).toHaveAttribute('data-row-id', 'r2');
  await budget.click();
  await expect(rows.first()).toHaveAttribute('data-row-id', 'r43');
  await next.click();
  await expect(rows).toHaveCount(3);
  await expect(rows.last()).toHaveAttribute('data-row-id', 'r2');
  const csv = await download(page, 'csv');
  const header = '\ufeff"事项","预算","日期","进度","确认"\r\n';
  // Full download expected in numeric descending order, even from page two.
  const expected = sheet.rows
    .slice(0, 43)
    .sort((a, b) => Number(b.cells.cost) - Number(a.cells.cost))
    .map(({ cells }) => {
      const name = cells.name === '=2+3' || cells.name === '@提醒' ? "'" + cells.name : cells.name;
      return (
        '"' +
        name.replaceAll('"', '""') +
        '","' +
        cells.cost +
        '","' +
        cells.due +
        '","' +
        cells.state +
        '","' +
        cells.done +
        '"\r\n'
      );
    })
    .join('');
  expect(csv).toBe(header + expected);
  const query = preview.getByTestId('smart-search');
  await query.fill('签到');
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toHaveAttribute('data-row-id', 'r3');
  expect(await download(page, 'csv')).toBe(
    header +
      '"签到牌 🖋️","3","2027-01-08","完成","false"\r\n"会场,""签到""\n清单","1","2027-01-08","待办","false"\r\n',
  );
  expect(JSON.parse(await download(page, 'json'))).toEqual(sheet);
  await query.fill('不存在的记录');
  await expect(preview.getByTestId('smart-empty')).toBeVisible();
  await switchView(page, '进度看板', 'board');
  await expect(query).toHaveValue('');
  await expect(preview.getByTestId('smart-lane')).toHaveCount(4);
  expect(await cardIDs(page)).toEqual(['r4', 'r1', 'r2', 'r3']);
  await expect(preview.getByTestId('smart-lane').last().getByTestId('smart-card')).toHaveCount(0);
  await shot(page, 'smart-board');
  await switchView(page, '已确认', 'cards');
  expect(await cardIDs(page)).toEqual(['r6', 'r4', 'r2']);
  await shot(page, 'smart-cards');
  expect(await read()).toEqual(before);
  await page.reload();
  await expect(preview).toHaveAttribute('data-view', 'grid');
  await expect(rows.first()).toHaveAttribute('data-row-id', 'r1');
  expect(await read()).toEqual(before);
});

test('a 320px reader can switch personal views and download without changing the author view or document', async ({
  page,
  browser,
}) => {
  const byBudget = structuredClone(sheet);
  byBudget.views[0].sorts = [{ field: 'cost', direction: 'desc' }];
  const { read, before } = await fixture(page, fence(JSON.stringify(byBudget)));
  const username = 'book' + randomUUID().slice(0, 8);
  const password = 'Viewer-' + randomUUID();
  const users = toAppPath('/api/users');
  const { id } = expectOk(
    await browserFetch<{ id: string }>(page, users, {
      method: 'POST',
      body: { username, password, role: 'viewer', email: username + '@example.org' },
    }),
    'create reader',
  );
  const reader = await browser.newPage({ viewport: { width: 320, height: 760 } });
  try {
    await new LoginPage(reader).loginViaApi(username, password);
    await reader.goto(page.url());
    await expect(reader.getByTestId('live-status')).toHaveAttribute('data-status', 'viewer');
    const preview = smart(reader);
    await expect(preview.getByTestId('smart-row')).toHaveCount(40);
    await expect(reader.locator('article [contenteditable=true]')).toHaveCount(0);
    await expect(reader.getByTestId('live-edit-structured')).toHaveCount(0);
    await expect(preview.getByTestId('smart-cell')).toHaveCount(0);
    await fits(reader);
    const firstRow = preview.getByTestId('smart-row').first();
    await expect(firstRow).toHaveAttribute('data-row-id', 'r43');
    await preview.getByTestId('smart-sort').filter({ hasText: '预算' }).click();
    await expect(firstRow).toHaveAttribute('data-row-id', 'r2');
    await switchView(reader, '进度看板', 'board');
    expect(await cardIDs(reader)).toEqual(['r4', 'r1', 'r2', 'r3']);
    await fits(reader);
    await switchView(reader, '已确认', 'cards');
    await fits(reader);
    await shot(reader, 'smart-reader-320');
    await preview.getByTestId('smart-search').fill('物料调拨');
    expect(await cardIDs(reader)).toEqual(['r4']);
    expect(await download(reader, 'csv')).toBe(
      '\ufeff"事项","预算","日期","进度","确认"\r\n"物料调拨","4","2027-01-08","待办","true"\r\n',
    );
    expect(JSON.parse(await download(reader, 'json'))).toEqual(byBudget);
    await expect(smart(page)).toHaveAttribute('data-view', 'grid');
    await expect(smart(page).getByTestId('smart-search')).toHaveValue('');
    await expect(smart(page).getByTestId('smart-row')).toHaveCount(40);
    await expect(smart(page).getByTestId('smart-row').first()).toHaveAttribute(
      'data-row-id',
      'r43',
    );
    expect(await read()).toEqual(before);
  } finally {
    await reader.close();
    expectOk(await browserFetch(page, users + '/' + id, { method: 'DELETE' }), 'remove reader');
  }
});

test('unrecognized and damaged smart sheets remain source-only through adjacent edits and reload', async ({
  page,
}) => {
  const original = [
    '旧资料',
    fence('{"kind":"smartsheet","version":2,"future":{"title":"请保留"}}'),
    fence('{"kind":"smartsheet","version":1,'),
    '末段',
  ].join('\n\n');
  const { read } = await fixture(page, original);
  const doc = page.locator('article .live-editor');
  const blocks = doc.locator('[data-protected-kind="smartsheet"]');
  const check = async () => {
    await expect(blocks).toHaveCount(2);
    await expect(doc.getByTestId('live-edit-structured')).toHaveCount(0);
    await expect(doc.getByTestId('live-block-source')).toHaveCount(2);
    await expect(smart(page)).toHaveCount(0);
  };
  await check();
  await placeCaret(doc.locator(':scope > p').last());
  await page.keyboard.insertText('补充');
  await page.keyboard.press('ControlOrMeta+s');
  await expect.poll(async () => (await read()).content).toBe(original + '补充');
  await page.reload();
  await check();
  expect((await read()).content).toBe(original + '补充');
});
