import path from 'path';
import { randomUUID } from 'crypto';
import { expect, test } from '@playwright/test';
import { browserFetch, expectOk, pageByPathUrl } from '../helpers/api';
import ImporterPage from '../pages/ImporterPage';
import LoginPage from '../pages/LoginPage';
import { toAppPath } from '../pages/appPath';

const zip = path.resolve(__dirname, '../../internal/importer/fixtures/import-conflict.zip');
const planPath = '/api/import/plan';

test.beforeEach(async ({ page }) => {
  await new LoginPage(page).loginViaApi(
    process.env.E2E_ADMIN_USER || 'admin',
    process.env.E2E_ADMIN_PASSWORD || 'admin',
  );
});

test('a narrow import review preserves the renamed result and filter across page visits', async ({
  page,
}) => {
  const importer = new ImporterPage(page);
  await page.setViewportSize({ width: 320, height: 760 });
  await importer.goto();
  await importer.clearImportPlanIfPresent();
  await importer.uploadZip(zip, 'import-conflict.zip');
  await page.getByRole('button', { name: 'Preview import plan' }).click();
  const rename = page.getByRole('textbox', { name: 'Page slug for Review Page.md', exact: true });
  await rename.fill('../invalid');
  const skipFirst = page.getByRole('checkbox', { name: 'Skip Review Page.md', exact: true });
  await skipFirst.check();
  await expect(rename).toBeDisabled();
  await skipFirst.uncheck();
  await expect(rename).toHaveValue('../invalid');
  await expect(rename).toHaveAttribute('aria-invalid', 'true');
  const renamed = 'import-review-' + randomUUID();
  await rename.fill(renamed);
  await skipFirst.check();
  await expect(rename).toHaveValue(renamed);
  await skipFirst.uncheck();
  await expect(rename).toHaveValue(renamed);
  await expect(page.locator('.importer [role="alert"]')).toHaveCount(0);
  await expect(
    page.locator('[data-sonner-toast]').filter({ hasText: 'Target path conflict' }),
  ).toHaveCount(0);
  await page.getByRole('checkbox', { name: 'Skip review-page.md', exact: true }).check();
  await expect(rename).toHaveAttribute('aria-invalid', 'false');
  await expect(
    page.getByRole('button', { name: 'Confirm import of 1 page', exact: true }),
  ).toBeEnabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await importer.executeImportPlan();
  const panel = page.locator('.importer');
  const search = panel.getByRole('searchbox');
  const created = panel.getByRole('button', { name: 'Created', exact: true });
  await created.click();
  await search.fill(renamed);
  const link = panel.getByRole('link', { name: 'Open page ' + renamed });
  await expect(link).toHaveAttribute('href', toAppPath('/' + renamed));
  await link.click();
  await expect(page.locator('article')).toContainText('First body');
  await page.goBack();
  await expect(link).toBeFocused();
  await expect(link).toBeInViewport();
  await expect(search).toHaveValue(renamed);
  await expect(created).toHaveAttribute('aria-pressed', 'true');
  await panel.getByRole('button', { name: 'Skipped', exact: true }).click();
  await panel.getByRole('button', { name: 'Clear filters' }).click();
  await expect(panel.getByText(/Skipped during review/)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await importer.startNewImport();
  expect((await browserFetch(page, pageByPathUrl(renamed))).status).toBe(200);
});

test('a stale clear request refreshes the real plan without clearing or executing it', async ({
  page,
}) => {
  const importer = new ImporterPage(page);
  await importer.goto();
  await importer.clearImportPlanIfPresent();
  await importer.uploadZip(zip, 'import-conflict.zip');
  await page.getByRole('button', { name: 'Preview import plan' }).click();
  await importer.expectPlanItemCount(2);
  const actual = expectOk(
    await browserFetch<{ id: string; execution_status: string }>(page, planPath),
    'load plan',
  );
  await page.route(
    '**/api/import/plan',
    async (route) => {
      await route.fulfill({ json: { ...actual, id: 'outdated-plan' } });
    },
    { times: 1 },
  );
  await page.reload();
  await importer.expectPlanItemCount(2);
  const clear = page.getByRole('button', { name: 'Clear Import Plan' });
  const response = page.waitForResponse(
    (r) => r.request().method() === 'DELETE' && r.url().includes(planPath),
  );
  const refreshed = page.waitForResponse(
    (r) => r.request().method() === 'GET' && r.url().includes(planPath),
  );
  await clear.click();
  const stale = await response;
  expect(stale.status()).toBe(409);
  expect(new URL(stale.url()).searchParams.get('expected_status')).toBe('planned');
  expect(await (await refreshed).json()).toMatchObject({
    id: actual.id,
    execution_status: 'planned',
  });
  await importer.clearImportPlan();
});

test('an upload from an older empty tab cannot replace the reviewed plan', async ({ page }) => {
  const first = new ImporterPage(page);
  await first.goto();
  await first.clearImportPlanIfPresent();
  const secondPage = await page.context().newPage();
  const second = new ImporterPage(secondPage);
  try {
    await second.goto();
    await second.uploadZip(zip, 'import-conflict.zip');
    await first.uploadZip(zip, 'import-conflict.zip');
    await page.getByRole('button', { name: 'Preview import plan' }).click();
    await first.expectPlanItemCount(2);
    const planned = expectOk(await browserFetch<{ id: string }>(page, planPath), 'load first plan');
    const response = secondPage.waitForResponse(
      (r) => r.request().method() === 'POST' && r.url().includes(planPath),
    );
    await secondPage.getByRole('button', { name: 'Preview import plan' }).click();
    expect((await response).status()).toBe(409);
    await second.expectPlanItemCount(2);
    expect(expectOk(await browserFetch<{ id: string }>(page, planPath), 'load saved plan').id).toBe(
      planned.id,
    );
  } finally {
    await secondPage.close();
    await first.clearImportPlanIfPresent();
  }
});
