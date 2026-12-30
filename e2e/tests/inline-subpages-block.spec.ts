import { randomUUID } from 'node:crypto';
import { type Page, expect, test } from '@playwright/test';
import { browserFetch, createPage, expectOk, pageByPathUrl } from '../helpers/api';
import { loginEditor, openLineMenu, placeCaret } from '../helpers/visualEditor';
import LoginPage from '../pages/LoginPage';
import { toAppPath } from '../pages/appPath';

test.skip(
  process.env.E2E_INLINE_EDITING !== '1' || process.env.E2E_COLLABORATION !== '1',
  'Enable inline editing and collaboration',
);

const directive = ':::inkrill-subpages\n<!-- children -->\n:::';
type RecordPage = {
  id: string;
  version: string;
  content: string;
  slug: string;
  title: string;
  path: string;
};

async function api<T = RecordPage>(page: Page, path: string, method = 'GET', body?: unknown) {
  return expectOk(
    await browserFetch<T>(page, toAppPath(path), { method, body }),
    method + ' ' + path,
  );
}
async function add(
  page: Page,
  title: string,
  slug: string,
  parentId: string | null = null,
  kind = 'page',
) {
  return api(page, '/api/pages', 'POST', { parentId, title, slug, kind });
}
async function article(page: Page, content: string) {
  await loginEditor(page);
  const slug = 'subpages-' + randomUUID();
  await createPage(page, { slug, title: '团队书架', content });
  const root = await api(page, pageByPathUrl(slug));
  const open = async () => {
    await page.goto(toAppPath('/' + slug));
    await expect(page.getByTestId('live-status')).toHaveAttribute('data-status', 'saved');
  };
  return {
    root,
    slug,
    open,
    doc: page.locator('article .live-editor'),
    lists: page.locator('article .live-editor').getByTestId('subpages-block'),
    read: () => api(page, '/api/pages/' + root.id),
  };
}

async function refreshOnReturn(page: Page) {
  const fresh = page.waitForResponse((r) => new URL(r.url()).pathname === toAppPath('/api/tree'));
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await fresh;
}

test('the subpage command inserts at the target twice, then removes only one reference with undo', async ({
  page,
}) => {
  const original = '开场\n\n书架\n\n结尾';
  const { open, doc, lists, read } = await article(page, original);
  await open();
  const row = (n: number) => doc.locator(':scope > p').nth(n);
  await placeCaret(row(0));
  await (await openLineMenu(page, row(1))).getByTestId('live-insert-subpages').click();
  await expect(lists).toHaveCount(1);
  await expect(lists.getByRole('status')).toBeVisible();
  const first = original.replace('书架', '书架\n\n' + directive);
  const text = async () => (await read()).content;
  await expect.poll(text).toBe(first);
  await placeCaret(row(0));
  await page.keyboard.press('Enter');
  await page.keyboard.insertText('/');
  const query = page.getByTestId('live-slash-query');
  await expect(query).toBeFocused();
  await query.fill('subpage list');
  await page.keyboard.press('Enter');
  const both = first.replace('开场', '开场\n\n' + directive);
  await expect.poll(text).toBe(both);
  let requests = 0;
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === toAppPath('/api/tree')) requests += 1;
  });
  await page.reload();
  await expect(lists).toHaveCount(2);
  await expect(lists.first()).toHaveAttribute('aria-busy', 'false');
  await expect(lists.last()).toHaveAttribute('aria-busy', 'false');
  const remove = doc.getByTestId('live-edit-structured').first();
  await lists.first().hover();
  await remove.click();
  await page.keyboard.press('Escape');
  expect(await text()).toBe(both);
  await lists.first().hover();
  await remove.click();
  await page.getByTestId('structured-confirm-delete').click();
  await expect.poll(text).toBe(first);
  await placeCaret(row(0));
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(text).toBe(both);
  expect(requests).toBeLessThanOrEqual(5);
});

