import { randomUUID } from 'node:crypto';
import { type Page, expect, test } from '@playwright/test';
import { browserFetch, createPage, expectOk, pageByPathUrl } from '../helpers/api';
import { loginEditor } from '../helpers/visualEditor';
import LoginPage from '../pages/LoginPage';
import { toAppPath } from '../pages/appPath';

const inline = process.env.E2E_COLLABORATION === '1' && process.env.E2E_INLINE_EDITING === '1';
const showPreview = async (page: Page) => {
  await page.getByTestId('toolbar-overflow-button').click();
  await page.getByTestId('live-preview-menu-item').click();
  const preview = page.getByTestId('live-preview');
  await expect(preview).toBeVisible();
  return preview;
};

test('an indexed destination locates the right duplicate and can be repaired without a rescan', async ({
  page,
}) => {
  await loginEditor(page);
  await page.setViewportSize({ width: 390, height: 844 });
  const slug = 'review-' + randomUUID().slice(0, 8);
  const good = '/' + slug + '-valid';
  const missing = '/' + slug + '-missing';
  const source =
    '[流程说明](' +
    good +
    ')\n\n' +
    '讨论纪要\n\n'.repeat(64) +
    '[流程说明](' +
    missing +
    ' "备注")\n\n' +
    '其余段落\n\n'.repeat(16) +
    '末尾';
  await createPage(page, { title: '已有页面', slug: good.slice(1) });
  const title = '来源文档 ' + slug;
  await createPage(page, { title, slug, content: source });
  const scans: string[] = [];
  page.on('request', (req) => {
    if (req.url().endsWith('/api/admin/resync')) scans.push(req.url());
  });
  const settings = toAppPath('/settings/brokenLinks');
  await page.goto(settings);
  const group = page.locator('section').filter({ hasText: missing });
  await expect(group).toBeVisible();
  await expect(page.getByTestId('broken-index-read')).toBeVisible();
  await expect(page.getByTestId('broken-maintenance')).not.toHaveAttribute('open');
  const filter = page.locator('.settings input[type=search]');
  await filter.fill(title);
  await expect(page.getByTestId('broken-filter-summary')).toContainText('Targets 1 · References 1');
  const sourceLink = group.getByRole('link', { name: title });
  await sourceLink.click();
  await expect(page).toHaveURL(toAppPath('/' + slug));
  const article = page.locator('article.page-viewer__content');
  const broken = article.locator('[data-broken-link="' + missing + '"]');
  if (inline)
    await expect(page.getByTestId('live-status')).toHaveAttribute('data-status', 'saved', {
      timeout: 12000,
    });
  await expect(broken).toHaveCount(1);
  await expect(broken).toBeInViewport({ timeout: 10000 });
  await expect(broken).toHaveCSS('text-decoration-style', 'dashed');
  await expect(broken).toHaveAttribute('title', new RegExp(missing));
  await expect(article.locator('[data-broken-link]')).toHaveCount(1);
  expect(scans).toHaveLength(0);
  await page.goBack();
  await expect(filter).toHaveValue(title);
  await expect(sourceLink).toHaveAttribute('aria-current', 'true');
  await expect(sourceLink).toBeFocused();
  if (!inline) return;
  await sourceLink.press('Enter');
  await expect(page.getByTestId('live-status')).toHaveAttribute('data-status', 'saved', {
    timeout: 12000,
  });
  await expect(broken).toBeInViewport();
  const preview = await showPreview(page);
  await expect(preview.locator('[data-broken-link]')).toHaveAttribute('data-broken-link', missing);
  await page.keyboard.press('Escape');
  await expect(preview).toBeHidden();
  await broken.click();
  const tools = page.getByTestId('live-link-tools');
  await expect(tools).toContainText(missing);
  for (const control of [
    tools.locator('[data-broken-link]'),
    tools.getByTestId('live-link-repair'),
  ]) {
    await expect(control).toBeInViewport({ ratio: 1 });
    expect(await control.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  }
  await tools.getByTestId('live-link-repair').click();
  await expect(page.locator('#link-text')).toHaveValue('流程说明');
  const url = page.locator('#link-url');
  await expect(url).toHaveValue(missing);
  await url.fill(good);
  await page.getByTestId('link-apply').click();
  await expect(broken).toHaveCount(0);
  await expect
    .poll(
      async () =>
        expectOk(await browserFetch<{ content: string }>(page, pageByPathUrl(slug)), 'read')
          .content,
    )
    .toBe(source.replace(missing, good));
  const updated = await showPreview(page);
  await expect(updated.getByRole('link', { name: '流程说明' })).toHaveCount(2);
  await expect(updated.locator('[data-broken-link]')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.goBack();
  await expect(page.getByTestId('broken-index-read')).toBeVisible();
  await expect(group).toHaveCount(0);
  await expect(page.locator('.settings section a[aria-current]')).toHaveCount(0);
  expect(scans).toHaveLength(0);
});

test('a viewer sees the missing destination without a create or repair action', async ({
  page,
  browser,
}) => {
  await loginEditor(page);
  const slug = 'links-' + randomUUID().slice(0, 8);
  const username = 'reader' + randomUUID().slice(0, 8);
  const password = 'Read-1-' + randomUUID();
  await createPage(page, {
    title: '引用',
    slug,
    content:
      '[无效](../gone) [网站](https://example.org) [章节](#title) [文件](/assets/abc/file.pdf) [[找不到的页面|别名]]',
  });
  const viewer = expectOk(
    await browserFetch<{ id: string }>(page, toAppPath('/api/users'), {
      method: 'POST',
      body: { username, email: username + '@example.org', role: 'viewer', password },
    }),
    'create reader',
  );
  const reader = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
  let join!: () => void;
  const connection = new Promise<void>((resolve) => {
    join = resolve;
  });
  try {
    await new LoginPage(reader).loginViaApi(username, password);
    // Hold the live response until the viewer has touched the first article.
    if (inline)
      await reader.route('**/api/pages/*/collaboration', async (route) => {
        await connection;
        await route.continue();
      });
    await reader.goto(toAppPath('/' + slug));
    const article = reader.locator('article.page-viewer__content');
    const missing = article.locator('[data-broken-link]');
    await expect(missing).toHaveCount(2);
    await expect(missing.first()).toHaveAttribute('title', /gone/);
    await expect(missing.last()).toHaveAttribute('title', /找不到的页面/);
    await expect(article.locator('button[data-broken-link]')).toHaveCount(0);
    await missing.first().tap();
    await expect(reader.getByRole('tooltip')).toContainText('/gone');
    join();
    if (inline) {
      await expect(reader.getByTestId('live-status')).toHaveAttribute('data-status', 'viewer');
      await expect(reader.getByRole('tooltip')).toContainText('/gone');
    }
    await expect(missing.first()).toBeFocused();
    await expect(reader.getByTestId('live-link-repair')).toHaveCount(0);
    await expect(reader.getByRole('dialog')).toHaveCount(0);
  } finally {
    join();
    await reader.close();
    expectOk(
      await browserFetch(page, toAppPath('/api/users/' + viewer.id), { method: 'DELETE' }),
      'remove reader',
    );
  }
});

test('wiki repair selects only the missing name and preserves the alias', async ({ page }) => {
  test.skip(!inline, 'Direct editor only');
  await loginEditor(page);
  const slug = 'wiki-' + randomUUID().slice(0, 8);
  const target = 'Guide-' + slug;
  const missing = 'Missing-' + slug;
  await createPage(page, { title: target, slug: slug + '-dest' });
  await createPage(page, { title: slug, slug, content: '[[' + missing + '|常用指南]]' });
  await page.goto(toAppPath('/settings/brokenLinks'));
  const group = page.locator('section').filter({ hasText: missing });
  await group.getByRole('link', { name: slug }).click();
  await expect(page.getByTestId('live-status')).toHaveAttribute('data-status', 'saved');
  const broken = page.locator('article .live-editor [data-broken-link]');
  await broken.click();
  await page.getByTestId('live-link-repair').click();
  await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe(missing);
  await page.keyboard.insertText(target);
  await expect(broken).toHaveCount(0);
  await expect
    .poll(
      async () =>
        expectOk(await browserFetch<{ content: string }>(page, pageByPathUrl(slug)), 'read')
          .content,
    )
    .toBe('[[' + target + '|常用指南]]');
});
