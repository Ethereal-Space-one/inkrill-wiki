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
  await expect(form.getByRole('combobox')).toHaveText('Viewer');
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
  await expect(page.getByText('Invite email resent')).toBeVisible();
  await expect(row.getByRole('alert')).toBeHidden();
  expect(attempts).toBe(2);
  await row.getByRole('button', { name: 'Change Password' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toHaveAccessibleName(new RegExp(name));
  await expect(dialog).toHaveAccessibleDescription(/activate this account/i);
  await page.getByTestId('change-user-password-dialog-button-cancel').click();
  await row.getByRole('button', { name: 'Delete' }).click();
  await expect(dialog.getByText(name, { exact: true })).toBeVisible();
  await expect(dialog).toHaveAccessibleDescription(/documents will stay/i);
  await page.getByTestId('delete-user-dialog-button-cancel').click();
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
  await page.getByRole('button', { name: 'New API Key' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.locator('input[name=name]').fill(name);
  await page.getByTestId('api-key-owner-select').click();
  await page.getByRole('option', { name: adminUser, exact: true }).click();
  const date = page.getByTestId('api-key-expires-at');
  const submit = page.getByTestId('api-key-form-dialog-button-confirm');
  await date.fill('2000-01-01');
  await expect(submit).toBeDisabled();
  await date.fill('');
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
    await row.getByRole('button', { name: 'Revoke' }).click();
    await expect(dialog.getByText(key.prefix + '…')).toBeVisible();
    await page.getByTestId('delete-api-key-dialog-button-confirm').click();
    await expect(row.getByText('Revoked')).toBeVisible();
    revoked = true;
    expect((await request.get(tree, { headers })).status()).toBe(401);
  } finally {
    if (!revoked)
      await page.request.delete(keys + '/' + key.id, { headers: await csrfHeader(page.request) });
  }
});