test('subpages use current titles and destinations after remote renames, moves and new children without changing the document', async ({
  page,
}) => {
  const original = '书架\n\n' + directive + '\n\n目录结束';
  const { root, slug, open, lists, read } = await article(page, original);
  const child = await add(page, '推荐书目', 'books', root.id);
  const section = await add(page, '其他', 'more', root.id, 'section');
  await add(page, '孙页面', 'hidden', section.id);
  await open();
  const links = lists.getByRole('link');
  await expect(links).toHaveCount(2);
  await expect(lists).not.toContainText('孙页面');
  await expect(page.locator('article .child-list__section ul')).not.toBeVisible();
  const current = await read();
  const item = '/api/pages/' + child.id;
  const rename = '本月推荐';
  await api(page, item, 'PUT', {
    title: rename,
    slug: 'changed',
    version: (await api(page, item)).version,
    content: '已到达目标页',
  });
  await refreshOnReturn(page);
  const renamed = lists.getByRole('link', { name: rename });
  await expect(renamed).toHaveAttribute('href', toAppPath('/' + slug + '/changed'));
  await api(page, item + '/move', 'PUT', {
    version: (await api(page, item)).version,
    parentId: section.id,
  });
  await refreshOnReturn(page);
  await expect(links).toHaveCount(1);
  await expect(lists).not.toContainText(rename);
  await add(page, '新书', 'new', root.id);
  await refreshOnReturn(page);
  await expect(lists.getByRole('link', { name: '新书' })).toBeVisible();
  expect((await read()).content).toBe(original);
  const moved = slug + '-moved';
  await api(page, '/api/pages/' + root.id, 'PUT', {
    title: current.title,
    slug: moved,
    content: original,
    version: (await read()).version,
  });
  await expect(page).toHaveURL((url) => url.pathname === toAppPath('/' + moved), {
    timeout: 15000,
  });
  const next = lists.getByRole('link', { name: '新书' });
  await expect(next).toHaveAttribute('href', toAppPath('/' + moved + '/new'));
  await next.click();
  await expect(page).toHaveURL((url) => url.pathname === toAppPath('/' + moved + '/new'));
});

test('a narrow reader can open long subpage links, and an unavailable tree leaves no stale entries', async ({
  page,
  browser,
}) => {
  const { root, slug } = await article(page, '书架\n\n' + directive);
  const title = '编辑部下期共读会准备事项'.repeat(6);
  const item = await add(page, title, 'details', root.id);
  const username = 'book' + randomUUID().slice(0, 8),
    email = username + '@example.org',
    password = 'Reader-1-' + randomUUID();
  const { id } = await api<{ id: string }>(page, '/api/users', 'POST', {
    username,
    email,
    password,
    role: 'editor',
  });
  const context = await browser.newContext({ viewport: { width: 320, height: 640 } });
  const reader = await context.newPage();
  try {
    await new LoginPage(reader).loginViaApi(username, password);
    await reader.goto(toAppPath('/' + slug));
    const list = reader.locator('article.page-viewer__content').getByTestId('subpages-block');
    const target = list.getByRole('link', { name: title });
    await expect(target).toBeVisible();
    await api(page, '/api/users/' + id, 'PUT', { username, email, role: 'viewer' });
    await expect(reader.getByTestId('live-status')).toHaveAttribute('data-status', 'viewer', {
      timeout: 15000,
    });
    await expect(reader.getByTestId('live-edit-structured')).toHaveCount(0);
    await expect(target).toBeVisible();
    expect(await list.evaluate((n) => n.scrollWidth <= n.clientWidth)).toBe(true);
    const url = '**/api/tree';
    await reader.route(url, (route) => route.fulfill({ status: 403, json: { error: 'denied' } }));
    await refreshOnReturn(reader);
    await expect(list.getByRole('link')).toHaveCount(0);
    await expect(list).not.toContainText(title);
    await reader.unroute(url);
    await refreshOnReturn(reader);
    await expect(target).toHaveAttribute('data-page-link-id', item.id);
    await target.click();
    await expect(reader).toHaveURL((addr) => addr.pathname === toAppPath('/' + slug + '/details'));
  } finally {
    await context.close();
    await api(page, '/api/users/' + id, 'DELETE');
  }
});
