import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type Page, expect, test } from '@playwright/test';
import { browserFetch, createPage, expectOk, pageByPathUrl } from '../helpers/api';
import { loginEditor, openLineMenu, placeCaret } from '../helpers/visualEditor';
import { toAppPath } from '../pages/appPath';

test.skip(
  process.env.E2E_INLINE_EDITING !== '1' || process.env.E2E_COLLABORATION !== '1',
  'Enable inline editing and collaboration',
);

const original = '开场\n\n议题\n\n尾声';
async function fixture(page: Page, content = original) {
  await loginEditor(page);
  const slug = 'sheet-' + randomUUID();
  await createPage(page, { title: '发布会安排', slug, content });
  await page.goto(toAppPath('/' + slug));
  const doc = page.locator('article .live-editor');
  const ready = async () => {
    await expect(doc).toHaveAttribute('contenteditable', 'true');
    await expect(page.getByTestId('live-status')).toHaveAttribute('data-status', 'saved');
  };
  await ready();
  const read = async () =>
    expectOk(await browserFetch<{ content: string }>(page, pageByPathUrl(slug)), 'read').content;
  const dialog = page.getByTestId('sheet-dialog');
  const tool = (id: string) => dialog.getByTestId('sheet-' + id);
  const cell = (r: number, c: number) => tool('row').nth(r).getByTestId('sheet-cell').nth(c);
  const sheet = doc.getByTestId('smart-sheet');
  const add = async () => {
    await placeCaret(doc.locator(':scope > p').first());
    const menu = await openLineMenu(page, doc.locator(':scope > p').nth(1));
    await menu.getByTestId('live-insert-smartsheet').click();
    await expect(dialog).toBeVisible();
  };
  const apply = async (action = 'save') => {
    await tool(action).click();
    await expect(dialog).toBeHidden();
    await page.keyboard.press('ControlOrMeta+s');
    await ready();
  };
  return { doc, dialog, tool, cell, sheet, add, read, apply, ready };
}

async function shot(page: Page, name: string) {
  if (process.env.SHEET_SHOTS)
    await page.screenshot({
      path: join(process.env.SHEET_SHOTS, 'sheet-' + name + '.png'),
      animations: 'disabled',
    });
}

test('creates typed rows from the line menu, persists an ordered filter and edits the actual sorted row', async ({
  page,
}) => {
  const { tool, cell, sheet, add, read, apply, ready } = await fixture(page);
  await add();
  await tool('title').fill('筹备清单');
  await cell(0, 0).fill('设计海报');
  await cell(0, 1).selectOption({ index: 2 });
  await cell(0, 2).fill('2027-01-08');
  await cell(0, 3).fill('2.5h');
  await expect(tool('save')).toBeDisabled();
  await cell(0, 3).fill('2.5');
  await cell(0, 4).click();
  await tool('add-row').click();
  await cell(1, 0).fill('布置会场');
  await cell(1, 3).fill('10');
  await tool('add-row').click();
  await cell(2, 0).fill('机动时间');
  await cell(2, 3).fill('-1.25');
  await shot(page, 'rows');
  await tool('tab-fields').click();
  await tool('field-name').nth(3).fill('预计工时');
  await tool('option').nth(1).fill('筹备中');
  await tool('add-field').click();
  await tool('field-name').last().fill('负责人');
  await shot(page, 'fields');
  await tool('tab-views').click();
  await tool('add-view').click();
  await tool('view-name').fill('工时排行');
  await tool('view-kind').selectOption('grid');
  await tool('default-view').check();
  await tool('add-filter').click();
  await tool('filter-field').selectOption({ label: '预计工时' });
  await tool('filter-op').selectOption('gt');
  await tool('filter-value').fill('0');
  await tool('add-sort').click();
  await tool('sort-field').selectOption({ label: '预计工时' });
  await tool('sort-direction').selectOption('desc');
  await shot(page, 'views');
  await apply();
  await expect.poll(read).toContain('筹备清单');
  const source = await read();
  const raw = source.split('\n').find((x) => x.startsWith('{"kind":"smartsheet"'));
  expect(raw).toBeTruthy();
  expect(source).toEqual(
    ['开场', '议题', '```inkrill-smartsheet\n' + raw + '\n```', '尾声'].join('\n\n'),
  );
  const saved = JSON.parse(raw!);
  expect(saved.views).toHaveLength(4);
  expect(saved.defaultView).toBe(saved.views[3].id);
  expect(saved.fields).toHaveLength(6);
  expect(Object.values(saved.rows[0].cells)).toEqual([
    '设计海报',
    '筹备中',
    '2027-01-08',
    '2.5',
    'true',
    '',
  ]);
  await page.reload();
  await ready();
  const rows = sheet.getByTestId('smart-row');
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText('布置会场');
  await expect(rows.last()).toContainText('设计海报');
  await shot(page, 'grid');
  await rows.first().getByTestId('smart-cell').first().click();
  await expect(cell(1, 0)).toBeFocused();
  await cell(1, 0).fill('布置展台');
  await apply();
  await expect.poll(read).toBe(source.replace('布置会场', '布置展台'));
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(read).toBe(source);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect.poll(read).toBe(source.replace('布置会场', '布置展台'));
});

