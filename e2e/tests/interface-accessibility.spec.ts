import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { createPage } from '../helpers/api';
import { loginEditor } from '../helpers/visualEditor';
import { toAppPath } from '../pages/appPath';

test.use({ reducedMotion: 'reduce' });

test('skip navigation goes to the main content without changing the route or expanding the sidebar', async ({
  page,
  browserName,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await loginEditor(page);
  const slug = 'access-' + randomUUID();
  await createPage(page, { title: slug, slug, content: '# Travel notes\n\nFirst paragraph' });
  await page.goto(toAppPath('/' + slug));
  const sidebar = page.getByRole('complementary', { name: 'Library', exact: true });
  await expect(sidebar.getByRole('separator')).toBeVisible();
  const main = page.getByRole('main');
  const skip = page.getByRole('button', { name: 'Skip to main content' });
  // The initial reading surface is replaced when the session connects.
  // Exercise sequential focus on the usable document in each mode.
  if (process.env.E2E_INLINE_EDITING === '1') {
    await expect(page.getByTestId('live-status')).toHaveAttribute('data-status', 'saved');
  } else {
    await expect(main.getByRole('heading', { name: 'Travel notes' })).toBeVisible();
  }
  // On macOS WebKit, Option+Tab includes buttons in the native tab order.
  const prefix = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+' : '';
  const url = page.url();
  await page.keyboard.press(prefix + 'Tab');
  await expect(skip).toBeFocused();
  await expect(skip).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Enter');
  await expect(main).toBeFocused();
  await expect(page).toHaveURL(url);
  await page.keyboard.press(prefix + 'Tab');
  await expect(main.locator(':focus')).toHaveCount(1);
  await page.setViewportSize({ width: 390, height: 700 });
  const toggle = page.getByTestId('sidebar-toggle-button');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.press('Enter');
  await expect(sidebar).toBeVisible();
  await expect(skip).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(toggle).toBeFocused();
  await page.keyboard.press(prefix + 'Shift+Tab');
  await expect(skip).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(main).toBeFocused();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
});

test('forced colors keep the keyboard result distinct and Escape returns to search', async ({
  page,
  browserName,
}) => {
  await page.setViewportSize({ width: 1365, height: 768 });
  await page.emulateMedia({ forcedColors: 'active' });
  await loginEditor(page);
  const phrase = 'Lake' + randomUUID().slice(0, 7);
  for (const suffix of ['first', 'last']) {
    const slug = (phrase + '-' + suffix).toLowerCase();
    await createPage(page, { title: phrase + ' ' + suffix, slug, content: 'First paragraph' });
  }
  await page.goto(toAppPath('/' + phrase.toLowerCase() + '-first'));
  const trigger = page.getByTestId('knowledge-search');
  await trigger.press('Enter');
  const dialog = page.getByTestId('knowledge-search-dialog');
  const query = dialog.getByRole('combobox');
  await query.fill(phrase);
  await expect(dialog.getByRole('option')).toHaveCount(2);
  await query.press('ArrowDown');
  const active = dialog.getByRole('option', { selected: true });
  await expect(dialog.getByRole('option').nth(1)).toHaveAttribute('aria-selected', 'true');
  await expect(query).toHaveAttribute('aria-activedescendant', (await active.getAttribute('id'))!);
  if (browserName === 'chromium') {
    expect(await active.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe('solid');
    expect(await active.evaluate((el) => getComputedStyle(el).transitionDuration)).toBe('0s');
  }
  await query.press('Escape');
  await expect(trigger).toBeFocused();
});

test('public access confirmation remains reachable with a short viewport', async ({ page }) => {
  await loginEditor(page);
  const config = await (await page.request.get(toAppPath('/api/config'))).json();
  test.skip(
    config.publicAccessEnvManaged || config.publicAccess,
    'Requires a private settings-managed site',
  );
  await page.setViewportSize({ width: 320, height: 310 });
  await page.goto(toAppPath('/settings/public-access'));
  const trigger = page.getByTestId('public-access-enable');
  await trigger.click();
  const dialog = page.getByRole('alertdialog');
  const cancel = dialog.getByRole('button', { name: 'Cancel' });
  await expect(cancel).toBeFocused();
  await expect(cancel).toBeInViewport({ ratio: 1 });
  await expect(dialog).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Enter');
  await expect(trigger).toBeFocused();
  await expect(dialog).toHaveCount(0);
});

test('short screens can scroll from key fields to Cancel and back to Close without creating a key', async ({
  page,
}) => {
  const config = await (await page.request.get(toAppPath('/api/config'))).json();
  test.skip(!config.enableApiKeyManagement, 'Requires enabled key management');
  await loginEditor(page);
  await page.setViewportSize({ width: 320, height: 310 });
  await page.goto(toAppPath('/settings/api-keys'));
  const trigger = page.getByRole('button', { name: 'New API Key' });
  await trigger.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeInViewport({ ratio: 1 });
  const cancel = page.getByTestId('api-key-form-dialog-button-cancel');
  await cancel.focus();
  await expect(cancel).toBeInViewport({ ratio: 1 });
  const close = dialog.getByRole('button', { name: 'Close', exact: true });
  await close.focus();
  await expect(close).toBeInViewport({ ratio: 1 });
  await close.press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
});
