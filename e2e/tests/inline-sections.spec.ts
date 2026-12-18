import { randomUUID } from 'node:crypto';
import { type Page, expect, test } from '@playwright/test';
import { browserFetch, expectOk } from '../helpers/api';
import { loginEditor } from '../helpers/visualEditor';
import { toAppPath } from '../pages/appPath';
import LoginPage from '../pages/LoginPage';
import ViewPage from '../pages/ViewPage';

const request = <T>(p: Page, url: string, method = 'GET', body?: unknown) =>
  browserFetch<T>(p, toAppPath(url), { method, body });
const body = (p: Page) => p.locator('article.page-viewer__content .live-editor');
const children = (p: Page) => p.locator('article .child-list__section');
const saved = (p: Page) =>
  expect(p.getByTestId('live-status')).toHaveAttribute('data-status', 'saved', { timeout: 15000 });

async function createSection(page: Page) {
  await loginEditor(page);
  const slug = 'section-' + randomUUID();
  const title = 'Documentation';
  const { id, version } = expectOk(
    await request<{ id: string; version: string }>(page, '/api/pages', 'POST', {
      parentId: null,
      kind: 'section',
      title,
      slug,
    }),
    'create section',
  );
  const api = '/api/pages/' + id;
  const read = async () =>
    expectOk(
      await request<{ kind: string; content: string; tags: string[] }>(page, api),
      'read section',
    );
  return { id, title, slug, version, api, read };
}

test.describe('inline section introductions', () => {
  test.skip(
    process.env.E2E_COLLABORATION !== '1' || process.env.E2E_INLINE_EDITING !== '1',
    'Enable inline editing and collaboration',
  );

  test('an old editor bookmark opens an empty section in place, saves and clears its introduction', async ({
    page,
  }) => {
    const { slug, read } = await createSection(page);
    await page.goto(toAppPath('/e/' + slug + '?from=bookmark#intro'));
    await expect(page).toHaveURL(
      (url) =>
        url.pathname === toAppPath('/' + slug) &&
        url.search === '?from=bookmark' &&
        url.hash === '#intro',
    );
    await saved(page);
    await expect(body(page)).toHaveAttribute('contenteditable', 'true');
    await expect(page.getByTestId('edit-page-button')).toHaveCount(0);
    await expect(children(page).getByRole('button')).toHaveCount(2);
    await body(page).click();
    await page.keyboard.insertText('目录简介');
    await saved(page);
    expect(await read()).toMatchObject({ kind: 'section', content: '目录简介' });
    await page.reload();
    await saved(page);
    await expect(body(page)).toHaveText('目录简介');
    await body(page).locator('p').first().click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.press('Backspace');
    await saved(page);
    expect(await read()).toMatchObject({ kind: 'section', content: '' });
    await expect(children(page).getByRole('button')).toHaveCount(2);
  });

  test('the introduction and child links coexist for editors and read-only viewers', async ({
    page,
    browser,
  }) => {
    const { id, title, slug, version, api, read } = await createSection(page);
    const intro = 'Read this first';
    expectOk(
      await request(page, api, 'PUT', { title, slug, version, content: intro, tags: ['guide'] }),
      'set introduction',
    );
    const child = { parentId: id, kind: 'page', title: 'Install notes', slug: 'install' };
    expectOk(await request(page, '/api/pages', 'POST', child), 'add child');
    const route = toAppPath('/' + slug);
    await page.goto(route);
    await saved(page);
    await expect(body(page)).toHaveText(intro);
    const link = (p: Page) => children(p).getByRole('link', { name: child.title });
    await expect(link(page)).toHaveAttribute('href', route + '/' + child.slug);
    const username = 'reader' + randomUUID().slice(0, 8);
    const password = 'Test-' + randomUUID();
    const { id: userId } = expectOk(
      await request<{ id: string }>(page, '/api/users', 'POST', {
        role: 'viewer',
        username,
        password,
        email: username + '@example.org',
      }),
      'create viewer',
    );
    const reader = await browser.newPage();
    try {
      await new LoginPage(reader).loginViaApi(username, password);
      await new ViewPage(reader).expectUserLoggedIn();
      await reader.goto(route);
      await expect(reader.getByTestId('live-status')).toHaveAttribute('data-status', 'viewer', {
        timeout: 15000,
      });
      await expect(reader.locator('article [contenteditable=true]')).toHaveCount(0);
      await expect(children(reader).getByRole('button')).toHaveCount(0);
      await expect(link(reader)).toBeVisible();
      await body(page).locator('p').first().click();
      await page.keyboard.press('End');
      await page.keyboard.insertText(' today');
      await saved(page);
      await expect(reader.locator('article')).toContainText(intro + ' today');
      expect(await read()).toMatchObject({
        kind: 'section',
        content: intro + ' today',
        tags: ['guide'],
      });
      await expect(link(page)).toBeVisible();
      await link(reader).click();
      await expect(reader).toHaveURL((url) => url.pathname === route + '/' + child.slug);
    } finally {
      await reader.close();
      await request(page, '/api/users/' + userId, 'DELETE');
    }
  });
});
