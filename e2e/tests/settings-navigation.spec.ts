import { randomUUID } from 'node:crypto';
import { type Page, expect, test } from '@playwright/test';
import { browserFetch, createPage, expectOk } from '../helpers/api';
import { adminPassword, adminUser } from '../helpers/apiContext';
import LoginPage from '../pages/LoginPage';
import ViewPage from '../pages/ViewPage';
import { toAppPath } from '../pages/appPath';

const desktop = { width: 1365, height: 900 };
const phone = { width: 320, height: 800 };

async function atSection(page: Page, section: 'account' | 'backup' | 'users') {
  await expect(page).toHaveURL((url) => url.pathname === toAppPath('/settings/' + section));
  if (section === 'account') {
    await expect(page.getByTestId('account-avatar-panel')).toBeVisible();
  } else {
    const title = section === 'backup' ? 'Git Content Backup' : 'User Management';
    await expect(
      page.getByRole('heading', { name: title, exact: true, level: 1 }),
    ).toBeInViewport();
  }
}

async function enterSettings(page: Page) {
  await new ViewPage(page).clickUserMenuAvatar();
  await page.getByTestId('user-menu-settings').click();
  await atSection(page, 'account');
}

async function expectDesktopNavigation(page: Page) {
  await expect(page.getByTestId('settings-nav')).toBeInViewport();
  await expect(page.getByTestId('sidebar-toggle-button')).toHaveCount(0);
  await expect(page.getByTestId('settings-nav-item-account')).toBeInViewport();
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize(desktop);
  await new LoginPage(page).loginViaApi(adminUser, adminPassword);
  await new ViewPage(page).expectUserLoggedIn();
});

test('desktop settings stay open without changing the document sidebar or its width', async ({
  page,
}) => {
  const slug = 'settings-nav-' + randomUUID();
  const content = 'Return to this document';
  await createPage(page, { slug, title: slug, content });
  await new ViewPage(page).goto('/' + slug);
  const toggle = page.getByTestId('sidebar-toggle-button');
  const grip = page.getByTestId('sidebar-resize-handle');
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await grip.press('ArrowRight');
  const width = await grip.getAttribute('aria-valuenow');
  expect(width).toBeTruthy();
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');

  await enterSettings(page);
  await expectDesktopNavigation(page);
  for (const section of ['backup', 'users'] as const) {
    await page.getByTestId('settings-nav-item-' + section).click();
    await atSection(page, section);
    await expectDesktopNavigation(page);
  }
  await page.getByTestId('exit-settings-button').click();
  await expect(page).toHaveURL((url) => url.pathname === toAppPath('/' + slug));
  await expect(page.locator('article')).toContainText(content);
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('#sidebar-container')).toHaveJSProperty('inert', true);

  await enterSettings(page);
  await expectDesktopNavigation(page);
  // A bookmarked section must work even after a full reload with the tree collapsed.
  await page.goto(toAppPath('/settings/backup'));
  await atSection(page, 'backup');
  await expectDesktopNavigation(page);
  await page.getByTestId('settings-nav-item-users').click();
  await atSection(page, 'users');
  await new ViewPage(page).goto('/' + slug);
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.click();
  await expect(grip).toHaveAttribute('aria-valuenow', width!);
});

test('mixed-case settings bookmarks keep the navigation and exit to the wiki', async ({ page }) => {
  await page.goto(toAppPath('/Settings/Account'));
  await expect(page.getByTestId('account-avatar-panel')).toBeVisible();
  await expectDesktopNavigation(page);
  await expect(page.getByTestId('settings-nav-item-account')).toHaveAttribute(
    'aria-current',
    'page',
  );
  await page.getByTestId('exit-settings-button').click();
  await expect(page.getByTestId('sidebar-toggle-button')).toBeVisible();
});

test('narrow settings keep account and site navigation available and Escape closes only the menu', async ({
  page,
}) => {
  await page.setViewportSize(phone);
  // The viewport changes before the desktop sidebar becomes a closed drawer.
  // Wait for that handoff so the avatar helper opens the mobile drawer.
  await expect(page.getByTestId('sidebar-toggle-button')).toHaveAttribute('aria-expanded', 'false');
  await enterSettings(page);
  const account = page.getByTestId('settings-nav-item-account');
  const site = page.getByTestId('settings-nav-site');
  await expect(account).toBeInViewport();
  await expect(site).toBeInViewport();
  await site.press('Enter');
  await expect(site).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByTestId('settings-nav-item-backup')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(site).toHaveAttribute('aria-expanded', 'false');
  await expect(site).toBeFocused();
  await atSection(page, 'account');
  for (const section of ['backup', 'users', 'backup'] as const) {
    const content = page.locator('#scroll-container');
    await content.evaluate((el) => (el.scrollTop = el.scrollHeight));
    await expect(site).toBeInViewport();
    await site.click();
    await page.getByTestId('settings-nav-item-' + section).click();
    await atSection(page, section);
    await expect(site).toHaveAttribute('aria-expanded', 'false');
  }
  const scroller = page.locator('#scroll-container');
  await scroller.evaluate((el) => (el.scrollTop = el.scrollHeight));
  await account.click();
  await atSection(page, 'account');
  await expect(scroller).toHaveJSProperty('scrollTop', 0);
  await site.click();
  await expect(site).toHaveAttribute('aria-expanded', 'true');
  await page.setViewportSize(desktop);
  await expectDesktopNavigation(page);
  await expect(page.getByRole('menu')).toHaveCount(0);
  await page.setViewportSize(phone);
  await expect(site).toHaveAttribute('aria-expanded', 'false');
  await atSection(page, 'account');
});

test('viewers have only account settings on desktop and narrow screens, including admin bookmarks', async ({
  page,
  browser,
}) => {
  const username = 'reader' + randomUUID().slice(0, 8);
  const password = 'Read-' + randomUUID();
  const users = toAppPath('/api/users');
  const { id } = expectOk(
    await browserFetch<{ id: string }>(page, users, {
      method: 'POST',
      body: { username, email: username + '@example.org', role: 'viewer', password },
    }),
    'create viewer',
  );
  const reader = await browser.newPage({ baseURL: new URL(page.url()).origin, viewport: desktop });
  try {
    await new LoginPage(reader).loginViaApi(username, password);
    await enterSettings(reader);
    await expectDesktopNavigation(reader);
    await expect(reader.getByTestId(/^settings-nav-item-/)).toHaveCount(1);
    await reader.setViewportSize(phone);
    await expect(reader.getByTestId('settings-nav-item-account')).toBeInViewport();
    await expect(reader.getByTestId('settings-nav-site')).toHaveCount(0);
    await reader.goto(toAppPath('/settings/backup'));
    await atSection(reader, 'account');
    await expect(reader.getByTestId('settings-notice')).toBeVisible();
    await expect(reader.getByTestId('settings-nav-site')).toHaveCount(0);
    await expect(reader.getByTestId(/^settings-nav-item-(backup|users)$/)).toHaveCount(0);
  } finally {
    await reader.close();
    expectOk(await browserFetch(page, users + '/' + id, { method: 'DELETE' }), 'remove viewer');
  }
});
