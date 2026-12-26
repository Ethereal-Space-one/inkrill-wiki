import { expect, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { browserFetch, expectOk, pageByPathUrl } from '../helpers/api';
import { adminPassword, adminUser } from '../helpers/apiContext';
import LoginPage from '../pages/LoginPage';
import { toAppPath } from '../pages/appPath';

test('dragging a long Chinese title reorders siblings without changing the open document after reload', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await new LoginPage(page).loginViaApi(adminUser, adminPassword);
  const root = 'sort-' + randomUUID().slice(0, 10);
  const create = (kind: 'section' | 'page', slug: string, title: string, parentId: string | null) =>
    browserFetch<{ id: string; version: string }>(page, toAppPath('/api/pages'), {
      method: 'POST',
      body: { kind, slug, title, parentId },
    }).then((response) => expectOk(response, 'create ' + slug));
  const section = await create('section', root, '西湖采风', null);
  const title = '从断桥到西泠桥，雨后清晨的水面倒影与沿岸建筑取景备忘';
  const slug = 'lakeshore';
  const content = '清晨沿着白堤散步。\n\n**第一站** 断桥';
  const sibling = await create('page', 'route', '行程安排', section.id);
  const source = await create('page', slug, title, section.id);
  expectOk(
    await browserFetch(page, toAppPath('/api/pages/' + source.id), {
      method: 'PUT',
      body: { title, slug, version: source.version, content, tags: [], properties: {} },
    }),
    'write lakeshore',
  );
  const path = root + '/' + slug;
  const route = toAppPath('/' + path);
  await page.goto(route);
  const link = page.getByTestId('tree-node-link-' + source.id);
  const target = page.getByTestId('tree-node-' + sibling.id);
  const checkDocument = async () => {
    await expect(page).toHaveURL((url) => url.pathname === route);
    await expect(link).toHaveAttribute('aria-current', 'page');
    await expect(link).toHaveText(title);
    await expect(page.locator('article')).toContainText('清晨沿着白堤散步。');
    await expect(page.locator('article strong')).toHaveText('第一站');
  };
  await checkDocument();
  await link.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
  await expect(link).toBeInViewport({ ratio: 0.99 });
  await expect(target).toBeInViewport({ ratio: 0.99 });
  const start = await link.boundingBox();
  const end = await target.boundingBox();
  if (!start || !end) throw new Error('Missing sibling rows');

  // Some sites prepend new pages. Drop in the opposite outer quarter of
  // the adjacent row, never its middle (which would create a subsection).
  const before = start.y > end.y;
  const x = start.x + start.width / 2;
  const y = start.y + start.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  try {
    await page.mouse.move(x + 10, y);
    await expect(page.locator('.tree-dnd__overlay')).toHaveText(title);
    await page.mouse.move(x, end.y + end.height * (before ? 0.125 : 0.875), { steps: 12 });
    await expect(
      target.locator('.tree-node__drop-line--' + (before ? 'top' : 'bottom')),
    ).toBeAttached();
  } catch (error) {
    await page.keyboard.press('Escape');
    await page.mouse.up();
    throw error;
  }
  const saved = page.waitForResponse(
    (response) =>
      response.request().method() === 'PUT' &&
      new URL(response.url()).pathname === toAppPath('/api/pages/' + section.id + '/sort'),
  );
  await page.mouse.up();
  expect((await saved).ok()).toBe(true);
  await expect(page.locator('.tree-dnd__overlay')).toHaveCount(0);
  await checkDocument();
  await page.reload();
  await checkDocument();
  await expect(target).toBeVisible();
  const [moved, other] = await Promise.all([link.boundingBox(), target.boundingBox()]);
  if (!moved || !other) throw new Error('Missing rows after reload');
  expect(moved.y < other.y).toBe(before);
  expect(
    expectOk(await browserFetch(page, toAppPath(pageByPathUrl(path))), 'read reordered document'),
  ).toMatchObject({ id: source.id, title, content });
});
