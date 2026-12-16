import { expect, test } from '@playwright/test';
import { csrfHeader, loggedIn } from '../helpers/apiContext';
import LoginPage from '../pages/LoginPage';
import ViewPage from '../pages/ViewPage';
import SearchView from '../pages/SearchView';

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
    for (let i = 0; i < 11; i++) await add('item-' + i, parent, 'page');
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
    await expect(search.getResultCards()).toHaveCount(1);
    const selected = search.getResultCards().first();
    await expect(selected).toContainText(warehouse);
    await expect(selected).not.toContainText('draft-');
    await expect(selected.locator('b')).toHaveText('报销');
    const chosen = await selected.getAttribute('data-testid');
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
    await page.goBack();
    await expect(search.getSearchInput()).toHaveValue('报销');
    const toggle = page.getByTestId('sidebar-toggle-button');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await search.getSearchInput().evaluate((input) => input.focus());
    await expect(search.getSearchInput()).not.toBeFocused();
    await toggle.click();
    await expect(search.getSearchInput()).toBeFocused();
    await expect(selected).toHaveAttribute('data-testid', chosen!);
    await page.reload();
    await expect(selected).toHaveAttribute('data-testid', chosen!);
    await expect(search.getResultCards()).toHaveCount(1);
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
