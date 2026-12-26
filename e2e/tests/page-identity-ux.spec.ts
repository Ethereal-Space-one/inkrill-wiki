import { randomUUID } from 'node:crypto';
import { type Page, expect, test } from '@playwright/test';
import { browserFetch, expectOk } from '../helpers/api';
import { loginEditor } from '../helpers/visualEditor';
import { toAppPath } from '../pages/appPath';
import ViewPage from '../pages/ViewPage';

async function add(
  page: Page,
  kind: 'page' | 'section',
  slug: string,
  title: string,
  parentId: string | null = null,
  content?: string,
) {
  const { id, version } = expectOk(
    await browserFetch<{ id: string; version: string }>(page, toAppPath('/api/pages'), {
      method: 'POST',
      body: { kind, title, slug, parentId },
    }),
    'create fixture',
  );
  if (content) {
    expectOk(
      await browserFetch(page, toAppPath('/api/pages/' + id), {
        method: 'PUT',
        body: { version, title, slug, content, tags: [], properties: {} },
      }),
      'save fixture body',
    );
  }
  return id;
}

test('section overview keeps its actions in the heading and names aligned at 0, 3 and 30 children', async ({
  page,
}) => {
  await loginEditor(page);
  const root = 'overview-' + randomUUID();
  const id = await add(page, 'section', root, '使用指南');
  const list = page.locator('article .child-list__section');
  const links = list.getByRole('link');
  const heading = list.getByRole('heading');
  const action = list.getByRole('button', { name: 'Add Page', exact: true });
  let created = 0;
  await page.setViewportSize({ width: 1360, height: 840 });
  for (const count of [0, 3, 30]) {
    while (created < count) {
      ++created;
      await add(
        page,
        created === 2 ? 'section' : 'page',
        'chapter-' + created,
        '第' + created + '章',
        id,
      );
    }
    await page.goto(toAppPath('/' + root));
    await expect(action).toBeVisible();
    await expect(links).toHaveCount(count);
    // The live editor can finish mounting above the overview between two
    // browser calls. Compare both controls in the same layout frame.
    await expect(heading).toBeVisible();
    const [titleY, actionY] = await heading.or(action).evaluateAll((elements) =>
      elements.map((element) => {
        const box = element.getBoundingClientRect();
        return box.y + box.height / 2;
      }),
    );
    expect(Math.abs(titleY - actionY)).toBeLessThan(3);
    if (count) {
      const left = await links.evaluateAll((items) =>
        items.map((el) => el.querySelector('span')!.getBoundingClientRect().left),
      );
      expect(Math.max(...left) - Math.min(...left)).toBeLessThan(2);
    }
  }
  await page.setViewportSize({ width: 320, height: 720 });
  await expect(list).toBeVisible();
  expect(await list.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThan(2);
  await action.click();
  await expect(page.getByTestId('add-page-destination')).toContainText('使用指南');
});

test('a content hit keeps its parent and emphasis when transferred to sidebar filters', async ({
  page,
}) => {
  await loginEditor(page);
  const token = 'needle' + randomUUID().replaceAll('-', '').slice(0, 10);
  const root = 'project-' + randomUUID().slice(0, 8);
  const parent = await add(page, 'section', root, '项目手册');
  const id = await add(
    page,
    'page',
    'guide',
    '采购说明',
    parent,
    '请核对 ' + token + ' 采购清单。',
  );
  await page.goto(toAppPath('/' + root));
  await page.getByTestId('knowledge-search').click();
  const panel = page.getByTestId('knowledge-search-dialog');
  await panel.getByRole('combobox').fill(token);
  const hit = panel.getByRole('option').filter({ hasText: '采购说明' });
  const identity = '项目手册 · /' + root + '/guide';
  await expect(hit).toContainText(identity);
  await expect(hit.locator('b')).toHaveText(token);
  await page.getByTestId('knowledge-filters').click();
  const result = page.getByTestId('search-result-card-' + id);
  await expect(result).toContainText(identity);
  await expect(result.locator('b')).toHaveText(token);
  await expect(page.getByTestId('search-index-time')).toBeHidden();
  await page.getByTestId('search-syntax-help-button').click();
  await expect(page.getByTestId('search-syntax-help')).toContainText('review_date');
  await page.getByTestId('search-syntax-help-button').click();
  await page.getByTestId('search-filters-toggle').click();
  await page.getByTestId('search-filter-owner').fill('missing-' + token);
  await page.getByTestId('search-filters-apply').click();
  await expect(page.getByText('No results found.', { exact: true })).toBeVisible();
  await expect(page.locator('.search .browse-results__summary-count')).toHaveCount(0);
  await page.getByTestId('search-start-over').click();
  await expect(page.getByTestId('search-input')).toHaveValue(token);
  await expect(result).toBeVisible();
});

test('duplicate destinations are searchable by their full Chinese location and support manual addresses', async ({
  page,
}) => {
  await loginEditor(page);
  const stamp = randomUUID().slice(0, 8);
  const north = 'north-' + stamp;
  const south = 'south-' + stamp;
  const a = await add(page, 'section', north, '北区' + stamp);
  const b = await add(page, 'section', south, '南区' + stamp);
  const stock = '库存' + stamp;
  await add(page, 'section', 'stock', stock, a);
  await add(page, 'section', 'stock', stock, b);
  await add(page, 'page', 'guide', '仓储手册', a, '清点库存');
  await page.goto(toAppPath('/' + north + '/guide'));
  await expect(page.locator('article')).toContainText('清点库存');
  await new ViewPage(page).clickCopyPageButton();
  const dialog = page.getByRole('dialog');
  const search = dialog.getByRole('combobox');
  await search.fill(stock);
  await expect(dialog.getByRole('option')).toHaveCount(2);
  await expect(dialog).toContainText('北区' + stamp + ' / ' + stock);
  const target = '南区' + stamp + ' / ' + stock;
  await search.fill(target);
  await expect(dialog.getByRole('option')).toHaveCount(1);
  await search.press('Enter');
  await expect(page.getByTestId('copy-page-destination')).toContainText(target);
  await page.setViewportSize({ width: 360, height: 720 });
  const slug = page.getByTestId('copy-page-dialog-slug-input');
  await expect(slug).toBeHidden();
  await page.getByTestId('copy-page-address-toggle').click();
  await slug.fill('guide-backup');
  await expect(page.getByTestId('copy-page-path-display')).toContainText(
    '/' + south + '/stock/guide-backup',
  );
  expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThan(2);
  await page.getByTestId('copy-page-dialog-button-confirm').click();
  const targetPath = toAppPath('/' + south + '/stock/guide-backup');
  const targetEditor = toAppPath('/e/' + south + '/stock/guide-backup');
  await expect(page).toHaveURL((url) => [targetPath, targetEditor].includes(url.pathname));
  if (new URL(page.url()).pathname === targetEditor) await page.goto(targetPath);
  await expect(page.locator('article')).toContainText('清点库存');
});