test('removal is explicit, reversible and independent of a cancelled record deletion', async ({
  page,
}) => {
  const { sheet, tool, cell, add, read, apply } = await fixture(page);
  await add();
  await cell(0, 0).fill('核对现场名单');
  await apply();
  await expect.poll(read).toContain('核对现场名单');
  const saved = await read();
  await sheet.getByTestId('live-edit-structured').click();
  await tool('remove-row').click();
  await tool('keep').click();
  await expect(cell(0, 0)).toHaveValue('核对现场名单');
  await tool('remove').click();
  await tool('cancel').click();
  await expect(cell(0, 0)).toHaveValue('核对现场名单');
  await tool('remove').click();
  await apply('confirm-remove');
  await expect.poll(read).toBe(original);
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(read).toBe(saved);
  await expect(sheet).toContainText('核对现场名单');
});

test('slash insertion and discard on a narrow screen never leave command text or change Markdown', async ({
  page,
}) => {
  const { doc, dialog, tool, cell, ready, read } = await fixture(page, '# 项目计划');
  const before = await read();
  await page.setViewportSize({ width: 320, height: 620 });
  await placeCaret(doc.locator(':scope > p').first());
  await page.keyboard.insertText('/smartsheet');
  await expect(page.getByRole('option').first()).toHaveAttribute('id', /-smartsheet$/);
  await page.keyboard.press('Enter');
  await expect(dialog).toBeVisible();
  await cell(0, 0).fill('检查场地');
  await cell(0, 3).fill('30');
  for (const mode of ['fields', 'views', 'rows']) {
    await tool('tab-' + mode).click();
    expect(
      await dialog.evaluate(
        (el) =>
          el.scrollWidth <= el.clientWidth + 1 &&
          el.getBoundingClientRect().right <= window.innerWidth + 1,
      ),
    ).toBeTruthy();
  }
  await shot(page, 'mobile');
  await page.keyboard.press('Escape');
  await tool('cancel').click();
  await expect(cell(0, 0)).toHaveValue('检查场地');
  await tool('cancel').click();
  await tool('confirm-discard').click();
  await expect(dialog).toBeHidden();
  await expect(doc).not.toContainText('/smartsheet');
  await ready();
  expect(await read()).toBe(before);
});

test('an interrupted draft stays local to its page and is offered only for explicit recovery', async ({
  page,
}) => {
  const { add, cell, tool, read, ready } = await fixture(page);
  await add();
  await tool('title').fill('临时清单');
  await cell(0, 0).fill('尚未写入正文');
  await cell(0, 3).fill('12.');
  const url = page.url();
  page.once('dialog', (d) => d.accept());
  await page.reload();
  await ready();
  const recovery = page.getByTestId('sheet-recovery');
  await expect(recovery).toContainText('临时清单');
  expect(await read()).toBe(original);
  const elsewhere = 'other-' + randomUUID();
  await createPage(page, { title: '另一页', slug: elsewhere, content: original });
  await page.goto(toAppPath('/' + elsewhere));
  await ready();
  await expect(recovery).toHaveCount(0);
  await page.goto(url);
  await ready();
  const download = page.waitForEvent('download');
  await recovery.getByTestId('sheet-recovery-download').click();
  const path = await (await download).path();
  const text = await readFile(path, 'utf8');
  expect(JSON.parse(text).draft).toBe(true);
  expect(text).toContain('尚未写入正文');
  expect(text).toContain('"12."');
  await recovery.getByTestId('sheet-recovery-discard').click();
  await recovery.getByTestId('sheet-recovery-confirm').click();
  await page.reload();
  await ready();
  await expect(recovery).toHaveCount(0);
  expect(await read()).toBe(original);
});
