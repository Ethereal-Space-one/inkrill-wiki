import { randomUUID } from 'node:crypto';
import { type Locator, type Page, expect, test } from '@playwright/test';
import { browserFetch, createPage, expectOk, pageByPathUrl } from '../helpers/api';
import { loginEditor, openLineMenu, placeCaret } from '../helpers/visualEditor';
import { toAppPath } from '../pages/appPath';
import LoginPage from '../pages/LoginPage';

test.skip(
  process.env.E2E_INLINE_EDITING !== '1' || process.env.E2E_COLLABORATION !== '1',
  'Enable inline editing and collaboration',
);

const original = '开场\n\n议题\n\n尾声';
const source = (cols: number, cards: string[]) =>
  ':::inkrill-columns ' + cols + '\n\n' + cards.join('\n\n<!-- inkrill:card -->\n\n') + '\n\n:::';
const article = (cols: number, cards: string[]) =>
  original.replace('议题', () => '议题\n\n' + source(cols, cards));

async function fixture(page: Page, content = original) {
  await loginEditor(page);
  const slug = 'columns-' + randomUUID();
  await createPage(page, { title: '讨论', slug, content });
  await page.goto(toAppPath('/' + slug));
  const doc = page.locator('article .live-editor');
  const ready = async () => {
    await expect(doc).toHaveAttribute('contenteditable', 'true');
    await expect(page.getByTestId('live-status')).toHaveAttribute('data-status', 'saved');
  };
  await ready();
  const read = async () =>
    expectOk(await browserFetch<{ content: string }>(page, pageByPathUrl(slug)), 'read').content;
  const save = async (expected: string) => {
    await page.keyboard.press('ControlOrMeta+s');
    await expect.poll(read).toBe(expected);
    await ready();
  };
  const reopen = async () => {
    await page.reload();
    await ready();
  };
  const dialog = page.getByTestId('columns-dialog');
  const body = dialog.getByTestId('columns-body');
  const cards = doc.getByTestId('columns-card');
  const block = doc.locator('[data-protected-kind="special"]');
  const edit = async () => {
    await block.hover();
    await block.getByTestId('live-edit-structured').click();
    await expect(dialog).toBeVisible();
  };
  const add = async () => {
    await placeCaret(doc.locator(':scope > p').first());
    const menu = await openLineMenu(page, doc.locator(':scope > p').nth(1));
    await menu.getByTestId('live-insert-columns').click();
    await expect(dialog).toBeVisible();
  };
  return { doc, dialog, body, cards, block, add, edit, read, save, reopen };
}

async function positions(cards: Locator) {
  return cards.evaluateAll((nodes) =>
    nodes.map((el) => {
      const { x, y } = el.getBoundingClientRect();
      return { x, y };
    }),
  );
}

test('column cards keep every Markdown body through layout changes, moves, deletion, undo, and reopening', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { doc, dialog, body, cards, block, add, edit, read, save, reopen } = await fixture(page);
  await add();
  await body.first().fill('取消');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  expect(await read()).toBe(original);
  await add();
  const content = ['**书目**', '记录', '建议'];
  await body.first().fill(content[0]);
  await body.nth(1).fill(content[1]);
  await dialog.getByTestId('columns-layout-3').click();
  await body.nth(2).fill(content[2]);
  await dialog.getByTestId('columns-apply').click();
  await expect(dialog).toBeHidden();
  await expect(cards).toHaveText(['书目', '记录', '建议']);
  await expect(cards.first().locator('strong')).toHaveText('书目');
  const inserted = article(3, content);
  await save(inserted);
  const three = await positions(cards);
  expect(three[0].y).toBe(three[2].y);
  expect(three[0].x).toBeLessThan(three[1].x);
  expect(three[1].x).toBeLessThan(three[2].x);
  await placeCaret(doc.locator(':scope > p').last());
  await page.keyboard.press('ControlOrMeta+z');
  await save(original);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await save(inserted);
  await reopen();
  await edit();
  await dialog.getByTestId('columns-layout-2').click();
  await expect(body).toHaveCount(3);
  await dialog.getByTestId('columns-previous').nth(1).click();
  await dialog.getByTestId('columns-add').click();
  await body.last().fill('下次讨论');
  await dialog.getByTestId('columns-remove').nth(2).click();
  await dialog.getByTestId('columns-confirm-delete').click();
  await expect(body).toHaveCount(3);
  expect(await read()).toBe(inserted);
  await dialog.getByTestId('columns-apply').click();
  const changed = article(2, ['记录', '**书目**', '下次讨论']);
  await save(changed);
  await reopen();
  await expect(cards).toHaveText(['记录', '书目', '下次讨论']);
  const two = await positions(cards);
  expect(two[0].y).toBe(two[1].y);
  expect(two[0].y).toBeLessThan(two[2].y);
  expect(two[0].x).toBe(two[2].x);
  await edit();
  await dialog.getByTestId('columns-delete').click();
  await expect(block).toHaveCount(1);
  await dialog.getByTestId('columns-confirm-delete').click();
  await save(original);
  await expect(block).toHaveCount(0);
  await placeCaret(doc.locator(':scope > p').last());
  await page.keyboard.press('ControlOrMeta+z');
  await save(changed);
});

