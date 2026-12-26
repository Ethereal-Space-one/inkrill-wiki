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

test('a filtered account can move out of the results without losing keyboard focus', async ({
  page,
}) => {
  const form = await openUsers(page, created);
  const { editor, viewer } = form;
  const filter = page.locator('#user-list-filter');
  const rows = page.locator('tbody tr');
  await expect(page.getByTestId('settings-identity')).toContainText(adminUser);
  await page.setViewportSize({ width: 320, height: 800 });
  await filter.fill('VIEWER');
  await expect(rows.filter({ hasText: viewer.email })).toBeVisible();
  await expect(rows.filter({ hasText: editor.email })).toHaveCount(0);
  await filter.fill(editor.email.toUpperCase());
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText(editor.email);
  await form.edit(editor);
  const email = 'changed-' + randomUUID().slice(0, 8) + '@example.org';
  await form.email.fill(email);
  await form.save();
  await expect(filter).toBeFocused();
  await expect(rows).toContainText([/No matches/]);
  await page.keyboard.press('Escape');
  await expect(filter).toHaveValue('');
  await expect(filter).toBeFocused();
  await expect(rows.filter({ hasText: email })).toBeVisible();
  expect(form.updates).toEqual([users + '/' + editor.id]);
  expect(await form.read(viewer)).toMatchObject(viewer);
});

test('a pending deletion stays open and reports a failed request against the right account', async ({
  page,
}) => {
  const { viewer, dialog, read } = await openUsers(page, created);
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  let attempts = 0;
  await page.route('**' + users + '/' + viewer.id, async (route) => {
    if (route.request().method() !== 'DELETE') return route.continue();
    attempts++;
    await pending;
    await route.fulfill({ status: 503, json: { message: 'Offline' } });
  });
  const more = page
    .locator('tbody tr')
    .filter({ hasText: viewer.email })
    .getByTestId('user-actions');
  await more.click();
  await expect(page.getByRole('menu')).toContainText(viewer.username);
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  try {
    await page.getByTestId('delete-user-dialog-button-confirm').click();
    await expect.poll(() => attempts).toBe(1);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveAttribute('aria-busy', 'true');
  } finally {
    release();
  }
  await expect(dialog.getByRole('alert')).toBeVisible();
  await expect(dialog).toContainText(viewer.username);
  await page.getByTestId('delete-user-dialog-button-cancel').click();
  await expect(more).toBeFocused();
  expect(await read(viewer)).toMatchObject(viewer);
});
