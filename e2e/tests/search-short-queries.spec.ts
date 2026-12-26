import { expect, test } from '@playwright/test';
import { createPageViaApi, loggedIn } from '../helpers/apiContext';
import EditPage from '../pages/EditPage';
import LoginPage from '../pages/LoginPage';
import SearchView from '../pages/SearchView';
import ViewPage from '../pages/ViewPage';
import { toAppPath } from '../pages/appPath';

const user = process.env.E2E_ADMIN_USER || 'admin';
const password = process.env.E2E_ADMIN_PASSWORD || 'admin';

async function createPage(slug: string, title: string, content: string) {
  const api = await loggedIn();
  await createPageViaApi(api, { title, slug, content });
  await api.dispose();
}

test.describe('Search: short queries and syntax help', () => {
  test.beforeEach(async ({ page }) => {
    await new LoginPage(page).loginViaApi(user, password);
    await new ViewPage(page).expectUserLoggedIn();
  });

  test('search retries distinguish an outage, a rebuilding index and a real zero', async ({
    page,
  }) => {
    const viewPage = new ViewPage(page);
    await viewPage.goto('/');
    await viewPage.switchToSearchTab();
    const search = new SearchView(page);
    const query = 'Unmatched' + Date.now();
    await page.route(
      '**/api/search?*',
      (route) =>
        route.fulfill({ status: 503, json: { code: 'search_unavailable', message: 'offline' } }),
      { times: 1 },
    );
    await search.enterSearchQuery(query);
    const issue = page.getByTestId('search-error');
    const count = page.locator('.browse-results__summary-count');
    const retry = page.getByTestId('search-retry');
    await expect(issue).toContainText('Search is unavailable');
    await expect(count).toHaveCount(0);
    await page.route(
      '**/api/search/status',
      (route) => route.fulfill({ json: { active: true, indexed: 0, failed: 0 } }),
      { times: 1 },
    );
    await retry.click();
    await expect(page.getByTestId('search-index-status')).toContainText('Indexing');
    await expect(count).toHaveCount(0);
    await retry.click();
    await expect(page.getByText('No results found.', { exact: true })).toBeVisible();
    // A real zero gets one empty message and a way forward, not a second count.
    await expect(count).toHaveCount(0);
    await expect(issue).toHaveCount(0);
    await expect(page.getByTestId('search-index-status')).toHaveCount(0);
    await expect(retry).toHaveCount(0);
    await expect(search.getSearchInput()).toHaveValue(query);
    await page.getByRole('button', { name: 'Clear and try another keyword' }).click();
    await expect(search.getSearchInput()).toHaveValue('');
    await expect(search.getSearchInput()).toBeFocused();
    await expect(page.getByText('No results found.', { exact: true })).toHaveCount(0);
  });

  test('retry recovers a search results page that no longer exists', async ({ page }) => {
    const stamp = Date.now();
    const title = 'Paging fixture ' + stamp;
    const query = 'Pagedprobe' + stamp;
    await createPage('paging-' + stamp, title, query);
    const view = new ViewPage(page);
    await view.goto('/');
    await view.switchToSearchTab();
    const search = new SearchView(page);
    const offsets: string[] = [];
    await page.route('**/api/search?*', async (route) => {
      const params = new URL(route.request().url()).searchParams;
      if (params.get('q') !== query) return route.continue();
      offsets.push(params.get('offset') ?? '');
      if (offsets.length === 1) {
        const response = await route.fetch();
        await route.fulfill({ response, json: { ...(await response.json()), count: 12 } });
      } else if (offsets.length === 2) {
        await route.fulfill({
          status: 503,
          json: { code: 'search_unavailable', message: 'offline' },
        });
      } else {
        await route.continue();
      }
    });
    await search.enterSearchQuery(query);
    await page.getByRole('button', { name: 'Next →' }).click();
    const retry = page.getByTestId('search-retry');
    await retry.click();
    await expect(search.getResultCards().filter({ hasText: title })).toBeVisible();
    await expect(search.getSearchInput()).toBeFocused();
    expect(new URL(page.url()).searchParams.has('searchPage')).toBeFalsy();
    await expect(page.getByRole('button', { name: 'Next →' })).toHaveCount(0);
    expect(offsets).toEqual(['0', '10', '10', '0']);
  });

  test('a two-character query finds a page, one character shows the hint', async ({ page }) => {
    const stamp = Date.now();
    const title = `Short Query ${stamp}`;
    await createPage(`short-query-${stamp}`, title, 'The value of Pi is roughly 3.14.');

    const viewPage = new ViewPage(page);
    await viewPage.goto('/');
    await viewPage.switchToSearchTab();
    const searchView = new SearchView(page);

    await searchView.enterSearchQuery('Pi');
    await expect(searchView.getResultCards().filter({ hasText: title })).toBeVisible();
    await expect(searchView.getMinLengthHint()).toHaveCount(0);

    await searchView.enterTooShortSearchQuery('P');
    await expect(
      page.getByRole('status').filter({ has: searchView.getMinLengthHint() }),
    ).toBeVisible();
    await expect(searchView.getResultCards()).toHaveCount(0);
    await expect(searchView.getResultsList()).toHaveCount(0);
    await expect(page.locator('.search__result-summary')).toHaveCount(0);

    // Whitespace does not count towards the minimum.
    await searchView.enterTooShortSearchQuery(' P ');
    await expect(searchView.getResultCards()).toHaveCount(0);

    // Back to two characters: results return, the hint goes away.
    await searchView.enterSearchQuery('Pi');
    await expect(searchView.getResultCards().filter({ hasText: title })).toBeVisible();
    await expect(searchView.getMinLengthHint()).toHaveCount(0);
  });

  test('the ? button toggles the syntax help, Escape closes it and refocuses ?', async ({
    page,
  }) => {
    const viewPage = new ViewPage(page);
    await viewPage.goto('/');
    await viewPage.switchToSearchTab();
    const searchView = new SearchView(page);
    const button = searchView.getSyntaxHelpButton();

    await expect(button).toHaveAttribute('aria-expanded', 'false');
    await expect(searchView.getSyntaxHelpPanel()).toBeHidden();

    await searchView.openSyntaxHelp();
    await expect(button).toHaveAttribute(
      'aria-controls',
      (await searchView.getSyntaxHelpPanel().getAttribute('id')) ?? '',
    );

    await page.keyboard.press('Escape');
    await expect(searchView.getSyntaxHelpPanel()).toBeHidden();
    await expect(button).toHaveAttribute('aria-expanded', 'false');
    await expect(button).toBeFocused();

    // Second click closes it again; typing keeps it open.
    await searchView.openSyntaxHelp();
    await searchView.enterSearchQuery('title:foo');
    await expect(searchView.getSyntaxHelpPanel()).toBeVisible();
    // Escape from the search input closes it too.
    await searchView.getSearchInput().focus();
    await page.keyboard.press('Escape');
    await expect(searchView.getSyntaxHelpPanel()).toBeHidden();
    await expect(button).toBeFocused();

    await searchView.openSyntaxHelp();
    await button.click();
    await expect(button).toHaveAttribute('aria-expanded', 'false');
    await expect(searchView.getSyntaxHelpPanel()).toBeHidden();
  });

  test('on the history page the first Escape closes the help, the second leaves history', async ({
    page,
  }) => {
    const stamp = Date.now();
    const slug = `short-query-history-${stamp}`;
    await createPage(slug, `Short Query History ${stamp}`, 'Some content for history.');

    const viewPage = new ViewPage(page);
    await viewPage.goto(`/${slug}`);
    if (process.env.E2E_COLLABORATION === '1' && process.env.E2E_INLINE_EDITING === '1') {
      // The inline toolbar uses a drawer. Visit the standalone history route directly.
      await page.goto(toAppPath('/history/' + slug));
      await expect(page.getByTestId('page-history-page-content')).toBeVisible();
    } else {
      await viewPage.openCurrentPageHistory();
    }
    await expect.poll(() => new URL(page.url()).pathname).toContain(`/history/${slug}`);

    await viewPage.switchToSearchTab();
    const searchView = new SearchView(page);
    await searchView.openSyntaxHelp();

    await page.keyboard.press('Escape');
    await expect(searchView.getSyntaxHelpPanel()).toBeHidden();
    await expect(searchView.getSyntaxHelpButton()).toBeFocused();
    await expect(page.getByTestId('page-history-page-content')).toBeVisible();
    expect(new URL(page.url()).pathname).toContain(`/history/${slug}`);

    await page.keyboard.press('Escape');
    await expect.poll(() => new URL(page.url()).pathname).not.toContain('/history/');
    await expect(page.locator('article')).toBeVisible();
  });

  test('in the editor, Escape closes the CodeMirror search panel and leaves the help open', async ({
    page,
  }) => {
    test.skip(
      process.env.E2E_COLLABORATION === '1' && process.env.E2E_INLINE_EDITING === '1',
      'The CodeMirror replace panel is only available in the standalone editor.',
    );
    const stamp = Date.now();
    const slug = `short-query-editor-${stamp}`;
    await createPage(slug, `Short Query Editor ${stamp}`, 'Editor content.');

    const viewPage = new ViewPage(page);
    await viewPage.goto(`/${slug}`);
    await viewPage.clickEditPageButton();
    await viewPage.switchToSearchTab();
    const searchView = new SearchView(page);
    await searchView.openSyntaxHelp();

    const editPage = new EditPage(page);
    await editPage.openReplacePanel();
    await editPage.closeSearchPanelWithEscape();
    await editPage.expectEditorStillOpen();
    await expect(searchView.getSyntaxHelpPanel()).toBeVisible();
  });
});
