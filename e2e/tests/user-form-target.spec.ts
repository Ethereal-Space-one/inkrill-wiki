import { randomUUID } from 'node:crypto';
import { type Page, expect, test } from '@playwright/test';
import { browserFetch, expectOk } from '../helpers/api';
import { adminPassword, adminUser, csrfHeader } from '../helpers/apiContext';
import LoginPage from '../pages/LoginPage';
import { toAppPath } from '../pages/appPath';

type Account = { id: string; username: string; email: string; role: 'editor' | 'viewer' };
const users = toAppPath('/api/users');

async function openUsers(page: Page, ids: string[]) {
  await new LoginPage(page).loginViaApi(adminUser, adminPassword);
  const create = async (role: Account['role']) => {
    const username = role + randomUUID().slice(0, 8);
    const email = username + '@example.com';
    const { id } = expectOk(
      await browserFetch<Account>(page, users, {
        method: 'POST',
        body: { username, email, role, password: randomUUID() },
      }),
      'create user',
    );
    ids.push(id);
    return { id, username, email, role };
  };
  const editor = await create('editor');
  const viewer = await create('viewer');
  await page.goto(toAppPath('/settings/users'));
  const updates: string[] = [];
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (request.method() === 'PUT' && path.startsWith(users + '/')) updates.push(path);
  });
  const dialog = page.getByRole('dialog');
  return {
    editor,
    viewer,
    updates,
    dialog,
    username: dialog.locator('input[name="username"]'),
    email: dialog.locator('input[name="email"]'),
    role: dialog.getByRole('combobox'),
    edit: (account: Account) =>
      page
        .locator('tbody tr')
        .filter({ has: page.getByRole('cell', { name: account.username, exact: true }) })
        .getByRole('button', { name: 'Edit', exact: true })
        .click(),
    save: async () => {
      await page.getByTestId('user-form-dialog-button-confirm').click();
      await expect(dialog).toBeHidden();
    },
    read: async (account: Account) =>
      expectOk(await browserFetch<Account[]>(page, users), 'read users').find(
        (u) => u.id === account.id,
      ),
  };
}

test.use({ reducedMotion: 'reduce' });

let created: string[];
test.beforeEach(() => {
  created = [];
});
test.afterEach(async ({ page }) => {
  for (const id of created) {
    const response = await page.request.delete(users + '/' + id, {
      headers: await csrfHeader(page.request),
    });
    expect(response.ok()).toBeTruthy();
  }
});

test('reopening edit during close discards the previous account fields and role', async ({
  page,
}) => {
  const form = await openUsers(page, created);
  const { editor, viewer } = form;
  await form.edit(editor);
  await form.username.fill('unsaved' + editor.username);
  await form.email.fill('unsaved' + editor.email);
  await page.keyboard.press('Escape');
  await form.edit(viewer);
  await expect(form.username).toHaveValue(viewer.username);
  await expect(form.email).toHaveValue(viewer.email);
  await expect(form.role).toHaveText('Viewer');

  const email = 'updated' + viewer.email;
  await form.email.fill(email);
  await form.save();
  expect(form.updates).toEqual([users + '/' + viewer.id]);
  expect(await form.read(editor)).toMatchObject(editor);
  expect(await form.read(viewer)).toMatchObject({ ...viewer, email });
});

test('Enter and Escape act on the role list before the form', async ({ page }) => {
  const form = await openUsers(page, created);
  const { editor } = form;
  await form.edit(editor);
  const email = 'updated' + editor.email;
  await form.email.fill(email);
  await form.role.click();
  await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('option', { name: 'Viewer' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('listbox')).toBeHidden();
  await expect(form.role).toHaveText('Viewer');
  await form.role.click();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('option', { name: 'Editor' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('listbox')).toBeHidden();
  await expect(form.dialog).toBeVisible();
  await expect(form.role).toHaveText('Viewer');
  await expect(form.email).toHaveValue(email);
  expect(form.updates).toEqual([]);
  expect(await form.read(editor)).toMatchObject(editor);
  await form.save();
  expect(form.updates).toEqual([users + '/' + editor.id]);
  expect(await form.read(editor)).toMatchObject({ ...editor, email, role: 'viewer' });
});
