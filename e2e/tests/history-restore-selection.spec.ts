import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { adminPassword, adminUser, createPageViaApi, csrfHeader } from '../helpers/apiContext';
import LoginPage from '../pages/LoginPage';
import { toAppPath } from '../pages/appPath';

for (const width of [390, 1280]) {
  test(`standalone history selects the restored head at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await new LoginPage(page).authenticateViaApi(adminUser, adminPassword);
    const slug = 'history-selection-' + randomUUID();
    const title = '门店月报';
    const content = '只核对库存数据';
    const id = await createPageViaApi(page.request, { slug, title, content });
    const api = toAppPath('/api/pages/' + id);
    const { version } = await (await page.request.get(api)).json();
    const update = await page.request.put(api, {
      headers: await csrfHeader(page.request),
      data: { title, slug, version, content: '销售数据与报表模板' },
    });
    expect(update.ok()).toBeTruthy();

    await page.goto(toAppPath('/history/' + slug));
    const preview = page.getByRole('tabpanel');
    const restore = page.getByTestId('page-history-page-restore');
    const current = page.getByTestId('page-history-page-current-badge');
    await expect(preview).toHaveText(content);
    await restore.click();
    await page.getByTestId('restore-revision-dialog-button-cancel').click();
    await expect(restore).toBeEnabled();
    await restore.click();
    await page.getByTestId('restore-revision-dialog-button-confirm').click();

    await expect(current).toBeVisible();
    await expect(restore).toHaveCount(0);
    await expect(preview).toHaveText(content);
    expect((await (await page.request.get(api)).json()).content).toBe(content);
    const head = await (await page.request.get(api + '/revisions/latest')).json();
    if (width < 768) {
      await page.locator('.markdown-editor__tabs [role=tab]').first().click();
    }
    await expect(page.getByTestId('history-sidebar-revision-' + head.id)).toHaveClass(
      /list-view__item--active/,
    );
  });
}

test('leaving standalone history resumes the same article without resetting the reading position', async ({
  page,
}) => {
  test.skip(
    process.env.E2E_INLINE_EDITING === '1' && process.env.E2E_COLLABORATION === '1',
    'Direct editing opens an in-page drawer.',
  );
  await new LoginPage(page).authenticateViaApi(adminUser, adminPassword);
  const slug = 'history-reading-' + randomUUID();
  await createPageViaApi(page.request, {
    slug,
    title: '阅读位置',
    content: '需要保留的段落。\n\n'.repeat(70),
  });
  for (const width of [1365, 390]) {
    await page.setViewportSize({ width, height: 760 });
    await page.goto(toAppPath('/' + slug));
    const article = page.locator('article.page-viewer__content');
    await expect(article).toContainText('需要保留的段落');
    const scroller = page.locator('#scroll-container');
    const top = () => scroller.evaluate((el) => el.scrollTop);
    await scroller.evaluate((el) => (el.scrollTop = 1120));
    await expect.poll(top).toBe(1120);
    await page.getByTestId('toolbar-overflow-button').click();
    await page.getByTestId('page-history-menu-item').click();
    await expect(page.getByTestId('page-history-page-content')).toContainText('阅读位置');
    await page.getByTestId('close-history-button').click();
    await expect(article).toContainText('需要保留的段落');
    await expect.poll(top).toBe(1120);
  }
});
