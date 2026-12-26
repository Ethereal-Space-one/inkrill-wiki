import { expect, test } from '@playwright/test';
import { adminPassword, adminUser, createPageViaApi, loggedIn } from '../helpers/apiContext';
import LoginPage from '../pages/LoginPage';
import SearchView from '../pages/SearchView';
import ViewPage from '../pages/ViewPage';
import { toAppPath } from '../pages/appPath';

// Only the initial partial status is simulated. The Go tests reproduce a
// broken file on disk. This browser test keeps the test wiki intact and
// exercises the real admin rescan, polling, and refresh of the same query.
test('an admin retries an incomplete index and sees refreshed results', async ({ page }) => {
  const stamp = Date.now();
  const token = `indexretry${stamp}`;
  const api = await loggedIn();
  const addPage = (name: string) =>
    createPageViaApi(api, {
      slug: `retry-${name}-${stamp}`,
      title: `Retry ${name} ${stamp}`,
      content: `A page containing ${token}.`,
    });

  try {
    await addPage('first');
    await new LoginPage(page).loginViaApi(adminUser, adminPassword);
    const view = new ViewPage(page);
    await view.expectUserLoggedIn();
    await view.goto('/');
    const statusUrl = '**/api/search/status';
    await page.route(statusUrl, (route) =>
      route.fulfill({
        json: { active: false, indexed: 99, failed: 1, finished_at: '2025-01-01T00:00:00Z' },
      }),
    );
    await view.switchToSearchTab();
    const search = new SearchView(page);
    await search.enterSearchQuery(token);
    await expect(search.getResultCards()).toHaveCount(1);
    const notice = page.getByTestId('search-index-status');
    await expect(notice).toContainText(/99.*1/);
    const timestamp = page.getByTestId('search-index-time');
    await expect(timestamp).toContainText('Last rebuild attempt');

    await addPage('second');
    await page.unroute(statusUrl);
    const accepted = page.waitForResponse(
      (response) =>
        response.url().endsWith('/api/admin/resync') && response.request().method() === 'POST',
    );
    const completed = page.waitForResponse(
      async (response) =>
        response.url().endsWith('/api/admin/resync/status') &&
        response.ok() &&
        (await response.json()).done === true,
    );
    await page.getByTestId('retry-search-index').click();
    expect((await accepted).status()).toBe(202);
    const job = await (await completed).json();
    expect(job).toMatchObject({ running: false, phase: 'search' });
    expect(job.error).toBeUndefined();
    await expect(notice).toHaveCount(0);
    await expect(timestamp).toContainText('Last index rebuild');
    await expect(timestamp.locator('time')).not.toHaveAttribute('datetime', '2025-01-01T00:00:00Z');
    await expect(search.getSearchInput()).toHaveValue(token);
    await expect(search.getResultCards()).toHaveCount(2);
  } finally {
    await api.dispose();
  }
});

test('refreshing the list and rescanning local files are separate admin actions', async ({
  page,
}) => {
  await new LoginPage(page).loginViaApi(adminUser, adminPassword);
  const view = new ViewPage(page);
  await view.expectUserLoggedIn();
  await view.goto('/');
  await view.switchToExplorerTab();
  const calls: string[] = [];
  page.on('request', (request) => {
    if (
      request.method() === 'POST' &&
      /[/]api[/]admin[/](backup[/]pull|resync)$/.test(request.url())
    )
      calls.push(new URL(request.url()).pathname);
  });
  const menu = page.getByTestId('tree-view-action-button-tree-overflow');
  await menu.click();
  const refresh = page.getByTestId('tree-view-action-button-refresh');
  await expect(refresh).toHaveAccessibleName('Refresh list');
  const reloaded = page.waitForResponse((resp) => resp.url().endsWith('/api/tree') && resp.ok());
  await refresh.click();
  await reloaded;
  await menu.click();
  await expect(refresh).toBeEnabled();
  expect(calls).toEqual([]);
  await expect(page.getByTestId('tree-view-action-button-pull')).toHaveCount(0);
  const done = page.waitForResponse(
    async (resp) =>
      resp.url().endsWith('/api/admin/resync/status') &&
      resp.ok() &&
      (await resp.json()).done === true,
  );
  await page.getByRole('menuitem', { name: 'Rescan files and rebuild index' }).click();
  await done;
  await menu.click();
  await expect(refresh).toBeEnabled();
  expect(calls).toEqual([toAppPath('/api/admin/resync')]);
});

test('reopening the admin menu follows live Git availability after a partial pull', async ({
  page,
}) => {
  await new LoginPage(page).loginViaApi(adminUser, adminPassword);
  const view = new ViewPage(page);
  await view.expectUserLoggedIn();
  await view.goto('/');
  await view.switchToExplorerTab();
  // The real server starts with Git disabled. Simulate a backup becoming
  // available after startup, then being disabled while the wiki is open.
  let enabled = true;
  await page.route('**/api/admin/backup/status', (route) => route.fulfill({ json: { enabled } }));
  await page.route('**/api/admin/backup/pull', (route) =>
    route.fulfill({
      status: 500,
      json: {
        error: {
          code: 'backup_pull_incomplete',
          message: 'Git pull failed',
          template: 'git pull incomplete',
        },
      },
    }),
  );
  const menu = page.getByTestId('tree-view-action-button-tree-overflow');
  const pull = page.getByTestId('tree-view-action-button-pull');
  await menu.click();
  await pull.click();
  await expect(page.getByText(/Git pull failed.*Rescan files and rebuild index/)).toBeVisible();
  await expect(page.getByRole('menu')).toHaveCount(0);
  enabled = false;
  const checked = page.waitForResponse((response) =>
    response.url().endsWith('/api/admin/backup/status'),
  );
  await menu.click();
  expect(await (await checked).json()).toMatchObject({ enabled: false });
  await expect(pull).toHaveCount(0);
  await expect(page.getByTestId('tree-view-action-button-rescan')).toBeEnabled();
});
