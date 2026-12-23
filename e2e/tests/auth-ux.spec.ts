import { type Page, expect, test } from '@playwright/test';
import { toAppPath } from '../pages/appPath';

// Only mock mail transport and email-link responses. Real SMTP tokens,
// redemption, and session issuance are exercised by the Go router suite.
async function enableMail(page: Page) {
  await page.route('**/api/config', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), smtpEnabled: true } });
  });
}

test('login waits for one request and returns to the original page after a reset detour', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await enableMail(page);
  await page.route('**/api/auth/password/forgot', (route) =>
    route.fulfill({ json: { message: 'Accepted' } }),
  );
  const target = toAppPath('/settings/account?tab=security#profile');
  await page.goto(target);
  await page.getByTestId('login-forgot-password-link').click();
  await page.getByTestId('forgot-password-identifier').fill('example');
  await page.getByTestId('forgot-password-submit').click();
  await expect(page.getByText(/three links per hour/)).toBeVisible();
  await page.getByRole('link', { name: 'Back to login' }).click();
  let submissions = 0;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/api/auth/login', async (route) => {
    submissions++;
    await gate;
    await route.continue();
  });
  const login = page.getByTestId('login-submit');
  await page.getByTestId('login-identifier').fill(process.env.E2E_ADMIN_USER || 'admin');
  await page.getByTestId('login-password').fill(process.env.E2E_ADMIN_PASSWORD || 'admin');
  try {
    await login.click();
    await expect(login).toBeDisabled();
    await page.locator('form').evaluate((form: HTMLFormElement) => form.requestSubmit());
    await expect.poll(() => submissions).toBe(1);
  } finally {
    release();
  }
  await expect(page).toHaveURL((url) => url.pathname + url.search + url.hash === target);
  expect(submissions).toBe(1);
});

test('mail links show the invited identity only after validation and let expired reset links start over', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await enableMail(page);
  await page.route('**/api/auth/email-link/preview', (route) => {
    const { purpose } = route.request().postDataJSON();
    if (purpose === 'invite')
      return route.fulfill({ json: { username: 'colleague', role: 'viewer' } });
    return route.fulfill({
      status: 422,
      json: {
        error: {
          code: 'auth_token_invalid',
          message: 'Invalid',
          template: 'invalid or expired token',
        },
      },
    });
  });
  await page.goto(toAppPath('/accept-invite?token=sample.link'));
  await expect(page.getByTestId('invite-identity')).toHaveText('colleague · Viewer');
  await expect(page.getByTestId('set-password-new')).toBeVisible();
  await page.goto(toAppPath('/reset-password?token=sample.expired'));
  await expect(page.getByRole('alert')).toContainText('expired');
  await expect(page.getByTestId('set-password-new')).toHaveCount(0);
  await page.getByRole('link', { name: 'Request a new link' }).click();
  await expect(page.getByTestId('forgot-password-identifier')).toBeVisible();
});

test('external login receives the protected page with its deployment prefix', async ({ page }) => {
  await page.route('**/api/config', async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      json: { ...(await response.json()), loginUrl: toAppPath('/mock-sign-in') },
    });
  });
  await page.route('**/mock-sign-in?*', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<p>Identity provider</p>' }),
  );
  const target = toAppPath('/auth-example?tab=reader#part');
  await page.goto(target);
  await expect(page.getByText('Identity provider')).toBeVisible();
  const redirected = new URL(page.url());
  expect(redirected.searchParams.get('redirect_uri')).toBe(redirected.origin + target);
});

test('public reading preserves a signed-in admin bookmark before the first identity check', async ({
  page,
}) => {
  const response = await page.request.post(toAppPath('/api/auth/login'), {
    data: {
      identifier: process.env.E2E_ADMIN_USER || 'admin',
      password: process.env.E2E_ADMIN_PASSWORD || 'admin',
    },
  });
  expect(response.ok()).toBeTruthy();
  // No persisted session hint. The real /me request determines the account.
  await page.route('**/api/config', async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      json: {
        ...(await response.json()),
        publicAccess: true,
        userManagementUrl: '/managed-users',
        httpRemoteUserEnabled: true,
      },
    });
  });
  await page.goto(toAppPath('/settings/users'));
  await expect(page.getByTestId('settings-notice')).toContainText('managed externally');
  await expect(page.getByTestId('settings-nav-item-users')).toHaveAttribute(
    'href',
    '/managed-users',
  );
  await expect(page.getByTestId('change-own-password-panel')).toHaveCount(0);
  await expect(page.getByTestId('totp-status')).toHaveCount(0);
});
