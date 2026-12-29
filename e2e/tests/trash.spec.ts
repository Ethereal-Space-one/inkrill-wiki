import test, { type Page, expect } from '@playwright/test';
import { csrfHeader, loggedIn, uploadAttachmentViaApi } from '../helpers/apiContext';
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
  const search = page.getByTestId('trash-search');
  await search.fill('No such title');
  await search.press('Escape');
  await expect(search).toBeFocused();
  await expect(search).toHaveValue('');
  await search.fill(title);
  const row = page.getByTestId(/^trash-item-/).filter({ hasText: title });
  await row.getByTestId(/^trash-restore-/).click();
  const submit = page.getByTestId('trash-confirm-restore');
  await submit.click();
  await expect(page.getByRole('alertdialog').getByRole('alert')).toContainText('path is in use');
  await expect(search).toHaveValue(title);
  await page.getByTestId('trash-restore-parent').selectOption('root');
  const slug = 'recovered-' + Date.now();
  await page.getByTestId('trash-restore-slug').fill(slug);
  await submit.click();
  await expect(row).toHaveCount(0);
  await expect(search).toHaveValue('');
  await expect(page.getByTestId('trash-open-restored')).toBeFocused();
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

test('a new child attachment invalidates confirmation before a full subtree restore', async ({
  page,
}) => {
  const api = await loggedIn();
  try {
    const slug = 'book-' + Date.now();
    const headers = await csrfHeader(api);
    const created = await api.post('/api/pages', {
      headers,
      data: { title: slug, slug, kind: 'section' },
    });
    expect(created.status()).toBe(201);
    const parent = await created.json();
    const response = await api.post('/api/pages', {
      headers,
      data: { title: 'Notes', slug: 'notes', parentId: parent.id, kind: 'page' },
    });
    expect(response.status()).toBe(201);
    const child = await response.json();
    await page.goto(toAppPath('/' + slug));
    const view = new ViewPage(page);
    await view.clickDeletePageButton();
    const modal = new DeletePageDialog(page);
    await modal.waitForVisible();
    await expect(modal.dialogText()).toContainText(slug);
    const scope = page.getByTestId('delete-page-dialog-scope');
    await expect(scope).toContainText('2 pages or sections and 0 attachments');
    await (await modal.checkboxRecursiveDelete()).click();
    await uploadAttachmentViaApi(api, child.id, 'last-minute.txt');
    const submit = page.getByTestId('delete-page-dialog-button-confirm');
    const blocked = page.waitForResponse(
      (r) => r.url().includes('/api/pages/' + parent.id + '?') && r.request().method() === 'DELETE',
    );
    await submit.click();
    expect((await blocked).status()).toBe(409);
    await expect(page.getByTestId('delete-page-dialog-modified-warning')).toBeVisible();
    await expect(scope).toContainText('2 pages or sections and 1 attachment');
    await expect(submit).toBeDisabled();
    const url = '/api/pages/' + child.id;
    expect((await api.get(url)).status()).toBe(200);
    await modal.confirmNestedDeletion();
    expect((await api.get(url)).status()).toBe(404);
    await page.goto(toAppPath('/settings/trash'));
    const row = page.getByTestId(/^trash-item-/).filter({ hasText: slug });
    await row.getByTestId(/^trash-restore-/).click();
    await page.getByTestId('trash-confirm-restore').click();
    await page.getByTestId('trash-open-restored').click();
    await expect(page).toHaveURL(toAppPath('/' + slug));
    expect((await (await api.get(url)).json()).id).toBe(child.id);
    const asset = '/assets/' + child.id + '/last-minute.txt';
    expect((await (await api.get(url + '/assets')).json()).files).toContain(asset);
    expect(await (await api.get(asset)).text()).toBe('hello');
  } finally {
    await api.dispose();
  }
});

test('search by the deleting account, its new name and its ID survives account removal', async ({
  page,
}) => {
  const admin = await loggedIn();
  const headers = await csrfHeader(admin);
  const suffix = Date.now().toString(36);
  const username = 'sam' + suffix;
  const renamed = 'alex' + suffix;
  const password = 'test-pass-' + suffix;
  const email = username + '@example.org';
  const slug = 'case-' + suffix;
  const title = 'Archived memo ' + suffix;
  let account = '';
  try {
    const added = await admin.post(toAppPath('/api/users'), {
      headers,
      data: { username, email, password, role: 'editor' },
    });
    expect(added.status()).toBe(201);
    const { id } = await added.json();
    account = toAppPath('/api/users/' + id);
    const editor = await loggedIn(username, password);
    try {
      const editorHeaders = await csrfHeader(editor);
      const created = await editor.post(toAppPath('/api/pages'), {
        headers: editorHeaders,
        data: { title, slug, kind: 'page' },
      });
      expect(created.status()).toBe(201);
      const document = await created.json();
      const response = await editor.delete(toAppPath('/api/pages/' + document.id), {
        params: { version: document.version },
        headers: editorHeaders,
      });
      expect(response.status()).toBe(200);
    } finally {
      await editor.dispose();
    }

    await page.goto(toAppPath('/settings/trash'));
    const search = page.getByTestId('trash-search');
    const row = page.getByTestId(/^trash-item-/).filter({ hasText: title });
    const actor = row.getByTestId('trash-actor');
    await expect(actor).toContainText('Deleted by ' + username);
    await actor.locator('summary').click();
    await expect(actor.locator('code')).toHaveText(id);
    const entryID = await row.getAttribute('data-testid');
    const change = await admin.put(account, {
      headers,
      data: { username: renamed, email, role: 'editor' },
    });
    expect(change.ok()).toBeTruthy();
    await page.getByTestId('trash-refresh').click();
    await expect(actor).toContainText('Now ' + renamed);
    for (const value of [username.toUpperCase(), renamed, id, title, '/' + slug]) {
      await search.fill(value);
      await expect(row).toHaveAttribute('data-testid', entryID!);
    }
    await search.fill('not-matched-' + suffix);
    await expect(row).toHaveCount(0);
    expect((await admin.delete(account, { headers })).status()).toBe(204);
    account = '';
    await page.getByTestId('trash-refresh').click();
    await search.fill(username);
    await expect(actor).toContainText('Account no longer exists');
    await search.fill(id);
    await expect(row).toHaveAttribute('data-testid', entryID!);
    await row.getByTestId(/^trash-restore-/).click();
    await page.getByTestId('trash-confirm-restore').click();
    await expect(page.getByTestId('trash-open-restored')).toHaveAttribute(
      'href',
      toAppPath('/' + slug),
    );
    await expect(row).toHaveCount(0);
  } finally {
    if (account) await admin.delete(account, { headers });
    await admin.dispose();
  }
});
