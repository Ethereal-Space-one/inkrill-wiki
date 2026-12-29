import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { adminPassword, adminUser, csrfHeader } from '../helpers/apiContext';
import LoginPage from '../pages/LoginPage';
import { toAppPath } from '../pages/appPath';

// One test intentionally opens a one-time key. Never retain screenshots,
// traces or recordings of these isolated account flows, even on failure.
test.use({ reducedMotion: 'reduce', screenshot: 'off', video: 'off', trace: 'off' });

const tree = toAppPath('/api/tree');
const settings = toAppPath('/api/admin/settings/public-access');
const keys = toAppPath('/api/api-keys');
const users = toAppPath('/api/users');

test('identity and preferences fit the first screen while password forms open on demand', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await new LoginPage(page).loginViaApi(adminUser, adminPassword);
  const config = await (await page.request.get(toAppPath('/api/config'))).json();
  await page.goto(toAppPath('/settings/account'));
  const identity = page.getByTestId('account-avatar-panel');
  await expect(identity.getByText(adminUser, { exact: true })).toBeInViewport({ ratio: 1 });
  await expect(identity.locator('.settings__role-pill')).toHaveText('Admin');
  await expect(identity.locator('.settings__role-pill')).toBeInViewport({ ratio: 1 });
  for (const field of [
    'autosave-checkbox',
    'language-select',
    'dateformat-select',
    'timeformat-select',
  ]) {
    await expect(page.getByTestId('preferences-' + field)).toBeInViewport({ ratio: 1 });
  }
  const oldPassword = page.getByTestId('change-own-password-old');
  const totpPassword = page.getByTestId('totp-setup-password');
  await expect(oldPassword).toBeHidden();
  await expect(totpPassword).toBeHidden();
  await page.getByTestId('account-password-toggle').press('Enter');
  await expect(oldPassword).toBeVisible();
  if (config.totpAvailable) {
    await expect(page.getByTestId('totp-status')).toBeVisible();
    await page.getByTestId('account-totp-toggle').click();
    await expect(totpPassword).toBeVisible();
    await expect(oldPassword).toBeHidden();
  }
  await page.setViewportSize({ width: 320, height: 740 });
  await expect(identity).toBeVisible();
  for (const section of [identity, page.getByTestId('preferences-panel')]) {
    expect(await section.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
  }
});

