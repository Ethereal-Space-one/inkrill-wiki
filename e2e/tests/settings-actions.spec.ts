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
  browserName,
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
    expect((await remove.boundingBox())?.height).toBeGreaterThanOrEqual(32);

    // Block only the preview. The real HEAD request should still find the
    // picture, then report 404 for the next version after keyboard removal.
    const avatarPath = toAppPath('/avatars/' + id);
    await viewer.route(
      (url) => url.pathname === avatarPath,
      (route) => (route.request().method() === 'GET' ? route.abort() : route.continue()),
    );
    const checkAvatar = () =>
      viewer.waitForResponse(
        (resp) => resp.request().method() === 'HEAD' && new URL(resp.url()).pathname === avatarPath,
      );
    const present = checkAvatar();
    await viewer.reload();
    expect((await present).status()).toBe(200);
    await expect(remove).toBeVisible();
    await expect(panel.getByRole('img')).toHaveCount(0);
    await panel.getByRole('button', { name: 'Upload picture' }).focus();
    // Option+Tab includes buttons in macOS WebKit's native tab order.
    const prefix = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+' : '';
    await viewer.keyboard.press(prefix + 'Shift+Tab');
    await expect(remove).toBeFocused();
    await viewer.keyboard.press('Enter');
    const confirm = viewer.getByRole('alertdialog');
    await expect(confirm.getByRole('button', { name: 'Cancel' })).toBeFocused();
    await viewer.keyboard.press('Escape');
    await expect(remove).toBeFocused();
    await viewer.keyboard.press('Enter');
    const missing = checkAvatar();
    await confirm.getByRole('button', { name: 'Remove profile picture' }).click();
    expect((await missing).status()).toBe(404);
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

test('branding removal remains reachable with a keyboard on a narrow screen', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 840 });
  await page.goto(toAppPath('/settings/branding'));
  const inputs = page.locator('input[type=file]');
  const names = ['Delete site logo', 'Delete site icon'];
  for (const [index, name] of names.entries()) {
    const action = page.getByRole('button', { name, exact: true });
    await expect(action).toHaveCount(0);
    await inputs.nth(index).setInputFiles(path.resolve(__dirname, '../assets/upload-test.png'));
    await expect(action).toBeVisible();
    expect((await action.boundingBox())?.height).toBeGreaterThanOrEqual(36);
  }
  for (const [index, name] of names.entries()) {
    const action = page.getByRole('button', { name, exact: true });
    await action.focus();
    await expect(action).toBeInViewport({ ratio: 1 });
    await page.keyboard.press(index === 0 ? 'Enter' : 'Space');
    const dialog = page.getByRole('alertdialog');
    await expect(dialog).toHaveAccessibleName(name);
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(action).toBeFocused();
    await page.keyboard.press('Enter');
    await dialog.getByRole('button', { name }).press('Enter');
    await expect(dialog).toHaveCount(0);
    await expect(action).toHaveCount(0);
  }
  await page.reload();
  await expect(inputs).toHaveCount(2);
  for (const name of names)
    await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0);
});
