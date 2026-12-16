import path from 'path';
import { expect, test } from '@playwright/test';
import { adminPassword, adminUser, csrfHeader } from '../helpers/apiContext';
import AccountSettingsPage from '../pages/AccountSettingsPage';
import LoginPage from '../pages/LoginPage';
import UserManagementPage from '../pages/UserManagementPage';
import ViewPage from '../pages/ViewPage';
import { toAppPath } from '../pages/appPath';

test.beforeEach(async ({ page }) => {
  await new LoginPage(page).loginViaApi(adminUser, adminPassword);
  await new ViewPage(page).expectUserLoggedIn();
});

test('a new account starts as a viewer and can remove its own picture by keyboard', async ({
  page,
  browser,
}) => {
  const users = new UserManagementPage(page);
  const username = 'newviewer' + Date.now();
  const password = 'viewer-password-123';
  await users.goto();
  const created = page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' &&
      new URL(response.url()).pathname === toAppPath('/api/users'),
  );
  await users.createUser(username, username + '@example.com', password);
  const { id, role } = await (await created).json();
  const viewer = await browser.newPage({ baseURL: new URL(page.url()).origin });
  try {
    expect(role).toBe('viewer');
    await new LoginPage(viewer).loginViaApi(username, password);
    await new ViewPage(viewer).expectUserLoggedIn();
    await new AccountSettingsPage(viewer).goto();
    const panel = viewer.getByTestId('account-avatar-panel');
    const remove = panel.getByRole('button', { name: 'Remove profile picture' });
    await expect(remove).toHaveCount(0);
    await panel
      .getByTestId('account-avatar-file-input')
      .setInputFiles(path.resolve(__dirname, '../assets/upload-test.png'));
    await expect(remove).toBeVisible();
    await panel.getByRole('button', { name: 'Upload picture' }).focus();
    await viewer.keyboard.press('Shift+Tab');
    await expect(remove).toBeFocused();
    await viewer.keyboard.press('Enter');
    await expect(remove).toHaveCount(0);
    await expect(panel.getByRole('img')).toHaveCount(0);

    const row = users.userRow(username);
    await row.getByRole('button', { name: 'Edit', exact: true }).click();
    const dialog = page.getByRole('dialog');
    const select = dialog.getByRole('combobox', { name: 'Role' });
    await expect(select).toHaveText('Viewer');
    await select.click();
    await page.getByRole('option', { name: 'Editor' }).click();
    await dialog.getByTestId('user-form-dialog-button-confirm').click();
    await expect(row.getByRole('cell', { name: /^editor$/i })).toBeVisible();
  } finally {
    await viewer.close();
    await page.request.delete(toAppPath('/api/users/' + id), {
      headers: await csrfHeader(page.request),
    });
  }
});

test('the site-wide publication dialog defaults to cancel and restores keyboard focus', async ({
  page,
}) => {
  await page.goto(toAppPath('/settings/public-access'));
  const enable = page.getByTestId('public-access-enable');
  await expect(enable).toHaveAccessibleName('Make entire site public');
  await enable.press('Enter');
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toHaveAccessibleDescription(/read every page without signing in/i);
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(dialog).not.toBeVisible();
  await expect(enable).toBeFocused();
});
