import { expect, test } from '@playwright/test';
import { browserFetch, expectOk } from '../helpers/api';
import { loginEditor, openFixture, placeCaret, source, visualName } from '../helpers/visualEditor';
import { toAppPath } from '../pages/appPath';

const initial =
  '前段\n\n| 名称 | 金额 | 说明 |\n| --- | ---: | --- |\n| 甲 | 10 | A |\n| 乙 | 20 | B |\n\n尾段';
const toolbarName = /^(Document formatting|正文格式工具栏)$/;
const addRow = /^(Add row|添加行)$/;
const addColumn = /^(Add column|添加列)$/;

test.describe('Visual table quick insertion', () => {
  test.skip(process.env.E2E_VISUAL_EDITOR !== '1', 'Start the server with visual editing enabled');

  test.beforeEach(async ({ page }) => {
    await loginEditor(page);
    expectOk(
      await browserFetch(page, '/api/user-settings', { method: 'PUT', body: { autoSave: false } }),
      'disable autosave',
    );
  });

  test('inserts next to a cell, accepts typing and preserves changes through undo and reopening', async ({
    page,
  }) => {
    const { editor, slug } = await openFixture(page, initial);
    const bar = page.getByRole('toolbar', { name: toolbarName });
    const row = bar.getByRole('button', { name: addRow });
    const column = bar.getByRole('button', { name: addColumn });
    const table = editor.getByRole('table');
    await placeCaret(editor.getByText('前段'));
    await expect(row).toHaveCount(0);
    await expect(column).toHaveCount(0);
    await placeCaret(table.getByText('10', { exact: true }));
    await row.click();
    await expect(table.locator('tr')).toHaveCount(4);
    await expect(editor).toBeFocused();
    await page.keyboard.insertText('15');
    await expect(table.locator('td').nth(4)).toHaveText('15');
    await expect(table.locator('td').nth(4)).toHaveAttribute('data-align', 'right');
    await column.focus();
    await page.keyboard.press('Enter');
    await expect(editor).toBeFocused();
    await expect(table.locator('th')).toHaveCount(4);
    await page.keyboard.press('ControlOrMeta+z');
    await expect(table.locator('th')).toHaveCount(3);
    await expect(table.locator('td').nth(4)).toHaveText('15');
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect(table.locator('th')).toHaveCount(4);
    await page.keyboard.insertText('新');
    const expected = ['甲', '10', '', 'A', '', '15', '新', '', '乙', '20', '', 'B'];
    await expect(table.locator('td')).toHaveText(expected);
    const save = page.getByTestId('save-page-button');
    await save.click();
    await expect(save).toBeDisabled();
    await page.goto(toAppPath('/e/' + slug));
    await page.getByRole('tab', { name: visualName }).click();
    await expect(table.locator('td')).toHaveText(expected);
    await placeCaret(editor.getByText('尾段'));
    await expect(row).toHaveCount(0);
    await expect(column).toHaveCount(0);
    expect(await source(page)).toMatch(/^前段\n\n\| 名称[\s\S]*\n\n尾段$/);
  });

  test('adds after a selected rectangle and undoes as one edit', async ({ page }) => {
    const { editor } = await openFixture(page, initial);
    const table = editor.getByRole('table');
    const first = await table.locator('td').first().boundingBox();
    const last = await table.locator('td').nth(4).boundingBox();
    if (!first || !last) throw new Error('The table must be visible');
    await page.mouse.move(first.x + first.width / 2, first.y + first.height / 2);
    await page.mouse.down();
    await page.mouse.move(last.x + last.width / 2, last.y + last.height / 2, { steps: 8 });
    await page.mouse.up();
    await expect(table.locator('.selectedCell')).toHaveCount(4);
    const bar = page.getByRole('toolbar', { name: toolbarName });
    await bar.getByRole('button', { name: addColumn }).click();
    await expect(table.locator('td')).toHaveText(['甲', '10', '', 'A', '乙', '20', '', 'B']);
    await page.keyboard.press('ControlOrMeta+z');
    await expect(table.locator('td')).toHaveText(['甲', '10', 'A', '乙', '20', 'B']);
    await expect(table.locator('.selectedCell')).toHaveCount(4);
    expect(await source(page)).toBe(initial);
  });

  test('keeps quick actions reachable and the page within a narrow viewport', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 720 });
    const { editor } = await openFixture(page, initial);
    const table = editor.getByRole('table');
    await placeCaret(table.getByText('10', { exact: true }));
    const bar = page.getByRole('toolbar', { name: toolbarName });
    const button = bar.getByRole('button', { name: addRow });
    await expect(button).toBeInViewport({ ratio: 1 });
    await expect(bar.getByRole('button', { name: addColumn })).toBeInViewport({ ratio: 1 });
    const size = await button.boundingBox();
    expect(size?.width).toBeGreaterThanOrEqual(44);
    expect(size?.height).toBeGreaterThanOrEqual(44);
    await button.click();
    await page.keyboard.insertText('12');
    await expect(table.locator('td').nth(4)).toHaveText('12');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      375,
    );
  });
});
