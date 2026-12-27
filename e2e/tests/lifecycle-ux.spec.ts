import { randomUUID } from 'node:crypto';
import { type Page, expect, test } from '@playwright/test';
import { csrfHeader } from '../helpers/apiContext';
import LoginPage from '../pages/LoginPage';
import TreeView from '../pages/TreeView';
import ViewPage from '../pages/ViewPage';
import { toAppPath } from '../pages/appPath';

async function signIn(page: Page) {
  await new LoginPage(page).loginViaApi(
    process.env.E2E_ADMIN_USER || 'admin',
    process.env.E2E_ADMIN_PASSWORD || 'admin',
  );
}

async function create(page: Page, slug: string, title: string, parentId: string | null = null) {
  const response = await page.request.post(toAppPath('/api/pages'), {
    headers: await csrfHeader(page.request),
    data: { kind: parentId ? 'page' : 'section', title, slug, parentId },
  });
  expect(response.ok()).toBeTruthy();
  return (await response.json()).id as string;
}

function trackMutations(page: Page) {
  const mutations: string[] = [];
  page.on('request', (req) => {
    const url = new URL(req.url());
    if (
      req.method() !== 'GET' &&
      /\/api\/pages(?:$|\/)/.test(url.pathname) &&
      !url.pathname.endsWith('/collaboration')
    )
      mutations.push(req.method() + ' ' + url.pathname);
  });
  return mutations;
}

test('creation waits for a title and rechecks a missing path after a failed lookup', async ({
  page,
}) => {
  await signIn(page);
  const tree = new TreeView(page);
  const slug = 'manual-' + randomUUID().slice(0, 8);
  const writes = trackMutations(page);
  await tree.clickRootAddButton();
  await page.getByTestId('add-page-title-input').fill('   ');
  await page.getByTestId('add-page-address-toggle').click();
  await page.getByTestId('add-page-slug-input').fill(slug);
  await expect(page.getByTestId('add-page-path-display')).toContainText('/' + slug);
  await expect(page.getByTestId('add-page-dialog-button-confirm')).toBeDisabled();
  await page.keyboard.press('Escape');
  await page.goto(toAppPath('/' + slug));
  const createButton = page.getByTestId('page404-create-page-button');
  await expect(createButton).toBeVisible();
  await page.route(
    '**/api/pages/lookup?*',
    (route) => route.fulfill({ status: 503, json: { error: 'offline' } }),
    { times: 1 },
  );
  await createButton.click();
  const confirm = page.getByTestId('create-page-by-path-dialog-button-confirm');
  await expect(page.getByTestId('path-lookup-retry')).toBeVisible();
  await expect(confirm).toBeDisabled();
  await page.getByTestId('path-lookup-retry').click();
  await expect(confirm).toBeEnabled();
  await page.keyboard.press('Escape');
  await expect(confirm).toHaveCount(0);
  expect(writes).toEqual([]);
});

test('moving, copying, sorting and deleting show the destination and cancel without writing', async ({
  page,
}) => {
  await signIn(page);
  const stamp = randomUUID().slice(0, 8);
  const slug = 'north-' + stamp;
  const target = 'south-' + stamp;
  const commonTitle = 'Warehouse ' + stamp;
  const north = await create(page, slug, commonTitle);
  await create(page, target, commonTitle);
  const first = await create(page, 'stock', 'Stock ' + stamp, north);
  await create(page, 'ledger', 'Ledger ' + stamp, north);
  const path = toAppPath('/' + slug + '/stock');
  await page.goto(path);
  await expect(page.getByTestId('tree-node-' + first)).toBeVisible();
  const writes = trackMutations(page);
  const openAction = async (id: string, action: string) => {
    const row = page.getByTestId('tree-node-' + id);
    await row.hover();
    await row.getByTestId('tree-view-action-button-open-more-actions').click();
    await page.getByTestId('tree-view-action-button-' + action).click();
  };
  const cancel = async () => {
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page).toHaveURL((url) => url.pathname === path);
  };

  await openAction(first, 'move');
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('option').filter({ hasText: 'Stock ' + stamp })).toHaveCount(0);
  const targets = dialog.getByRole('option').filter({ hasText: commonTitle });
  await expect(targets).toHaveCount(2);
  await expect(targets.filter({ hasText: '/' + target })).toHaveCount(1);
  const search = dialog.getByRole('combobox');
  await search.fill('/' + target);
  await search.press('Enter');
  const preview = dialog.getByTestId('move-page-preview');
  await expect(preview).toContainText('/' + slug + '/stock');
  await expect(preview).toContainText('/' + target + '/stock');
  await cancel();

  await new ViewPage(page).clickCopyPageButton();
  await page.getByTestId('copy-page-address-toggle').click();
  const copySlug = page.getByTestId('copy-page-dialog-slug-input');
  await copySlug.fill('ledger');
  const copy = page.getByTestId('copy-page-dialog-button-confirm');
  await expect(copy).toBeDisabled();
  await copySlug.fill('stock-backup');
  await expect(copy).toBeEnabled();
  await expect(page.getByTestId('copy-page-path-display')).toContainText(
    '/' + slug + '/stock-backup',
  );
  await cancel();

  await openAction(north, 'sort');
  const titles = dialog.locator('[data-testid^="sort-page-title-"]');
  await expect(titles).toHaveCount(2);
  const original = await titles.allTextContents();
  const down = dialog.getByRole('button', { name: 'Move ' + original[0] + ' down', exact: true });
  await down.press('Enter');
  await expect(titles).toHaveText([...original].reverse());
  await expect(
    dialog.getByRole('button', { name: 'Move ' + original[0] + ' up', exact: true }),
  ).toBeFocused();
  await cancel();

  await openAction(north, 'delete');
  await expect(page.getByTestId('delete-page-path')).toHaveText('/' + slug);
  await expect(page.getByTestId('delete-page-dialog-scope')).toContainText('3 pages');
  await expect(page.getByTestId('delete-page-dialog-button-confirm')).toBeDisabled();
  await cancel();
  expect(writes).toEqual([]);
});
