import { expect, test } from '@playwright/test';
import { adminPassword, adminUser } from '../helpers/apiContext';
import { toAppPath } from '../pages/appPath';

test.describe('browser session continuity', () => {
  test.beforeEach(async ({ page }) => {
    // A first visit with real cookies but no persisted expiry models a new tab,
    // a restored browser session and users arriving from a direct document URL.
    const res = await page.request.post(toAppPath('/api/auth/login'), {
      data: { identifier: adminUser, password: adminPassword },
    });
    expect(res.ok()).toBeTruthy();
  });

  test('rapid navigation during initial authentication keeps both valid cookies', async ({
    page,
    context,
  }) => {
    const before = (await context.cookies()).find((c) => c.name.endsWith('leafwiki_rt'));
    expect(before).toBeDefined();
    let rotations = 0;
    context.on('request', (request) => {
      if (request.url().endsWith('/api/auth/refresh-token')) rotations++;
    });
    const checking = page.waitForRequest((r) => /\/api\/auth\/(me|refresh-token)$/.test(r.url()));
    await page.goto(toAppPath('/'), { waitUntil: 'commit' });
    await checking;
    await page.reload();
    await expect(page.getByTestId('user-menu-avatar')).toBeVisible();
    expect(rotations).toBe(0);
    const after = (await context.cookies()).find((c) => c.name.endsWith('leafwiki_rt'));
    expect(after?.value === before?.value).toBe(true);
  });

  test('two concurrent tabs with expired access use a single refresh and stay signed in', async ({
    page,
    context,
  }) => {
    await context.clearCookies({ name: /^(?:__Host-)?leafwiki_at$/ });
    const other = await context.newPage();
    const statuses: number[] = [];
    context.on('response', (response) => {
      if (response.url().endsWith('/api/auth/refresh-token')) statuses.push(response.status());
    });
    await Promise.all([page.goto(toAppPath('/')), other.goto(toAppPath('/'))]);
    for (const tab of [page, other]) {
      await expect(tab.getByTestId('user-menu-avatar')).toBeVisible();
    }
    expect(statuses).toEqual([200]);
    await Promise.all([page.reload(), other.reload()]);
    for (const tab of [page, other]) {
      await expect(tab.getByTestId('user-menu-avatar')).toBeVisible();
    }
    expect(statuses).toEqual([200]);
  });
  test('explicit logout after access expiry clears both tabs and does not log back in on reload', async ({
    page,
    context,
  }) => {
    const other = await context.newPage();
    await Promise.all([page.goto(toAppPath('/')), other.goto(toAppPath('/'))]);
    for (const tab of [page, other])
      await expect(tab.getByTestId('user-menu-avatar')).toBeVisible();
    await context.clearCookies({ name: /^(?:__Host-)?leafwiki_at$/ });
    await page.getByTestId('user-menu-avatar').click();
    await page.getByTestId('user-menu-logout').click();
    await expect(page.getByTestId('login-identifier')).toBeVisible();
    await expect(other.getByTestId('user-menu-avatar')).toBeHidden();
    expect((await context.cookies()).some((c) => c.name.endsWith('leafwiki_rt'))).toBe(false);
    await other.reload();
    await expect(other.getByTestId('login-identifier')).toBeVisible();
  });
});
