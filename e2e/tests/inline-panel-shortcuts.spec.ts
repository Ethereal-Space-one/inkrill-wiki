import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { createPage } from '../helpers/api';
import { loginEditor } from '../helpers/visualEditor';
import { toAppPath } from '../pages/appPath';

test.skip(
  process.env.E2E_INLINE_EDITING !== '1' || process.env.E2E_COLLABORATION !== '1',
  'Requires inline editing',
);

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loginEditor(page);
  const slug = 'panels-' + randomUUID();
  await createPage(page, { slug, title: slug, content: 'Show the panels.' });
  await page.goto(toAppPath('/' + slug));
  await expect(page.getByTestId('live-status')).toHaveAttribute('data-status', 'saved', {
    timeout: 12000,
  });
});

test('the explorer shortcut restores an already selected sidebar and focuses its tab', async ({
  page,
}) => {
  const focus = page.getByTestId('document-focus');
  const tree = page.getByTestId('sidebar-tree-tab-button');
  const sidebar = page.getByTestId('sidebar');
  const body = page.locator('article .live-editor');
  const original = await body.elementHandle();
  await expect(tree).toHaveAttribute('aria-pressed', 'true');
  for (const from of ['blank', 'button', 'editor']) {
    await focus.click();
    await expect(focus).toHaveAttribute('aria-pressed', 'true');
    await expect(sidebar).toBeHidden();
    if (from === 'blank') await page.mouse.click(48, 555);
    if (from === 'editor') await body.locator('p').click();
    if (from === 'button') await focus.focus();
    await page.keyboard.press('Control+Shift+e');
    await expect(focus).toHaveAttribute('aria-pressed', 'false');
    await expect(sidebar).toBeVisible();
    await expect(page.locator('#sidebar-container')).toHaveJSProperty('inert', false);
    await expect(tree).toHaveAttribute('aria-pressed', 'true');
    await expect(tree).toBeFocused();
  }
  await page.keyboard.press('Control+Shift+f');
  await expect(page.getByTestId('search-input')).toBeFocused();
  await page.keyboard.press('Control+Shift+e');
  await expect(tree).toBeFocused();
  expect(await original.evaluate((node) => node.isConnected)).toBe(true);
  await expect(body).toHaveText('Show the panels.');
});

for (const field of ['live-find-query', 'live-replacement']) {
  test(
    'Escape in ' + field + ' restores the document without dismissing sidebar help',
    async ({ page }) => {
      const body = page.locator('article .live-editor');
      await page.getByTestId('sidebar-search-tab-button').click();
      const helpButton = page.getByTestId('search-syntax-help-button');
      const help = page.getByTestId('search-syntax-help');
      await helpButton.click();
      await expect(help).toBeVisible();
      await page.getByTestId('live-find-button').click();
      await expect(page.getByTestId('live-find-query')).toBeFocused();
      if (field === 'live-replacement') await page.getByTestId('live-find-expand').click();
      const input = page.getByTestId(field);
      await input.focus();
      await expect(input).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('live-find')).toBeHidden();
      await expect(body).toBeFocused();
      await expect(help).toBeVisible();
      await page.getByTestId('search-input').focus();
      await page.keyboard.press('Escape');
      await expect(help).toBeHidden();
      await expect(helpButton).toBeFocused();
      await expect(body).toHaveText('Show the panels.');
    },
  );
}
