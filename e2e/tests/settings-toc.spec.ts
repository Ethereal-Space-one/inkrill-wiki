import { expect, test } from '@playwright/test';
import { createPageViaApi, csrfHeader, loggedIn, setAlwaysShowToc } from '../helpers/apiContext';
import LoginPage from '../pages/LoginPage';
import ViewPage from '../pages/ViewPage';
import { toAppPath } from '../pages/appPath';

const user = process.env.E2E_ADMIN_USER || 'admin';
const password = process.env.E2E_ADMIN_PASSWORD || 'admin';

// Instance-wide setting: always reset it so other specs see the default.
test.afterEach(async () => {
  await setAlwaysShowToc(false);
});

test('"always show TOC" shows the TOC for a page with only a few headings', async ({ page }) => {
  const api = await loggedIn();
  const slug = `toc-always-${Date.now()}`;
  await createPageViaApi(api, {
    title: 'Short Page',
    slug,
    content: '# Short Page\n\n## Only Section\n\nText.\n',
  });
  await api.dispose();

  const loginPage = new LoginPage(page);
  const viewPage = new ViewPage(page);
  await loginPage.loginViaApi(user, password);
  await viewPage.expectUserLoggedIn();

  const inline = process.env.E2E_INLINE_EDITING === '1' && process.env.E2E_COLLABORATION === '1';
  const heading = page.locator(inline ? 'article .live-editor h1' : 'article > h1');
  const outlineEntries = page.getByTestId('toc-side-panel-list').locator('li');
  const history = page.getByTestId('toc-dropdown-version-history');
  await page.goto(toAppPath(`/${slug}`));
  await expect(heading).toHaveText('Short Page');
  await expect(outlineEntries).toHaveCount(0);
  await expect(history).toBeVisible();

  await setAlwaysShowToc(true);
  await page.reload();
  await expect(heading).toHaveText('Short Page');
  await expect(outlineEntries).toHaveText(['Short Page', 'Only Section']);
  await expect(page.getByTestId('toc-version-history')).toBeVisible();

  await setAlwaysShowToc(false);
  await page.reload();
  await expect(heading).toHaveText('Short Page');
  await expect(outlineEntries).toHaveCount(0);
  await expect(history).toBeVisible();
});

test('only admins can change the TOC setting', async () => {
  const admin = await loggedIn();
  const username = `toceditor${Date.now()}`;
  const created = await admin.post('/api/users', {
    headers: await csrfHeader(admin),
    data: {
      username,
      email: `${username}@example.com`,
      password: 'editor-password-123',
      role: 'editor',
    },
  });
  expect(created.status()).toBe(201);
  const editorId = (await created.json()).id;

  const editor = await loggedIn(username, 'editor-password-123');
  const resp = await editor.put('/api/admin/settings/toc-display', {
    headers: await csrfHeader(editor),
    data: { alwaysShow: true },
  });
  expect(resp.status()).toBe(403);

  await editor.dispose();
  await admin.delete(`/api/users/${editorId}`, { headers: await csrfHeader(admin) });
  await admin.dispose();
});
