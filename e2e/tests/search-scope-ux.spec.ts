import { type Page, expect, test } from '@playwright/test';
import { adminPassword, adminUser, createPageViaApi, csrfHeader } from '../helpers/apiContext';
import LoginPage from '../pages/LoginPage';
import SearchView from '../pages/SearchView';
import ViewPage from '../pages/ViewPage';
import { toAppPath } from '../pages/appPath';

async function taggedPage(page: Page, slug: string, title: string, tag: string) {
  const headers = await csrfHeader(page.request);
  const created = await page.request.post(toAppPath('/api/pages'), {
    headers,
    data: { title, slug, parentId: null, kind: 'page' },
  });
  expect(created.status()).toBe(201);
  const { id, version } = await created.json();
  const edited = await page.request.put(toAppPath('/api/pages/' + id), {
    headers,
    data: { title, slug, version, content: title, tags: [tag] },
  });
  expect(edited.ok()).toBeTruthy();
}

test('quick search opens the same global results without losing the previous tag search', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await new LoginPage(page).authenticateViaApi(adminUser, adminPassword);
  const stamp = Date.now();
  const slug = 'retrospective-' + stamp;
  const term = 'welcome' + stamp;
  const tag = '复盘' + stamp;
  await taggedPage(page, slug, '项目复盘', tag);
  const target = await createPageViaApi(page.request, {
    title: 'Welcome',
    slug: 'intro-' + stamp,
    content: term,
  });
  await page.goto(toAppPath('/' + slug));
  await page.getByTestId('document-info').click();
  await page.getByRole('dialog').getByRole('button', { name: tag }).click();
  const search = new SearchView(page);
  const input = search.getSearchInput();
  const trigger = page.getByTestId('knowledge-search');
  const dialog = page.getByTestId('knowledge-search-dialog');
  await expect(search.getResultCards()).toHaveCount(1);
  await expect(input).toHaveAttribute('placeholder', 'Search within filters');
  await expect(trigger).toHaveText('Quick search');
  await input.fill(term);
  await expect(page.getByTestId('search-start-over')).toBeVisible();
  const filtered = page.url();
  expect(new URL(filtered).searchParams.get('tags')).toBe(tag);
  await trigger.click();
  await expect(dialog.getByTestId('knowledge-scope-hint')).toBeVisible();
  await dialog.getByRole('combobox').press('Escape');
  await expect(trigger).toBeFocused();
  await expect(page).toHaveURL(filtered);
  await trigger.click();
  await dialog.getByRole('combobox').fill(term);
  const all = dialog.getByTestId('knowledge-filters');
  await expect(all).toContainText('(1)');
  await all.click();
  await expect(input).toBeFocused();
  await expect(input).toHaveValue(term);
  await expect(search.getResultCards()).toHaveCount(1);
  const card = page.getByTestId('search-result-card-' + target);
  await expect(card).toBeVisible();
  expect(new URL(page.url()).searchParams.has('tags')).toBe(false);
  await card.click();
  await expect(page.locator('article')).toContainText(term);
  await page.goBack();
  await expect(card).toBeFocused();
  await page.goBack();
  await expect(page).toHaveURL(filtered);
  await expect(page.getByTestId('search-start-over')).toBeVisible();
  await page.getByTestId('search-start-over').click();
  await expect(card).toBeVisible();
});

test('the focused field and active result stay in view past expanded filters', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 620 });
  await new LoginPage(page).authenticateViaApi(adminUser, adminPassword);
  const term = 'product' + Date.now();
  for (let i = 0; i < 8; i++) {
    await taggedPage(page, term + '-' + i, term + ' 产品资料 ' + i, '产品标签' + i);
  }
  await page.goto(toAppPath('/'));
  await new ViewPage(page).switchToSearchTab();
  const search = new SearchView(page);
  const input = search.getSearchInput();
  await search.enterSearchQuery(term);
  const cards = search.getResultCards();
  await expect(cards).toHaveCount(8);
  await page.getByTestId('search-filters-toggle').click();
  await page.getByTestId('search-tags-accordion-trigger').click();
  await expect(search.getTagFilters()).toHaveCount(8);
  await input.focus();
  let index = 0;
  for (const i of [0, 1, 2, 3, 4, 5, 6, 7, 7, 6, 5, 4, 3, 2, 1, 0]) {
    // A boundary key must also reveal a card hidden by a filter expansion
    // or by scrolling back up to inspect the filters.
    if (i === index) {
      await page.locator('.search__scroll').evaluate((panel) => (panel.scrollTop = 0));
    }
    await input.press(i > index || (i === index && i === 7) ? 'ArrowDown' : 'ArrowUp');
    index = i;
    await expect(input).toBeFocused();
    await expect(input).toBeInViewport({ ratio: 0.99 });
    const selected = cards.nth(i);
    await expect(selected).toHaveClass(/search-result-card--selected/);
    await expect
      .poll(() =>
        selected.evaluate((item) => {
          const { top, bottom, x, width } = item.getBoundingClientRect();
          return [top + 2, bottom - 2].every((y) =>
            item.contains(document.elementFromPoint(x + width / 2, y)),
          );
        }),
      )
      .toBe(true);
  }
  const path = await cards.first().getAttribute('href');
  await input.press('Enter');
  await expect(page).toHaveURL(new URL(path!, page.url()).href);
});
