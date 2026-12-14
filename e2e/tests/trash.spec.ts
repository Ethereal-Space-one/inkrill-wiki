import test, { expect, type Page } from '@playwright/test';
import AddPageDialog from '../pages/AddPageDialog';
import DeletePageDialog from '../pages/DeletePageDialog';
import LoginPage from '../pages/LoginPage';
import TreeView from '../pages/TreeView';
import ViewPage from '../pages/ViewPage';
import { toAppPath } from '../pages/appPath';

async function addPage(page: Page, title: string) {
  const tree = new TreeView(page);
  await tree.clickRootAddButton();
  const dialog = new AddPageDialog(page);
  await dialog.fillTitle(title);
  await dialog.submitWithoutRedirect();
  await tree.clickPageByTitle(title);
  expect(await new ViewPage(page).getTitle()).toBe(title);
}

async function moveToTrash(page: Page) {
  const done = page.waitForResponse(
    (r) => r.url().includes('/api/pages/') && r.request().method() === 'DELETE',
  );
  await new ViewPage(page).clickDeletePageButton();
  const dialog = new DeletePageDialog(page);
  await dialog.waitForVisible();
  await dialog.confirmDeletion();
  expect((await done).status()).toBe(200);
}

test.beforeEach(async ({ page }) => {
  await new LoginPage(page).loginViaApi(
    process.env.E2E_ADMIN_USER || 'admin',
    process.env.E2E_ADMIN_PASSWORD || 'admin',
  );
  await new ViewPage(page).expectUserLoggedIn();
});

test('restore after a path conflict keeps the replacement and reopens the original page', async ({
  page,
}) => {
  const title = 'Trash Restore ' + Date.now();
  await addPage(page, title);
  const originalURL = page.url();
  await moveToTrash(page);
  await page.goto(toAppPath('/'));
  await addPage(page, title);
  expect(page.url()).toBe(originalURL);
  await page.goto(toAppPath('/settings/trash'));
  await page.getByTestId('trash-search').fill(title);
  const row = page.getByTestId(/^trash-item-/).filter({ hasText: title });
  await row.getByTestId(/^trash-restore-/).click();
  const submit = page.getByTestId('trash-confirm-restore');
  await submit.click();
  await expect(page.getByRole('alertdialog').getByRole('alert')).toContainText('path is in use');
  await page.getByTestId('trash-restore-parent').selectOption('root');
  const slug = 'recovered-' + Date.now();
  await page.getByTestId('trash-restore-slug').fill(slug);
  await submit.click();
  await expect(row).toHaveCount(0);
  await page.getByTestId('trash-open-restored').click();
  await expect(page).toHaveURL(toAppPath('/' + slug));
  expect(await new ViewPage(page).getTitle()).toBe(title);
  await page.goto(originalURL);
  expect(await new ViewPage(page).getTitle()).toBe(title);
});

test('purge requires confirmation and stays deleted after reload', async ({ page }) => {
  const title = 'Trash Purge ' + Date.now();
  await addPage(page, title);
  await moveToTrash(page);
  await page.goto(toAppPath('/settings/trash'));
  const row = page.getByTestId(/^trash-item-/).filter({ hasText: title });
  await row.getByTestId(/^trash-purge-/).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel' }).click();
  await expect(row).toBeVisible();
  await row.getByTestId(/^trash-purge-/).click();
  await page.getByTestId('trash-confirm-purge').click();
  await expect(row).toHaveCount(0);
  await page.reload();
  await page.getByTestId('trash-search').fill(title);
  await expect(page.getByTestId('trash-empty')).toBeVisible();
});
