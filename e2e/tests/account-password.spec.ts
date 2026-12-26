import { randomUUID } from 'node:crypto';
import { type APIRequestContext, type Locator, type Page, expect, test } from '@playwright/test';
import { adminPassword, adminUser, csrfHeader, loggedIn } from '../helpers/apiContext';
import LoginPage from '../pages/LoginPage';
import { toAppPath } from '../pages/appPath';

const users = toAppPath('/api/users');
const me = toAppPath('/api/auth/me');
const password = () => 'Trial-7-' + randomUUID();

let admin: APIRequestContext;
let temporaryId: string | undefined;

test.beforeEach(async () => {
  temporaryId = undefined;
  admin = await loggedIn();
});

test.afterEach(async () => {
  // Cleanup uses its own cookies even if the browser's session was lost.
  try {
    if (temporaryId) {
      // Admin accounts cannot be removed until a different admin demotes them.
      const accounts = (await (await admin.get(users)).json()) as {
        id: string;
        username: string;
        email: string;
        role: string;
      }[];
      const temporary = accounts.find((user) => user.id === temporaryId);
      if (temporary?.role === 'admin') {
        const demoted = await admin.put(users + '/' + temporaryId, {
          headers: await csrfHeader(admin),
          data: { username: temporary.username, email: temporary.email, role: 'viewer' },
        });
        expect(demoted.status()).toBe(200);
      }
      const removed = await admin.delete(users + '/' + temporaryId, {
        headers: await csrfHeader(admin),
      });
      expect(removed.status()).toBe(204);
    }
  } finally {
    await admin.dispose();
  }
});

async function createAccount(role: 'admin' | 'editor') {
  const username = 'trial' + randomUUID().slice(0, 8);
  const credentials = { username, email: username + '@example.org', password: password(), role };
  const created = await admin.post(users, {
    headers: await csrfHeader(admin),
    data: credentials,
  });
  expect(created.status()).toBe(201);
  const { id } = (await created.json()) as { id: string };
  temporaryId = id;
  return { ...credentials, id };
}

async function confirmLogin(username: string, newPassword: string, id: string) {
  const fresh = await loggedIn(username, newPassword);
  try {
    expect(await (await fresh.get(me)).json()).toMatchObject({ id, username });
  } finally {
    await fresh.dispose();
  }
}

function row(page: Page, username: string) {
  return page.locator('tbody tr').filter({
    has: page.getByRole('cell', { name: username, exact: true }),
  });
}

function saveResponse(page: Page, path: string) {
  return page.waitForResponse(
    (response) =>
      response.request().method() === 'PUT' && new URL(response.url()).pathname === path,
  );
}

async function checkPasswordPair(form: Locator, save: Locator, next: string) {
  const first = form.locator('input[name="new-password"]');
  const confirm = form.locator('input[name="confirm-new-password"]');
  const mismatch = form.getByText('Passwords do not match', { exact: true });
  await first.fill(next + 'x');
  await confirm.fill(next);
  await expect(mismatch).toBeVisible();
  await expect(save).toBeDisabled();

  // Fix only the first field, then invalidate the pair from either side.
  await first.fill(next);
  await expect(mismatch).toBeHidden();
  await expect(save).toBeEnabled();
  await first.fill(next + 'y');
  await expect(mismatch).toBeVisible();
  await expect(save).toBeDisabled();
  await confirm.fill(next + 'y');
  await expect(save).toBeEnabled();
  await confirm.fill(next);
  await expect(mismatch).toBeVisible();
  await expect(save).toBeDisabled();
  await first.fill(next);
  await expect(mismatch).toBeHidden();
  await expect(save).toBeEnabled();
}