test('both public mode changes require confirmation and preserve authenticated access', async ({
  page,
  request,
}) => {
  await new LoginPage(page).loginViaApi(adminUser, adminPassword);
  const config = await (await page.request.get(toAppPath('/api/config'))).json();
  test.skip(
    config.publicAccessEnvManaged || config.publicAccess,
    'Requires a private settings-managed site',
  );
  await page.setViewportSize({ width: 320, height: 840 });
  await page.goto(toAppPath('/settings/public-access'));
  const confirm = page.getByTestId('public-access-confirm');
  const enable = page.getByTestId('public-access-enable');
  const disable = page.getByTestId('public-access-disable');
  const changes: boolean[] = [];
  page.on('request', (r) => {
    if (r.method() === 'PUT' && new URL(r.url()).pathname === settings)
      changes.push(r.postDataJSON().enabled);
  });
  const read = async (guest: number) => {
    expect((await request.get(tree)).status()).toBe(guest);
    expect((await page.request.get(tree)).status()).toBe(200);
  };
  try {
    await read(401);
    await enable.click();
    await expect(page.getByRole('button', { name: 'Cancel' })).toBeFocused();
    await confirm.click();
    await expect(disable).toBeVisible();
    await read(200);
    expect([401, 403]).toContain(
      (await request.post(toAppPath('/api/pages'), { data: {} })).status(),
    );
    await disable.click();
    await expect(page.getByRole('button', { name: 'Cancel' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(disable).toBeFocused();
    await read(200);
    await disable.click();
    await expect(page.getByRole('alertdialog')).toHaveAccessibleDescription(/existing links/i);
    await confirm.click();
    await expect(enable).toBeVisible();
    await read(401);
    expect(changes).toEqual([true, false]);
  } finally {
    if ((await (await page.request.get(toAppPath('/api/config'))).json()).publicAccess) {
      await page.request.put(settings, {
        headers: await csrfHeader(page.request),
        data: { enabled: false },
      });
    }
  }
});

test('creating a viewer outside the admin filter offers a reversible shortcut', async ({
  page,
}) => {
  await new LoginPage(page).loginViaApi(adminUser, adminPassword);
  await page.goto(toAppPath('/settings/users'));
  const filter = page.locator('#user-list-filter');
  const notice = page.getByTestId('user-created-notice');
  const rows = page.locator('tbody .settings__table-row');
  await filter.fill('Admin');
  await expect(rows.filter({ hasText: adminUser }).first()).toBeVisible();
  const count = await rows.count();
  const name = 'writer' + randomUUID().slice(0, 8);
  await page.getByTestId('create-user').click();
  const dialog = page.getByRole('dialog');
  await dialog.locator('[name="username"]').fill(name);
  await dialog.locator('[name="email"]').fill(name + '@example.org');
  await dialog.locator('[name="new-password"]').fill(randomUUID());
  const created = page.waitForResponse(
    (r) => new URL(r.url()).pathname === users && r.request().method() === 'POST',
  );
  await page.getByTestId('user-form-dialog-button-confirm').click();
  const { id, role } = await (await created).json();
  try {
    expect(role).toBe('viewer');
    await expect(notice).toContainText(name + ' (Viewer)');
    await expect(filter).toHaveValue('Admin');
    await expect(rows).toHaveCount(count);
    await expect(rows.filter({ hasText: name })).toHaveCount(0);
    await notice.getByRole('button', { name: 'View new user' }).press('Enter');
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText(name);
    await expect(rows).toContainText('Viewer');
    await notice.getByRole('button', { name: 'Back to filter' }).click();
    await expect(filter).toHaveValue('Admin');
    await expect(rows).toHaveCount(count);
    await filter.press('Escape');
    await expect(notice).toHaveCount(0);
    await expect(rows.filter({ hasText: name })).toHaveCount(1);
  } finally {
    const removed = await page.request.delete(users + '/' + id, {
      headers: await csrfHeader(page.request),
    });
    expect(removed.ok()).toBeTruthy();
  }
});

test('an invited viewer can be distinguished from an active account and a failed resend retried', async ({
  page,
}) => {
  await new LoginPage(page).loginViaApi(adminUser, adminPassword);
  await page.setViewportSize({ width: 320, height: 840 });
  const name = 'invite' + randomUUID().slice(0, 8);
  const id = randomUUID();
  const pending = {
    id,
    username: name,
    email: name + '@example.invalid',
    role: 'viewer',
    mustSetPassword: true,
    totpEnabled: false,
  };
  // Simulate a pending invitation locally. No mail is sent.
  await page.route('**/api/config', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), smtpEnabled: true } });
  });
  await page.route('**/api/users', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: [...(await response.json()), pending] });
  });
  let attempts = 0;
  await page.route('**' + users + '/' + id + '/invite/resend', (route) => {
    attempts++;
    return attempts === 1
      ? route.fulfill({ status: 503, json: { message: 'Offline' } })
      : route.fulfill({ status: 204 });
  });
  await page.goto(toAppPath('/settings/users'));
  const invite = page.getByTestId('invite-user');
  await invite.click();
  const form = page.getByRole('dialog');
  const role = form.getByRole('combobox');
  await expect(role).toHaveText('Viewer');
  await expect(role).toHaveAccessibleDescription(/cannot edit/);
  for (const [label, scope] of [
    ['Editor', 'cannot manage users'],
    ['Admin', 'change site settings'],
  ]) {
    await role.click();
    await page.getByRole('option', { name: label, exact: true }).click();
    await expect(role).toHaveAccessibleDescription(new RegExp(scope));
  }
  await expect(form.locator('input[name=new-password]')).toHaveCount(0);
  await expect(form.getByRole('button', { name: 'Send invitation' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(invite).toBeFocused();
  const row = page.locator('tbody tr').filter({ hasText: name });
  await expect(row.getByText('Invitation pending')).toBeVisible();
  await expect(
    page
      .locator('tbody tr')
      .filter({ hasText: adminUser })
      .first()
      .getByText('Active', { exact: true }),
  ).toBeVisible();
  await expect(row.getByRole('cell', { name: 'Viewer', exact: true })).toBeVisible();
  const resend = row.getByRole('button', { name: 'Resend invite' });
  await resend.scrollIntoViewIfNeeded();
  await expect(resend).toBeInViewport({ ratio: 1 });
  expect(await row.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
  await resend.click();
  await expect(row.getByRole('alert')).toHaveText(/try again/i);
  await resend.click();
  await expect(row.getByRole('status')).toHaveText('Invite email resent');
  await expect(row.getByRole('alert')).toBeHidden();
  expect(attempts).toBe(2);
  const more = row.getByTestId('user-actions');
  await expect(more).toHaveAccessibleName(new RegExp(name));
  await expect(row.getByRole('button', { name: 'Edit', exact: true })).toBeVisible();
  await expect(row.getByRole('button', { name: /Delete|Change Password/ })).toHaveCount(0);
  await expect(
    page
      .locator('tbody tr')
      .filter({ has: page.getByText(adminUser, { exact: true }) })
      .getByTestId('user-actions'),
  ).toHaveCount(0);
  await more.click();
  await expect(page.getByRole('menu').getByRole('separator')).toBeVisible();
  await page.getByRole('menuitem', { name: 'Change Password' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toHaveAccessibleName(new RegExp(name));
  await expect(dialog).toHaveAccessibleDescription(/activate this account/i);
  await page.getByTestId('change-user-password-dialog-button-cancel').click();
  await expect(more).toBeFocused();
  await more.press('Enter');
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await expect(dialog.getByText(name, { exact: true })).toBeVisible();
  await expect(dialog).toHaveAccessibleDescription(/documents will stay/i);
  const cancel = page.getByTestId('delete-user-dialog-button-cancel');
  await expect(cancel).toBeFocused();
  await cancel.click();
  await expect(more).toBeFocused();
  await expect(row).toBeVisible();
});

test('one-time key survives a failed refresh and only reads until revoked', async ({
  page,
  request,
}) => {
  const config = await (await request.get(toAppPath('/api/config'))).json();
  test.skip(!config.enableApiKeyManagement, 'Requires enabled key management');
  await new LoginPage(page).loginViaApi(adminUser, adminPassword);
  await page.setViewportSize({ width: 390, height: 840 });
  const name = 'viewer' + randomUUID().slice(0, 8);
  await page.goto(toAppPath('/settings/api-keys'));
  const open = page.getByRole('button', { name: 'New API Key' });
  await open.press('Enter');
  await expect(page.getByTestId('api-key-expires-at')).toHaveAccessibleName(
    'expires at (optional)',
  );
  await page.keyboard.press('Escape');
  await expect(open).toBeFocused();
  await open.press('Enter');
  const dialog = page.getByRole('dialog');
  await dialog.locator('input[name=name]').fill(name);
  await page.getByTestId('api-key-owner-select').click();
  await page.getByRole('option', { name: adminUser, exact: true }).click();
  const date = page.getByTestId('api-key-expires-at');
  const submit = page.getByTestId('api-key-form-dialog-button-confirm');
  await date.fill('2000-01-01');
  await expect(submit).toBeDisabled();
  await expect(date).toHaveAccessibleDescription('Choose today or a later date.');
  await date.fill('');
  await expect(date).not.toHaveAttribute('aria-invalid', 'true');
  let fail = true;
  let creates = 0;
  await page.route('**/api/api-keys', async (route) => {
    const method = route.request().method();
    if (method === 'POST') creates++;
    if (method === 'GET' && fail) {
      fail = false;
      return route.fulfill({ status: 503, json: { message: 'Read failed' } });
    }
    return route.continue();
  });
  const created = page.waitForResponse(
    (r) => new URL(r.url()).pathname === keys && r.request().method() === 'POST',
  );
  await submit.click();
  const { key } = await (await created).json();
  let revoked = false;
  try {
    const field = page.getByTestId('api-key-secret');
    await expect(field).toBeVisible();
    const secret = await field.inputValue();
    const headers = { Authorization: 'Bearer ' + secret };
    await page.getByRole('button', { name: 'Done', exact: true }).click();
    await expect(field).toHaveCount(0);
    await expect(open).toBeFocused();
    const row = page.locator('tbody tr').filter({ hasText: name });
    await expect(row.getByText('Viewer', { exact: true })).toBeVisible();
    await expect(row.getByText('No expiry')).toBeVisible();
    await expect(row.getByText('No usage recorded')).toBeVisible();
    expect((await request.get(tree, { headers })).status()).toBe(200);
    expect((await request.post(toAppPath('/api/pages'), { headers, data: {} })).status()).toBe(403);
    await page.getByRole('button', { name: 'Retry refresh' }).click();
    await expect(row.getByText('No usage recorded')).toHaveCount(0);
    await expect(row.getByText(key.prefix + '…')).toBeVisible();
    expect(creates).toBe(1);
    await page.reload();
    await expect(row).toBeVisible();
    await expect(field).toHaveCount(0);
    expect((await page.locator('body').innerText()).includes(secret)).toBe(false);
    const revoke = row.getByRole('button', { name: 'Revoke' });
    await revoke.press('Enter');
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(revoke).toBeFocused();
    await revoke.press('Enter');
    await expect(dialog.getByText(key.prefix + '…')).toBeVisible();
    await page.getByTestId('delete-api-key-dialog-button-confirm').click();
    await expect(row.getByText('Revoked')).toBeVisible();
    await expect(open).toBeFocused();
    revoked = true;
    expect((await request.get(tree, { headers })).status()).toBe(401);
  } finally {
    if (!revoked)
      await page.request.delete(keys + '/' + key.id, { headers: await csrfHeader(page.request) });
  }
});

test('opening two-step verification reveals its first step without focusing the password', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await new LoginPage(page).loginViaApi(adminUser, adminPassword);
  const config = await (await page.request.get(toAppPath('/api/config'))).json();
  test.skip(!config.totpAvailable, 'Requires two-step verification');
  await page.goto(toAppPath('/settings/account'));
  const summary = page.getByTestId('account-totp-toggle');
  const password = page.getByTestId('totp-setup-password');
  const next = page.getByTestId('totp-setup-continue');
  await summary.click();
  await expect(next).toBeInViewport({ ratio: 1 });
  await expect(password).not.toBeFocused();
  await expect(next).toBeDisabled();
  await password.focus();
  await page.setViewportSize({ width: 390, height: 530 });
  await expect(next).toBeInViewport({ ratio: 1 });
  await expect(summary).toBeInViewport({ ratio: 1 });
  await expect(password).toBeInViewport({ ratio: 1 });
  await expect(password).toBeFocused();
  await summary.press('Enter');
  await expect(password).toBeHidden();
});
