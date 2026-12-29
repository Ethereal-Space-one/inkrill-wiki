import { randomUUID } from 'node:crypto';
import { type Page, expect, test } from '@playwright/test';
import { browserFetch, expectOk } from '../helpers/api';
import { uploadAttachmentViaApi } from '../helpers/apiContext';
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
  const section = list.getByRole('button', { name: 'Add Section', exact: true });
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
    await expect(section).toBeVisible();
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
  await section.click();
  await expect(page.getByTestId('add-page-destination')).toContainText('使用指南');
  await page.getByTestId('add-page-dialog-button-cancel').click();
  await expect(section).toBeFocused();
  await action.click();
  await expect(page.getByTestId('add-page-destination')).toContainText('使用指南');
});

test('choosing a parent previews conversion and creates only in the selected location', async ({
  page,
  browserName,
}) => {
  await loginEditor(page);
  const root = 'root-' + randomUUID().slice(0, 8);
  const id = await add(page, 'section', root, '项目');
  const owner = 'Guide ' + root;
  const content = '保留这段正文';
  const parent = await add(page, 'page', 'manual', owner, id, content);
  const api = toAppPath('/api/pages/' + parent);
  const filename = '评审纪要.txt';
  await uploadAttachmentViaApi(page.request, parent, filename);
  await page.goto(toAppPath('/' + root + '/manual'));
  const node = page.getByTestId('tree-node-' + parent);
  const parentLink = page.getByTestId('tree-node-link-' + parent);
  // Start with a keyboard action. Scripted focus alone need not establish
  // :focus-visible, the same condition that reveals the row's controls.
  await page.getByTestId('tree-view-action-button-locate').press('Enter');
  await expect(parentLink).toBeFocused();
  const addChild = node.getByTestId('tree-view-action-button-add');
  await expect(addChild).toHaveAccessibleName(new RegExp(owner));
  // Option+Tab includes buttons in macOS WebKit's native tab order.
  const tab = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab';
  await page.keyboard.press(tab);
  await expect(addChild).toBeFocused();
  await addChild.press('Enter');
  const note = page.getByTestId('add-page-conversion');
  const location = page.getByTestId('add-page-destination');
  const change = page.getByTestId('add-page-change-parent');
  const search = page.getByRole('dialog').getByRole('combobox');
  const submit = page.getByTestId('add-page-dialog-button-no-redirect');
  await expect(note).toContainText(owner);
  await page.keyboard.press('Escape');
  await expect(note).toHaveCount(0);
  await expect(parentLink).toBeFocused();
  expect((await (await page.request.get(api)).json()).kind).toBe('page');

  await page
    .getByTestId('sidebar')
    .getByRole('button', { name: 'Create a top-level page' })
    .click();
  await expect(location).toContainText('Top Level');
  await expect(note).toHaveCount(0);
  await page.getByTestId('add-page-title-input').fill('Checklist');
  await change.click();
  await expect(submit).toBeDisabled();
  await search.press('Escape');
  await expect(change).toBeFocused();
  await expect(location).toContainText('Top Level');
  await change.click();
  await page.getByTestId('add-page-title-input').press('Escape');
  await expect(change).toBeFocused();
  await expect(search).toHaveCount(0);
  await expect(page.getByTestId('add-page-title-input')).toHaveValue('Checklist');
  await change.click();
  await search.fill(owner);
  await search.press('Enter');
  await expect(location).toContainText('项目 / ' + owner);
  await expect(note).toContainText(owner);
  await expect(page.getByTestId('add-page-path-display')).toContainText(
    '/' + root + '/manual/checklist',
  );
  const response = page.waitForResponse(
    (r) => new URL(r.url()).pathname === toAppPath('/api/pages') && r.request().method() === 'POST',
  );
  await submit.click();
  const saved = await response;
  expect(saved.status()).toBe(201);
  expect((await saved.json()).path).toBe(root + '/manual/checklist');
  await expect(change).toHaveCount(0);
  expect(await (await page.request.get(api)).json()).toMatchObject({ kind: 'section', content });
  const file = await page.request.get(toAppPath('/assets/' + parent + '/' + filename));
  expect(await file.text()).toBe('hello');
  const list = page.locator('article .child-list__section');
  await expect(list.getByRole('link', { name: 'Checklist' })).toBeVisible();
  await expect(list.getByRole('button', { name: 'Add Section' })).toBeVisible();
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
