import { expect, test } from '@playwright/test';
import { toAppPath } from '../pages/appPath';

test('the default sign-in stays centered and labels remain visible while checking credentials', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  let requests = 0;
  await page.route('**/api/auth/login', (route) => {
    requests++;
    return route.fulfill({ json: { requiresTotp: true, loginChallengeToken: 'test' } });
  });
  await page.goto(toAppPath('/login'));
  const panel = page.locator('.login__panel');
  await expect(panel).toBeVisible();
  const box = (await panel.boundingBox())!;
  expect(Math.abs(box.x + box.width / 2 - 640)).toBeLessThan(3);
  expect(Math.abs(box.y + box.height / 2 - 400)).toBeLessThan(3);
  const password = page.getByLabel('Password', { exact: true });
  await page.getByLabel('Username or Email').fill('example');
  await password.fill('test-value');
  await expect(page.locator('label')).toHaveText(['Username or Email', 'Password']);
  await expect(password).toHaveAttribute('type', 'password');
  await page.getByRole('button', { name: 'Show password' }).click();
  await expect(password).toHaveAttribute('type', 'text');
  await page.getByRole('button', { name: 'Hide password' }).click();
  expect(requests).toBe(0);
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('login-totp-code')).toBeVisible();
  await expect(page.locator('label')).toBeVisible();
  await page.locator('.login__totp-back').last().click();
  await expect(password).toHaveAttribute('type', 'password');
  await expect(password).toHaveValue('test-value');
  expect(requests).toBe(1);
});

test('only a working custom logo uses two columns, with a narrow fallback', async ({ page }) => {
  await page.route('**/api/branding', async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      json: {
        ...(await response.json()),
        siteName: 'DesignStudio'.repeat(4),
        logoFile: 'sample.svg',
      },
    });
  });
  let broken = false;
  await page.route('**/branding/sample.svg*', (route) =>
    broken
      ? route.fulfill({ status: 404 })
      : route.fulfill({
          contentType: 'image/svg+xml',
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="80"><rect width="160" height="80" fill="green"/></svg>',
        }),
  );
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(toAppPath('/login'));
  const panel = page.locator('.login__panel');
  await expect(panel).toHaveAttribute('data-branded', 'true');
  const heading = page.getByRole('heading', { level: 1 });
  const title = (await heading.boundingBox())!;
  const form = page.locator('.login__form');
  expect(title.x + title.width).toBeLessThanOrEqual((await form.boundingBox())!.x + 1);
  await page.setViewportSize({ width: 320, height: 568 });
  await expect(panel).toHaveCSS('display', 'block');
  await expect(page.getByTestId('login-submit')).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  broken = true;
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.reload();
  await expect(heading).toContainText('DesignStudio');
  await expect(heading.locator('img')).toHaveAttribute('src', /favicon\.svg$/);
  await expect(panel).toHaveCSS('display', 'block');
});
