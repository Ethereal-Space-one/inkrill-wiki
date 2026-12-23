import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { browserFetch, createPage, expectOk, pageByPathUrl } from '../helpers/api';
import { loginEditor, placeCaret } from '../helpers/visualEditor';
import { toAppPath } from '../pages/appPath';

test('full local storage leaves history, resizing and server saves available', async ({ page }) => {
  test.skip(
    process.env.E2E_INLINE_EDITING !== '1' || process.env.E2E_COLLABORATION !== '1',
    'Enable inline editing and collaboration',
  );
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await loginEditor(page);
  const slug = 'history-storage-' + randomUUID();
  const content = 'Before opening history';
  await createPage(page, { slug, title: slug, content });
  await page.goto(toAppPath('/' + slug));
  const editor = page.locator('article .live-editor');
  const status = page.getByTestId('live-status');
  await expect(status).toHaveAttribute('data-status', 'saved', { timeout: 12000 });
  await expect(editor).toHaveText(content);
  const original = await editor.elementHandle();

  // Fill the test's isolated origin with progressively smaller entries. Confirm
  // that even the actual preference cannot fit before opening the drawer.
  const key = 'leafwiki-history-list-width';
  const full = await page.evaluate((key) => {
    localStorage.removeItem(key);
    for (let size = 2 ** 23; size >= 1; size /= 2) {
      try {
        localStorage.setItem('fill-' + size, 'x'.repeat(size));
      } catch (error) {
        if (!(error instanceof DOMException && error.name === 'QuotaExceededError')) throw error;
      }
    }
    try {
      localStorage.setItem(key, '345');
      return false;
    } catch (error) {
      return error instanceof DOMException && error.name === 'QuotaExceededError';
    }
  }, key);
  expect(full).toBe(true);
  await page.getByTestId('toc-dropdown-version-history').click();
  const drawer = page.getByTestId('page-history-drawer');
  const list = page.getByTestId('page-history-drawer-list');
  await expect(drawer).toBeVisible();
  await expect(list).toHaveCSS('width', '345px');
  await page.getByTestId('page-history-drawer-raw-tab').click();
  await expect(drawer.locator('pre code')).toHaveText(content);
  const handle = page.getByTestId('page-history-drawer-list-resize-handle');
  await handle.hover();
  const bounds = await handle.boundingBox();
  if (!bounds) throw new Error('History resize handle unavailable');
  await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width / 2 + 40, bounds.y + bounds.height / 2);
  await page.mouse.up();
  await expect(list).toHaveCSS('width', '385px');
  expect(await page.evaluate((key) => localStorage.getItem(key), key)).toBeNull();
  await page.keyboard.press('Escape');
  await expect(drawer).toBeHidden();
  expect(await original.evaluate((node) => node.isConnected)).toBe(true);

  await placeCaret(editor.locator('p').last());
  await page.keyboard.insertText(' and after');
  await expect(editor).toHaveText(content + ' and after');
  await expect(status).toHaveAttribute('data-status', 'saved', { timeout: 12000 });
  const saved = expectOk(
    await browserFetch<{ content: string }>(page, pageByPathUrl(slug)),
    'read the saved document',
  );
  expect(saved.content).toBe(content + ' and after');
  expect(errors).toEqual([]);
});
