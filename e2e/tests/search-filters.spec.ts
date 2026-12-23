import { expect, test } from '@playwright/test';
import { createPageViaApi, csrfHeader, loggedIn } from '../helpers/apiContext';
import LoginPage from '../pages/LoginPage';
import ViewPage from '../pages/ViewPage';
import SearchView from '../pages/SearchView';
import { toAppPath } from '../pages/appPath';

test('finds the warehouse SOP by section and properties, then returns to the same results page', async ({
  page,
}) => {
  const stamp = Date.now();
  const api = await loggedIn();
  const headers = await csrfHeader(api);
  const tag = 'ops' + stamp;
  const title = 'SOP ' + stamp;
  const add = async (
    slug: string,
    parentId: string | null,
    kind: 'section' | 'page',
    status = 'approved',
  ) => {
    const created = await api.post('/api/pages', {
      headers,
      data: { parentId, slug, title: kind === 'section' ? '仓库 ' + stamp : title, kind },
    });
    expect(created.status()).toBe(201);
    const { id, version } = await created.json();
    if (kind === 'page') {
      const updated = await api.put('/api/pages/' + id, {
        headers,
        data: {
          version,
          title,
          slug,
          content: '申请报销流程',
          tags: [tag],
          properties: { owner: 'Alice', status, review_date: '2026-12-14' },
        },
      });
      expect(updated.ok()).toBeTruthy();
    }
    return id as string;
  };
  const warehouse = 'warehouse-' + stamp;
  try {
    const parent = await add(warehouse, null, 'section');
    await add('other-' + stamp, null, 'page');
    await add('draft-' + stamp, parent, 'page', 'draft');
    for (let i = 0; i < 20; i++) await add('item-' + i + '-' + 'x'.repeat(50), parent, 'page');
    await new LoginPage(page).loginViaApi(
      process.env.E2E_ADMIN_USER || 'admin',
      process.env.E2E_ADMIN_PASSWORD || 'admin',
    );
    const view = new ViewPage(page);
    await view.expectUserLoggedIn();
    await view.goto('/');
    await view.switchToSearchTab();
    const search = new SearchView(page);
    await search.enterSearchQuery('报销');
    await page.getByTestId('search-tags-accordion-trigger').click();
    await search.getTagFilter(tag).click();
    await page.getByTestId('search-filters-toggle').click();
    await page.getByTestId('search-filter-section').selectOption(parent);
    await page.getByTestId('search-filter-owner').fill('Alice');
    await page.getByTestId('search-filter-status').fill('approved');
    await page.getByTestId('search-filter-review_date').fill('2026-12-14');
    await page.getByTestId('search-filters-apply').click();
    await expect(search.getResultCards()).toHaveCount(10);
    await page.locator('.search__pagination button').last().click();
    await expect(page).toHaveURL((url) => url.searchParams.get('searchPage') === '2');
    await expect(search.getResultCards()).toHaveCount(10);
    const selected = search.getResultCards().nth(6);
    await expect(selected).toContainText(warehouse);
    await expect(selected).not.toContainText('draft-');
    await expect(selected.locator('b')).toHaveText('报销');
    const chosen = await selected.getAttribute('data-testid');
    const before = page.url();
    const panel = page
      .locator('#sidebar .custom-scrollbar')
      .filter({ has: search.getSearchInput() });
    await selected.scrollIntoViewIfNeeded();
    await expect(selected).toBeInViewport();
    const top = await panel.evaluate((el) => el.scrollTop);
    expect(top).toBeGreaterThan(0);
    await selected.click();
    await expect(page.locator('article')).toContainText('申请报销流程');
    await expect
      .poll(() =>
        page.evaluate(() =>
          [...(CSS.highlights.get('leafwiki-search-query') ?? [])].map((r) => r.toString()),
        ),
      )
      .toEqual(['报销']);
    await expect(page.getByTestId('toc-side-panel')).toHaveCount(0);
    await expect(page.getByTestId('toc-dropdown-version-history')).toBeVisible();
    await page.locator('article').click();
    await page.goBack();
    await expect(page).toHaveURL(before);
    await expect(search.getSearchInput()).toHaveValue('报销');
    await expect(selected).toBeFocused();
    await expect(panel).toHaveJSProperty('scrollTop', top);
    expect(await panel.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    const toggle = page.getByTestId('sidebar-toggle-button');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await search.getSearchInput().evaluate((input) => input.focus());
    await expect(search.getSearchInput()).not.toBeFocused();
    await toggle.click();
    await expect(search.getSearchInput()).toBeFocused();
    await expect(selected).toHaveAttribute('data-testid', chosen!);
    await page.setViewportSize({ width: 320, height: 640 });
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await toggle.click();
    await expect(selected).toHaveAttribute('data-testid', chosen!);
    await selected.scrollIntoViewIfNeeded();
    await expect(selected).toBeInViewport();
    const mobileTop = await panel.evaluate((el) => el.scrollTop);
    expect(mobileTop).toBeGreaterThan(0);
    await selected.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('article')).toContainText('申请报销流程');
    await page.goBack();
    await expect(page).toHaveURL(before);
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(selected).toBeFocused();
    await expect(selected).toBeInViewport();
    await expect(panel).toHaveJSProperty('scrollTop', mobileTop);
    expect(await panel.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.reload();
    await expect(selected).toHaveAttribute('data-testid', chosen!);
    await expect(search.getResultCards()).toHaveCount(10);
    await page.getByTestId('search-filters-toggle').click();
    await expect(page.getByTestId('search-filter-section')).toHaveValue(parent);
    await expect(page.getByTestId('search-filter-owner')).toHaveValue('Alice');
    await expect(page.getByTestId('search-filter-status')).toHaveValue('approved');
    await expect(page.getByTestId('search-filter-review_date')).toHaveValue('2026-12-14');
    await page.getByTestId('search-filters-reset').click();
    await expect(search.getResultCards()).toHaveCount(10);
    expect(new URL(page.url()).searchParams.has('searchPage')).toBeFalsy();
    expect(new URL(page.url()).searchParams.get('tags')).toBe(tag);
  } finally {
    await api.dispose();
  }
});

test('returning from a same-page match reopens the drawer only for that visit', async ({
  page,
}) => {
  const api = await loggedIn();
  const stamp = Date.now();
  const slug = 'same-' + stamp;
  const phrase = 'content' + stamp;
  const other = 'other' + stamp;
  const id = await createPageViaApi(api, { title: 'Same page', slug, content: phrase });
  await createPageViaApi(api, { title: other, slug: other, content: 'No match.' });
  await api.dispose();
  await page.setViewportSize({ width: 390, height: 760 });
  await new LoginPage(page).loginViaApi(
    process.env.E2E_ADMIN_USER || 'admin',
    process.env.E2E_ADMIN_PASSWORD || 'admin',
  );
  await page.goto(toAppPath('/' + slug));
  await expect(page.locator('article')).toContainText(phrase);
  const toggle = page.getByTestId('sidebar-toggle-button');
  await toggle.click();
  await new ViewPage(page).switchToSearchTab();
  const search = new SearchView(page);
  await search.enterSearchQuery(phrase);
  const card = page.getByTestId('search-result-card-' + id);
  await card.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  // The quota can run out while reading. Back, Escape and the next
  // navigation must keep working even if preferences cannot be saved.
  await page.evaluate(() => {
    const save = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (/^(leafwiki-sidebar|leafwiki-tree-open-node-ids|scroll:visit:)/.test(key)) {
        throw new DOMException('Quota exceeded', 'QuotaExceededError');
      }
      save.call(this, key, value);
    };
  });
  await page.goBack();
  await expect(card).toBeFocused();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');

  await page.keyboard.press('Escape');
  await page.getByTestId('knowledge-search').click();
  const dialog = page.getByTestId('knowledge-search-dialog');
  await dialog.getByRole('combobox').fill(other);
  await dialog.getByRole('option').filter({ hasText: other }).click();
  await expect(page.locator('article')).toContainText('No match.');
  await page.goBack();
  await expect(page.locator('article')).toContainText(phrase);
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
});