test('columns stack in reading order in the narrow editor and preview without changing the source', async ({
  page,
}) => {
  const content = article(3, ['甲', '乙', '丙']);
  const { cards, edit, dialog, read } = await fixture(page, content);
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 645 });
    await expect(cards).toHaveText(['甲', '乙', '丙']);
    const stacked = await positions(cards);
    expect(stacked[0].x).toBe(stacked[2].x);
    expect(stacked[0].y).toBeLessThan(stacked[1].y);
    expect(stacked[1].y).toBeLessThan(stacked[2].y);
    await edit();
    await expect.poll(() => dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await dialog.getByTestId('columns-cancel').click();
    await page.getByTestId('toolbar-overflow-button').click();
    await page.getByTestId('live-preview-menu-item').click();
    const preview = page.getByTestId('live-preview').getByTestId('columns-card');
    await expect(preview).toHaveText(['甲', '乙', '丙']);
    const order = await positions(preview);
    expect(order[0].y).toBeLessThan(order[1].y);
    expect(order[1].y).toBeLessThan(order[2].y);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
    await page.keyboard.press('Escape');
  }
  expect(await read()).toBe(content);
});

test('a legacy card with protected content remains source-only and survives adjacent edits', async ({
  page,
}) => {
  const content = article(2, ['资料', '$$\nx^2\n$$']);
  const { doc, block, save, read, reopen } = await fixture(page, content);
  await expect(block).toHaveCount(1);
  await block.hover();
  await expect(block.getByTestId('live-edit-structured')).toHaveCount(0);
  await expect(block.getByTestId('live-block-source')).toBeVisible();
  await placeCaret(doc.locator(':scope > p').last());
  await page.keyboard.insertText('补充');
  await save(content + '补充');
  await reopen();
  expect(await read()).toBe(content + '补充');
  await expect(block.getByTestId('live-edit-structured')).toHaveCount(0);
});

test('a short phone viewport keeps all card controls reachable and cannot submit a pending removal on Enter', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 310 });
  const content = article(2, ['书目', '时间', '地点']);
  const { edit, dialog, body, read } = await fixture(page, content);
  await edit();
  await expect
    .poll(() =>
      dialog.evaluate((el) => {
        const box = el.getBoundingClientRect();
        return box.top >= 0 && box.bottom <= innerHeight && el.scrollWidth <= el.clientWidth;
      }),
    )
    .toBe(true);
  await dialog.getByTestId('columns-remove').first().click();
  await expect(dialog.getByRole('alert')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(body).toHaveCount(3);
  await dialog.getByTestId('columns-cancel').click();
  await dialog.getByTestId('columns-delete').click();
  await expect(dialog.getByRole('alert')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  expect(await read()).toBe(content);
});

test('card headings stay out of the document outline for both writer and reader', async ({
  page,
  browser,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const content = [
    '## 计划',
    source(2, ['## 计划', '## 卡片内部']),
    '## 计划',
    '## 时间',
    '## 地点',
    '## 附录',
  ].join('\n\n');
  const { read } = await fixture(page, content);
  const username = 'columns' + randomUUID().slice(0, 8);
  const password = 'Viewer-' + randomUUID();
  const users = toAppPath('/api/users');
  const { id } = expectOk(
    await browserFetch<{ id: string }>(page, users, {
      method: 'POST',
      body: { username, password, role: 'viewer', email: username + '@example.org' },
    }),
    'new viewer',
  );
  const reader = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  try {
    await new LoginPage(reader).loginViaApi(username, password);
    await reader.goto(page.url());
    await expect(reader.getByTestId('live-status')).toHaveAttribute('data-status', 'viewer');
    await expect(reader.getByTestId('live-edit-structured')).toHaveCount(0);
    for (const tab of [page, reader]) {
      const cards = tab.getByTestId('columns-card');
      await expect(cards.locator('h2')).toHaveText(['计划', '卡片内部']);
      await expect(cards.locator('[id]')).toHaveCount(0);
      const entries = tab.getByTestId('toc-side-panel-list').locator('[data-testid^="toc-entry-"]');
      await expect(entries).toHaveText(['计划', '计划', '时间', '地点', '附录']);
      await entries.nth(1).click();
      await expect(tab).toHaveURL((url) => decodeURIComponent(url.hash) === '#计划-1');
      await expect(tab.locator('article h2[id]').nth(1)).toHaveAttribute('id', '计划-1');
    }
    expect(await read()).toBe(content);
  } finally {
    await reader.close();
    expectOk(await browserFetch(page, users + '/' + id, { method: 'DELETE' }), 'remove viewer');
  }
});

test('a nested formula cannot enter a card, and a peer update invalidates the open form', async ({
  page,
}) => {
  const { add, body, dialog, read, block } = await fixture(page);
  const peer = await page.context().newPage();
  try {
    await peer.goto(page.url());
    const other = peer.locator('article .live-editor');
    await expect(other).toHaveAttribute('contenteditable', 'true');
    await add();
    await body.first().fill('$$\nx^2\n$$');
    await body.last().fill('乙');
    await dialog.getByTestId('columns-apply').click();
    await expect(dialog.getByRole('alert')).toBeVisible();
    expect(await read()).toBe(original);
    await body.first().fill('甲');
    await placeCaret(other.locator(':scope > p').last());
    await peer.keyboard.insertText('修改');
    await peer.keyboard.press('ControlOrMeta+s');
    await expect.poll(read).toBe(original + '修改');
    await expect(page.locator('article .live-editor > p').last()).toHaveText('尾声修改');
    if (await dialog.isVisible()) {
      await dialog.getByTestId('columns-apply').click();
      await expect(dialog.getByRole('alert')).toBeVisible();
      await page.keyboard.press('Escape');
    }
    await expect(block).toHaveCount(0);
    expect(await read()).toBe(original + '修改');
  } finally {
    await peer.close();
  }
});
