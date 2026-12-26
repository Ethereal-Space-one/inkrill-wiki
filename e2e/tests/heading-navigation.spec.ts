import { randomUUID } from 'node:crypto';
import { type Page, expect, test } from '@playwright/test';
import { browserFetch, createPage, expectOk } from '../helpers/api';
import { loginEditor } from '../helpers/visualEditor';
import LoginPage from '../pages/LoginPage';
import { toAppPath } from '../pages/appPath';

const ids = ['部署', '部署-1', '部署-1-1', '部署-2', '结论'];
const pad = 'A paragraph.\n\n'.repeat(28);
const content = ['部署', '部署', '部署-1', '部署', '结论']
  .map((title) => '## ' + title + '\n\n' + pad)
  .join('');
const inline = process.env.E2E_INLINE_EDITING === '1' && process.env.E2E_COLLABORATION === '1';

async function checkOutline(page: Page, viewer = false) {
  if (inline)
    await expect(page.getByTestId('live-status')).toHaveAttribute(
      'data-status',
      viewer ? 'viewer' : 'saved',
      { timeout: 12000 },
    );
  const headings = page.locator('article h2[id]');
  await expect(headings).toHaveCount(ids.length);
  expect(await headings.evaluateAll((nodes) => nodes.map((n) => n.id))).toEqual(ids);
  const list = page.getByTestId('toc-side-panel-list');
  await expect(list).toBeVisible();
  const entries = list.locator('[data-testid^="toc-entry-"]');
  await expect(entries).toHaveCount(ids.length);
  expect(
    await entries.evaluateAll((items) => items.map((item) => item.getAttribute('data-testid'))),
  ).toEqual(ids.map((id) => 'toc-entry-' + id));
}

async function atSection(page: Page, index: number, id = ids[index]) {
  await expect(page).toHaveURL((url) => decodeURIComponent(url.hash) === '#' + id);
  const target = page.locator('article h2[id]').nth(index);
  await expect(target).toBeInViewport();
  await expect
    .poll(() =>
      target.evaluate((el) => {
        const offset =
          el.getBoundingClientRect().top -
          document.getElementById('scroll-container')!.getBoundingClientRect().top;
        return offset >= -1 && offset <= 120;
      }),
    )
    .toBe(true);
  const active = page
    .getByTestId('toc-side-panel-list')
    .locator('.page-viewer__toc-panel-entry--active');
  await expect(active).toHaveCount(1);
  await expect(active).toHaveAttribute('data-testid', 'toc-entry-' + id);
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loginEditor(page);
  const slug = 'outline-' + randomUUID();
  await createPage(page, { slug, title: slug, content });
  await page.goto(toAppPath('/' + slug));
  await checkOutline(page);
});

test('the outline mounts at its final width and respects reduced motion when toggled', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.addInitScript(() => {
    document.addEventListener('transitionrun', (event) => {
      if (
        event.target instanceof Element &&
        event.target.id === 'app-toc-pane-root' &&
        event.propertyName === 'width'
      )
        performance.mark('outline-slide');
    });
  });
  await page.reload();
  await checkOutline(page);
  const rail = page.locator('#app-toc-pane-root');
  const expandedWidth = await rail.evaluate((el) => el.clientWidth);
  expect(expandedWidth).toBeGreaterThan(200);
  const slides = () => page.evaluate(() => performance.getEntriesByName('outline-slide').length);
  expect(await slides()).toBe(0);

  // Only a deliberate action should animate the reading column.
  await page.getByTestId('toc-side-panel-collapse').click();
  await expect.poll(slides).toBe(1);
  const list = page.getByTestId('toc-side-panel-list');
  await expect(list).toBeHidden();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.getByTestId('toc-side-panel-expand').click();
  await expect(list).toBeVisible();
  expect(await rail.evaluate((el) => el.clientWidth)).toBe(expandedWidth);
  await page.getByTestId('toc-side-panel-collapse').click();
  await expect(list).toBeHidden();
  expect(await list.evaluate((el) => getComputedStyle(el).transitionDelay)).toBe('0s');
  expect(await slides()).toBe(1);
});

test('the numbered heading and the second duplicate stay separately addressable after reload', async ({
  page,
}) => {
  const list = page.getByTestId('toc-side-panel-list');
  await list.getByText('部署-1', { exact: true }).click();
  await atSection(page, 2);
  await page.reload();
  await checkOutline(page);
  await atSection(page, 2);
  await list.getByText('部署', { exact: true }).nth(1).click();
  await atSection(page, 1);
  await list.getByText('部署', { exact: true }).last().click();
  await atSection(page, 3);
});

test('a read-only visitor opens the same Chinese section link and can switch between duplicates', async ({
  page,
  browser,
}) => {
  await page.getByTestId('toc-side-panel-list').getByText('部署-1', { exact: true }).click();
  await atSection(page, 2);
  const shared = page.url();
  const username = 'viewer' + randomUUID().slice(0, 8);
  const password = 'View-' + randomUUID();
  const users = toAppPath('/api/users');
  const { id } = expectOk(
    await browserFetch<{ id: string }>(page, users, {
      method: 'POST',
      body: { username, email: username + '@example.org', role: 'viewer', password },
    }),
    'create viewer',
  );
  const reader = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  try {
    await new LoginPage(reader).loginViaApi(username, password);
    await reader.goto(shared);
    await checkOutline(reader, true);
    await expect(reader.locator('article [contenteditable="true"]')).toHaveCount(0);
    await atSection(reader, 2);
    const list = reader.getByTestId('toc-side-panel-list');
    await list.getByText('部署', { exact: true }).nth(1).click();
    await atSection(reader, 1);
    await list.getByText('部署-1', { exact: true }).click();
    await atSection(reader, 2);
    await reader.reload();
    await checkOutline(reader, true);
    await atSection(reader, 2);

    if (inline) {
      // Changing the first duplicate frees up the literal "部署-1". Both
      // already-open outlines must now point at the third heading by its new ID.
      const first = page.locator('article .live-editor h2').first();
      await first.click();
      await page.keyboard.press('End');
      await page.keyboard.insertText('中');
      await expect(first).toHaveText('部署中');
      await expect(page.getByTestId('live-status')).toHaveAttribute('data-status', 'saved');
      for (const tab of [reader, page]) {
        const updated = tab.getByTestId('toc-side-panel-list');
        await expect(updated.getByText('部署中', { exact: true })).toBeVisible();
        await expect(updated.getByTestId('toc-entry-部署-1-1')).toHaveCount(0);
        await expect(tab.locator('article h2[id]').nth(2)).toHaveAttribute('id', '部署-1');
        await updated.getByText('部署', { exact: true }).last().click();
        await atSection(tab, 3);
        await updated.getByText('部署-1', { exact: true }).click();
        await atSection(tab, 2, '部署-1');
      }
    }
  } finally {
    await reader.close();
    expectOk(await browserFetch(page, users + '/' + id, { method: 'DELETE' }), 'remove viewer');
  }
});