test('renaming the signed-in admin then changing the password keeps the same session', async ({
  page,
}) => {
  const account = await createAccount('admin');
  await new LoginPage(page).loginViaApi(account.username, account.password);
  await page.goto(toAppPath('/settings/users'));
  const username = 'updated' + account.username;
  const expected = { id: account.id, username, email: username + '@example.org' };
  const authRequests: string[] = [];
  const navigations: string[] = [];
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if ([toAppPath('/api/auth/login'), toAppPath('/api/auth/logout')].includes(path))
      authRequests.push(path);
    if (request.isNavigationRequest() && request.frame() === page.mainFrame())
      navigations.push(path);
  });

  await row(page, account.username).getByRole('button', { name: 'Edit', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.locator('input[name="username"]').fill(expected.username);
  await dialog.locator('input[name="email"]').fill(expected.email);
  // Session and list updates must not depend on a successful follow-up GET.
  await page.route('**/api/users', (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({ status: 503, json: { message: 'List unavailable' } })
      : route.continue(),
  );
  const renamed = saveResponse(page, users + '/' + account.id);
  await page.getByTestId('user-form-dialog-button-confirm').click();
  expect((await renamed).status()).toBe(200);
  await expect(dialog).toBeHidden();
  await expect(row(page, username)).toContainText(expected.email);
  await expect(page.getByTestId('user-list-warning')).toBeVisible();
  await page.getByTestId('settings-nav-item-account').click();
  await expect(
    page.getByTestId('account-avatar-panel').getByText(username, { exact: true }),
  ).toBeVisible();
  await page.getByTestId('account-password-toggle').click();
  const panel = page.getByTestId('change-own-password-panel');
  const hiddenUsername = panel.locator('input[name="username"]');
  await expect(panel).toBeVisible();
  await expect(hiddenUsername).toHaveValue(username);
  expect(await (await page.request.get(me)).json()).toMatchObject(expected);

  const next = password();
  const save = page.getByTestId('change-own-password-save');
  const old = page.getByTestId('change-own-password-old');
  await old.fill(account.password);
  await checkPasswordPair(panel, save, next);
  const saved = saveResponse(page, users + '/me/password');
  await save.click();
  expect((await saved).status()).toBe(204);
  await expect(old).toHaveValue('');
  expect(await (await page.request.get(me)).json()).toMatchObject(expected);
  expect(navigations).toEqual([]);
  expect(authRequests).toEqual([]);

  await page.reload();
  await page.getByTestId('account-password-toggle').click();
  await expect(panel).toBeVisible();
  await expect(hiddenUsername).toHaveValue(username);
  expect(await (await page.request.get(me)).json()).toMatchObject(expected);
  expect(authRequests).toEqual([]);
  await confirmLogin(username, next, account.id);
});

test('an admin can set another password after fixing either field of a mismatched pair', async ({
  page,
}) => {
  const account = await createAccount('editor');
  await new LoginPage(page).loginViaApi(adminUser, adminPassword);
  await page.goto(toAppPath('/settings/users'));
  await row(page, account.username).getByTestId('user-actions').click();
  await page.getByRole('menuitem', { name: 'Change Password', exact: true }).click();
  const dialog = page.getByRole('dialog');
  const save = page.getByTestId('change-user-password-dialog-button-confirm');
  const next = password();
  await checkPasswordPair(dialog, save, next);
  const saved = saveResponse(page, users + '/' + account.id);
  await save.click();
  expect((await saved).status()).toBe(200);
  await expect(dialog).toBeHidden();
  await confirmLogin(account.username, next, account.id);
});
for (const expired of [false, true]) {
  test(
    'a confirmed password change remains successful when the session check ' +
      (expired ? 'confirms expiry' : 'is temporarily unavailable'),
    async ({ page }) => {
      const account = await createAccount('editor');
      await new LoginPage(page).loginViaApi(account.username, account.password);
      await page.goto(toAppPath('/settings/account'));
      await page.getByTestId('account-password-toggle').click();
      const panel = page.getByTestId('change-own-password-panel');
      const next = password();
      await panel.getByTestId('change-own-password-old').fill(account.password);
      await panel.getByTestId('change-own-password-new').fill(next);
      await panel.getByTestId('change-own-password-confirm').fill(next);
      const authRequests: string[] = [];
      page.on('request', (req) => {
        const path = new URL(req.url()).pathname;
        if ([toAppPath('/api/auth/login'), toAppPath('/api/auth/logout')].includes(path))
          authRequests.push(path);
      });
      // Only the post-write verification fails. The real password change succeeds.
      await page.route('**/api/auth/me', (route) =>
        expired
          ? route.fulfill({ status: 200, contentType: 'application/json', body: 'null' })
          : route.fulfill({ status: 503, json: { message: 'Try again later' } }),
      );
      if (expired)
        await page.route('**/api/auth/refresh-token', (route) =>
          route.fulfill({ status: 422, json: { message: 'Expired' } }),
        );
      const saved = saveResponse(page, users + '/me/password');
      await page.getByTestId('change-own-password-save').click();
      expect((await saved).status()).toBe(204);
      await expect(
        page.getByText(
          expired
            ? 'Password changed. Sign in again with your new password.'
            : 'Password changed. We could not verify your session. Refresh the page later.',
          { exact: true },
        ),
      ).toBeVisible();
      await expect(page).toHaveURL(
        (url) => url.pathname === toAppPath(expired ? '/login' : '/settings/account'),
      );
      if (!expired) await expect(panel.getByTestId('change-own-password-new')).toHaveValue('');
      expect(authRequests).toEqual([]);
      await confirmLogin(account.username, next, account.id);
    },
  );
}
