import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { createPage } from '../helpers/api';
import { loginEditor } from '../helpers/visualEditor';
import { toAppPath } from '../pages/appPath';

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loginEditor(page);
  const slug = 'keys-' + randomUUID();
  await createPage(page, { slug, title: slug, content: 'Keyboard navigation' });
  await page.goto(toAppPath('/' + slug));
  await page.getByTestId('sidebar-search-tab-button').click();
});

test('Escape closes only the account menu and restores its trigger before sidebar help', async ({
  page,
}) => {
  const helpButton = page.getByTestId('search-syntax-help-button');
  const help = page.getByTestId('search-syntax-help');
  await helpButton.press('Enter');
  await expect(help).toBeVisible();
  const account = page.locator('.user-menu__dropdown-trigger');
  await account.press('Enter');
  await expect(account).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Escape');
  await expect(account).toHaveAttribute('aria-expanded', 'false', { timeout: 2500 });
  await expect(account).toBeFocused();
  await expect(help).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(help).toBeHidden();
  await expect(helpButton).toBeFocused();
});

test('Tab reaches clear and clearing returns focus to the search field', async ({ page }) => {
  const input = page.getByTestId('search-input');
  await input.fill('first query');
  await input.press('Tab');
  await expect(page.getByTestId('search-clear-button')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(input).toHaveValue('');
  await expect(input).toBeFocused({ timeout: 2500 });
  await page.keyboard.type('next');
  await expect(input).toHaveValue('next');
  await expect.poll(() => new URL(page.url()).searchParams.get('q')).toBe('next');
});

test('Escape cancels an unapplied filter before help and applying a filter keeps search usable', async ({
  page,
}) => {
  const toggle = page.getByTestId('search-filters-toggle');
  const owner = page.getByTestId('search-filter-owner');
  const help = page.getByTestId('search-syntax-help');
  await page.getByTestId('search-syntax-help-button').press('Enter');
  await toggle.press('Space');
  await owner.fill('draft');
  await owner.press('Escape');
  await expect(toggle).toBeFocused({ timeout: 2500 });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(help).toBeVisible();
  expect(new URL(page.url()).searchParams.has('owner')).toBe(false);
  await toggle.press('Enter');
  await expect(owner).toHaveValue('');
  await owner.fill('admin');
  await owner.press('Enter');
  await expect.poll(() => new URL(page.url()).searchParams.get('owner')).toBe('admin');
  await expect(page.getByTestId('search-input')).toBeFocused();
  // React Router updates location before the keyed filter form remounts.
  await expect(toggle).toContainText('admin');
  await toggle.press('Enter');
  await expect(owner).toHaveValue('admin');
  await page.getByTestId('search-filters-reset').press('Space');
  await expect.poll(() => new URL(page.url()).searchParams.has('owner')).toBe(false);
  await expect(page.getByTestId('search-input')).toBeFocused();
});

test('Tab and Shift+Tab dismiss the account menu and return to the page tab order', async ({
  page,
  browserName,
}) => {
  // Option+Tab includes buttons in macOS WebKit's native tab order.
  const prefix = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+' : '';
  const account = page.locator('.user-menu__dropdown-trigger');
  for (const key of ['Tab', 'Shift+Tab']) {
    await account.press('Enter');
    await expect(account).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByRole('menu').locator(':focus')).toHaveCount(1);
    await page.keyboard.press(key);
    await expect(account).toHaveAttribute('aria-expanded', 'false');
    await expect(account).toBeFocused();
    await page.keyboard.press(prefix + key);
    await expect(account).not.toBeFocused();
    await page.keyboard.press(prefix + (key === 'Tab' ? 'Shift+Tab' : 'Tab'));
    await expect(account).toBeFocused();
  }
});
