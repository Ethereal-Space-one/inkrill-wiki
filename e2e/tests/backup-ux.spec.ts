import { expect, test } from '@playwright/test';
import { adminPassword, adminUser, createPageViaApi } from '../helpers/apiContext';
import LoginPage from '../pages/LoginPage';
import SnapshotSettingsPage from '../pages/SnapshotSettingsPage';
import ViewPage from '../pages/ViewPage';
import { toAppPath } from '../pages/appPath';

test.beforeEach(async ({ page }) => {
  await new LoginPage(page).loginViaApi(adminUser, adminPassword);
  await new ViewPage(page).expectUserLoggedIn();
});

test('unconfigured Git backup explains sync and keeps credentials and schedule optional to view', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 720 });
  const writes: string[] = [];
  await page.route('**/api/admin/backup/**', async (route) => {
    if (route.request().method() !== 'GET') writes.push(route.request().url());
    await route.fulfill({ json: { enabled: false, available: true } });
  });
  await page.goto(toAppPath('/settings/backup'));
  const form = page.locator('.settings');
  await expect(form.getByRole('heading', { name: 'Git Content Backup' })).toHaveCount(1);
  await expect(form.getByText('Disabled', { exact: true })).toBeVisible();
  await expect(form.getByText('No repository selected yet.')).toBeVisible();
  await expect(form.getByText(/Git backs up pages and attachments/)).toBeVisible();
  await expect(form.getByText(/Saving starts a sync immediately/)).toBeVisible();
  const remote = form.getByLabel('Remote repository URL');
  const auth = form.getByRole('button', { name: /Authentication/ });
  const schedule = form.getByRole('button', { name: /Schedule and advanced settings/ });
  await expect(auth).toHaveAttribute('aria-expanded', 'false');
  await expect(schedule).toHaveAttribute('aria-expanded', 'false');
  await expect(form.getByRole('button', { name: 'Save and apply' })).toBeDisabled();
  await form.getByRole('button', { name: 'SSH', exact: true }).click();
  await expect(remote).toHaveValue('');
  await expect(remote).toHaveAttribute('placeholder', /^git@/);
  await auth.click();
  await expect(form.locator('#backup-ssh-key')).toBeVisible();
  await remote.fill('https://example.invalid/wiki.git');
  await expect(form.locator('#backup-ssh-key')).toHaveCount(0);
  await expect(form.locator('#backup-http-pass')).toBeVisible();
  await schedule.click();
  await form.locator('#backup-interval').fill('1');
  await schedule.click();
  await expect(schedule).toContainText(/between 2 and 1440/);
  await expect(form.getByRole('button', { name: 'Save and apply' })).toBeDisabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  expect(writes).toEqual([]);
});

test('Git backup keeps only non-sensitive changes during a visit to settings', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 820 });
  const writes: string[] = [];
  await page.route('**/api/admin/backup/**', async (route) => {
    if (route.request().method() !== 'GET') writes.push(route.request().method());
    await route.fulfill({ json: { enabled: false, available: true } });
  });
  await page.goto(toAppPath('/settings/backup'));
  const form = page.locator('.settings');
  const url = form.getByLabel('Remote repository URL');
  const auth = form.getByRole('button', { name: /Authentication/ });
  const schedule = form.getByRole('button', { name: /Schedule and advanced settings/ });
  const password = form.locator('#backup-http-pass');
  await auth.click();
  await url.pressSequentially('https:');
  await expect(password).toBeVisible();
  await expect(form.getByRole('button', { name: 'Save and apply' })).toBeDisabled();
  await url.fill('https://example.invalid/wiki.git');
  await password.fill('not-a-real-password');
  await schedule.click();
  await form.locator('#backup-branch').fill('team-docs');
  await form.locator('a[href$="/settings/snapshots"]').click();
  await expect(url).toHaveCount(0);
  await page.goBack();
  await expect(url).toHaveValue('https://example.invalid/wiki.git');
  await schedule.click();
  await expect(form.locator('#backup-branch')).toHaveValue('team-docs');
  await auth.click();
  await expect(password).toHaveValue('');
  await form.getByRole('button', { name: 'Discard changes' }).click();
  await expect(url).toHaveValue('');
  await expect(form.locator('#backup-branch')).toHaveValue('main');
  expect(writes).toEqual([]);
});

test('Git status refresh, connection retry and force push cancellation are separate operations', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 720 });
  const writes: string[] = [];
  let diverged = false;
  await page.route('**/api/admin/backup/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() !== 'GET') {
      writes.push(path);
      if (path.endsWith('/config/test') && writes.length === 2) {
        await route.fulfill({ json: { ok: true } });
      } else {
        await route.fulfill({ status: 409, json: { error: 'offline' } });
      }
      return;
    }
    if (path.endsWith('/status')) {
      await route.fulfill({
        json: {
          enabled: true,
          status: {
            lastBackupAt: null,
            lastError: '',
            needsIntervention: diverged,
            conflictKind: diverged ? 'diverged' : undefined,
          },
        },
      });
    } else {
      await route.fulfill({ json: { available: true, enabled: true } });
    }
  });
  await page.goto(toAppPath('/settings/backup'));
  const form = page.locator('.settings');
  const testButton = form.getByRole('button', { name: 'Test connection' });
  const remote = form.getByLabel('Remote repository URL');
  await remote.fill('https://example.invalid/test.git');
  await testButton.click();
  await expect(form.getByRole('alert')).toBeVisible();
  await expect(remote).toHaveValue('https://example.invalid/test.git');
  await testButton.click();
  await expect(form.getByText(/Connection succeeded/)).toBeVisible();
  await expect(form.getByRole('button', { name: 'Save and apply' })).toBeEnabled();
  await expect(form.getByRole('button', { name: 'Pull and push' })).toBeVisible();
  await expect(form.getByRole('button', { name: 'Pull from Git and rebuild index' })).toBeVisible();
  await expect(form.getByRole('button', { name: 'Rescan files and rebuild index' })).toBeVisible();
  diverged = true;
  await form.getByRole('button', { name: 'Refresh status' }).click();
  const force = form.getByRole('button', { name: 'Force Push' });
  await force.click();
  await expect(page.getByRole('alertdialog').getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(force).toBeFocused();
  await expect(remote).toHaveValue('https://example.invalid/test.git');
  expect(writes).toEqual(Array(2).fill(toAppPath('/api/admin/backup/config/test')));
});

