import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { browserFetch, expectOk } from '../helpers/api';
import { loginEditor } from '../helpers/visualEditor';
import AccountSettingsPage from '../pages/AccountSettingsPage';
import LoginPage from '../pages/LoginPage';
import { toAppPath } from '../pages/appPath';

test.skip(
  process.env.E2E_INLINE_EDITING !== '1' || process.env.E2E_COLLABORATION !== '1',
  'Needs direct editing',
);

test('viewer access hides editing controls and preserves manual saving when editing returns', async ({
  page,
  browser,
}) => {
  await loginEditor(page);
  const username = 'author' + randomUUID().slice(0, 8);
  const password = 'Author-1-' + randomUUID();
  const email = username + '@example.org';
  const member = expectOk(
    await browserFetch<{ id: string }>(page, toAppPath('/api/users'), {
      method: 'POST',
      body: { username, email, password, role: 'editor' },
    }),
    'create independent editor',
  );
  const endpoint = toAppPath('/api/users/' + member.id);
  const context = await browser.newContext();
  const document = await context.newPage();
  try {
    await new LoginPage(document).loginViaApi(username, password);
    const status = document.getByTestId('live-status');
    const save = document.getByTestId('live-save');
    const setRole = async (role: 'editor' | 'viewer') => {
      expectOk(
        await browserFetch(page, endpoint, { method: 'PUT', body: { username, email, role } }),
        'switch to ' + role,
      );
      await expect(status).toHaveAttribute('data-status', role === 'editor' ? 'saved' : 'viewer', {
        timeout: 15000,
      });
    };
    await expect(status).toHaveAttribute('data-status', 'saved', { timeout: 15000 });
    const preferences = await document.context().newPage();
    const account = new AccountSettingsPage(preferences);
    await account.goto();
    await expect(account.autoSaveCheckbox()).toBeChecked();
    await account.toggleAutoSave();
    await expect(save).toBeVisible();

    await setRole('viewer');
    await expect(save).toBeHidden();
    await expect(document.locator('article [contenteditable=true]')).toHaveCount(0);
    await preferences.reload();
    await expect(account.languageSelect()).toBeVisible();
    await expect(account.dateFormatSelect()).toBeVisible();
    await expect(account.autoSaveCheckbox()).toHaveCount(0);

    await setRole('editor');
    await expect(save).toBeVisible();
    await account.goto();
    await expect(account.autoSaveCheckbox()).not.toBeChecked();
  } finally {
    await document.context().close();
    expectOk(await browserFetch(page, endpoint, { method: 'DELETE' }), 'delete independent editor');
  }
});