test('backup confirmation identifies the archive, supports cancel and clears invalid uploads', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 720 });
  const writes: string[] = [];
  const firstId = 'snapshot-20260101-000035';
  const id = firstId + '-2';
  await page.route(/\/api\/admin\/(snapshot|restore)(\/.*)?$/, async (route) => {
    const request = route.request();
    if (request.method() !== 'GET') {
      writes.push(request.url());
      await route.fulfill({ status: 409, json: {} });
    } else if (request.url().endsWith('/snapshot')) {
      await route.fulfill({
        json: {
          snapshots: [firstId, id].map((recordId) => ({
            id: recordId,
            createdAt: '2026-01-01T00:00:35Z',
            sizeBytes: 1024,
          })),
        },
      });
    } else await route.continue();
  });
  const snapshots = new SnapshotSettingsPage(page);
  await snapshots.goto();
  const row = page.getByRole('group', { name: id, exact: true });
  await expect(page.getByText(firstId, { exact: true })).toBeVisible();
  await expect(row.getByText(id, { exact: true })).toBeVisible();
  await expect(row.locator('time')).toHaveText(/:35.*UTC[+-]\d{2}:\d{2}/);
  const timestamp = await row.locator('time').innerText();
  const dialog = page.getByRole('alertdialog');
  for (const name of ['Delete', 'Restore']) {
    const trigger = row.getByRole('button', { name, exact: true });
    await trigger.click();
    await expect(dialog.getByText(id, { exact: true })).toBeVisible();
    await expect(dialog.locator('time')).toHaveText(timestamp);
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(trigger).toBeFocused();
  }
  const area = page.locator('.settings__section', {
    has: page.getByRole('heading', { name: 'Restore from Uploaded Backup' }),
  });
  const input = area.locator('input[type="file"]');
  const restore = area.getByRole('button', { name: 'Restore', exact: true });
  await input.setInputFiles({
    name: 'empty.zip',
    mimeType: 'application/zip',
    buffer: Buffer.alloc(0),
  });
  await expect(area.getByRole('alert')).toContainText('non-empty ZIP');
  await expect(restore).toBeDisabled();
  await input.setInputFiles({
    name: 'selected.zip',
    mimeType: 'application/zip',
    buffer: Buffer.from('preview'),
  });
  await restore.click();
  await expect(dialog).toContainText('selected.zip');
  await expect(dialog).toContainText('logs everyone out');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await area.getByRole('button', { name: 'Clear selection' }).click();
  await expect(restore).toBeDisabled();
  await expect(input).toHaveValue('');
  expect(writes).toEqual([]);
});

test('broken-link retry opens the source, and only an explicit local scan rebuilds the index', async ({
  page,
}) => {
  const slug = 'source-' + Date.now();
  const missing = 'missing-' + Date.now();
  await createPageViaApi(page.request, {
    slug,
    title: slug,
    content: '[repair](/' + missing + ')',
  });
  await page.setViewportSize({ width: 320, height: 740 });
  const writes: string[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && /\/api\/admin\/(backup|resync)/.test(request.url())) {
      writes.push(new URL(request.url()).pathname);
    }
  });
  let fail = true;
  await page.route('**/api/links/broken', (route) =>
    fail ? route.fulfill({ status: 500, json: {} }) : route.continue(),
  );
  await page.goto(toAppPath('/settings/brokenLinks'));
  const panel = page.locator('.settings');
  await expect(panel.getByText('Failed to load broken links.')).toBeVisible();
  await expect(panel.getByText('No broken links')).toHaveCount(0);
  fail = false;
  await panel.getByRole('button', { name: 'Retry', exact: true }).click();
  const group = panel.locator('section').filter({ hasText: missing });
  const link = group.getByRole('link', { name: slug, exact: true });
  await expect(link).toBeVisible();
  await expect(panel.getByTestId('broken-index-read')).toContainText('Index read');
  await expect(panel.getByText(/Last successful scan/)).toHaveCount(0);
  await panel.getByTestId('broken-maintenance').locator('summary').click();
  expect(writes).toEqual([]);
  await panel.getByRole('button', { name: 'Rescan files and rebuild index' }).click();
  await expect(panel.getByText(/Last successful scan/)).toBeVisible();
  expect(writes).toEqual([toAppPath('/api/admin/resync')]);
  await expect(group.getByText('/' + slug, { exact: true })).toBeVisible();
  await link.click();
  await expect(page).toHaveURL((url) => url.pathname === toAppPath('/' + slug));
});
