import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import {
  createPageViaApi,
  csrfHeader,
  loggedIn,
  uploadAttachmentViaApi,
} from '../helpers/apiContext';
import { loginEditor } from '../helpers/visualEditor';
import { toAppPath } from '../pages/appPath';
import EditPage from '../pages/EditPage';
import ViewPage from '../pages/ViewPage';

const inline = process.env.E2E_COLLABORATION === '1' && process.env.E2E_INLINE_EDITING === '1';

test('history opens the archived Chinese attachment even after the live file is deleted', async ({
  page,
}) => {
  const slug = 'file-history-' + randomUUID();
  await loginEditor(page);
  const ctx = page.request;
  const id = await createPageViaApi(ctx, { slug, title: slug, content: 'First' });
  const api = toAppPath('/api/pages/' + id);
  const name = '评审纪要-修订版.txt';
  await uploadAttachmentViaApi(ctx, id, name);
  const { version } = await (await ctx.get(api)).json();
  const headers = await csrfHeader(ctx);
  const content = '[纪要](/assets/' + id + '/' + name + '?view=1#notes)';
  const update = await ctx.put(api, { headers, data: { title: slug, slug, content, version } });
  expect(update.ok()).toBeTruthy();
  const head = await (await ctx.get(api + '/revisions/latest')).json();
  const removed = await ctx.delete(api + '/assets/' + encodeURIComponent(name), { headers });
  expect(removed.ok()).toBeTruthy();
  await page.goto(toAppPath('/history/' + slug));
  const href = await page
    .getByRole('tabpanel')
    .getByRole('link', { name: '纪要' })
    .getAttribute('href');
  expect(decodeURIComponent(href!)).toBe(
    api + '/revisions/' + head.id + '/assets/' + name + '?view=1#notes',
  );
  const response = await ctx.get(href!);
  expect(response.status()).toBe(200);
  expect(await response.text()).toBe('hello');
});

test('a failed attachment list can be retried and a cancelled deletion leaves the file intact', async ({
  page,
}) => {
  test.skip(inline, 'The full file manager belongs to the compatibility toolbar');
  const slug = 'files-' + randomUUID();
  const ctx = await loggedIn();
  try {
    const id = await createPageViaApi(ctx, { slug, title: slug, content: 'Keep this text.' });
    await uploadAttachmentViaApi(ctx, id, 'retained.txt');
    await loginEditor(page);
    await page.goto(toAppPath('/' + slug));
    await new ViewPage(page).clickEditPageButton();
    await page.route(
      '**/api/pages/' + id + '/assets',
      (route) => route.fulfill({ status: 503, json: { error: 'offline' } }),
      { times: 1 },
    );
    const writes: string[] = [];
    page.on('request', (request) => {
      if (request.method() === 'DELETE') writes.push(request.url());
    });
    await new EditPage(page).openAssetManager();
    await page.getByTestId('asset-retry').click();
    const row = page.getByTestId('asset-item').filter({ hasText: 'retained.txt' });
    const remove = row.getByTestId('asset-delete-button');
    await remove.click();
    const confirmation = page.getByTestId('asset-delete-confirmation');
    await expect(confirmation).toContainText('retained.txt');
    await expect(confirmation.getByRole('button', { name: 'Cancel' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(confirmation).toBeHidden();
    await expect(remove).toBeFocused();
    await expect(row).toBeVisible();
    expect(writes).toEqual([]);
    await remove.click();
    await page.getByTestId('asset-delete-confirm').click();
    await expect(row).toHaveCount(0);
    expect(writes).toHaveLength(1);
    const listing = await ctx.get('/api/pages/' + id + '/assets');
    expect((await listing.json()).files).toEqual([]);
  } finally {
    await ctx.dispose();
  }
});

test('a failed attachment preview can retry and returns focus to the same item', async ({
  page,
}) => {
  const slug = 'image-' + randomUUID();
  const ctx = await loggedIn();
  try {
    const id = await createPageViaApi(ctx, { slug, title: slug, content: 'Picture' });
    const upload = await ctx.post('/api/pages/' + id + '/assets', {
      headers: await csrfHeader(ctx),
      multipart: {
        file: {
          name: 'upload-test.png',
          mimeType: 'image/png',
          buffer: readFileSync(path.resolve(__dirname, '../assets/upload-test.png')),
        },
      },
    });
    expect(upload.status()).toBe(201);
    // The sidebar may fetch a thumbnail before the dialog opens. Keep the
    // image unavailable through both requests, then recover only on retry.
    let unavailable = true;
    await page.route('**/assets/**/upload-test.png*', (route) =>
      unavailable
        ? route.fulfill({ status: 404, headers: { 'Cache-Control': 'no-store' }, body: '' })
        : route.continue(),
    );
    await loginEditor(page);
    await page.goto(toAppPath('/' + slug));
    const trigger = page.getByTestId('toc-preview-upload-test.png');
    await expect(trigger).toBeVisible();
    await trigger.focus();
    await trigger.press('Enter');
    const preview = page.getByRole('dialog');
    await expect(preview.getByRole('alert')).toContainText('Image unavailable');
    unavailable = false;
    await preview.getByRole('button', { name: 'Retry' }).click();
    await expect
      .poll(() =>
        preview.getByRole('img').evaluate((img) => (img as HTMLImageElement).naturalWidth),
      )
      .toBeGreaterThan(0);
    await page.keyboard.press('Escape');
    await expect(trigger).toBeFocused();
  } finally {
    await ctx.dispose();
  }
});

test('history confirms the exact target and reports unavailable attachments without a successful restore', async ({
  page,
}) => {
  test.skip(inline, 'Inline history opens in a drawer');
  const slug = 'past-' + randomUUID();
  const ctx = await loggedIn();
  try {
    const id = await createPageViaApi(ctx, { slug, title: slug, content: 'Original' });
    await uploadAttachmentViaApi(ctx, id, 'earlier.txt');
    await uploadAttachmentViaApi(ctx, id, 'latest.txt');
    await loginEditor(page);
    await page.goto(toAppPath('/' + slug));
    await new ViewPage(page).openCurrentPageHistory();
    const revision = page.locator('button[data-testid^="history-sidebar-revision-"]').nth(1);
    await revision.click();
    const target = (await revision.getAttribute('data-testid'))!.slice(
      'history-sidebar-revision-'.length,
    );
    await page.getByTestId('page-history-page-restore').click();
    const summary = page.getByTestId('restore-revision-dialog-target');
    await expect(summary).toContainText(target);
    await expect(page.getByTestId('restore-revision-dialog-button-cancel')).toBeFocused();
    await page.route('**/api/pages/' + id + '/revisions/' + target + '/restore', (route) =>
      route.fulfill({
        status: 500,
        json: {
          error: {
            code: 'revision_restore_assets_missing',
            message: 'Restore assets are unavailable',
            template: 'Restore assets are unavailable',
            args: [],
          },
        },
      }),
    );
    await page.getByTestId('restore-revision-dialog-button-confirm').click();
    await expect(page.getByText(/Nothing was restored/).first()).toBeVisible();
    await expect(page.getByTestId('page-history-page-restore')).toBeEnabled();
    const listing = await ctx.get('/api/pages/' + id + '/assets');
    expect((await listing.json()).files).toHaveLength(2);
  } finally {
    await ctx.dispose();
  }
});

test('inline file management separates uploading, undoing a reference, and deleting the file', async ({
  page,
}) => {
  test.skip(!inline, 'Requires inline editing');
  const ctx = await loggedIn();
  const slug = 'files-' + randomUUID();
  try {
    const id = await createPageViaApi(ctx, { slug, title: slug, content: 'Evidence' });
    const read = async () => (await (await ctx.get('/api/pages/' + id)).json()).content.trim();
    const files = async () => (await (await ctx.get('/api/pages/' + id + '/assets')).json()).files;
    await loginEditor(page);
    await page.goto(toAppPath('/' + slug));
    const doc = page.locator('article .live-editor');
    const get = (name: string) => page.getByTestId(name);
    await expect(doc).toHaveAttribute('contenteditable', 'true');
    await doc.locator('p').click();
    await page.keyboard.press('End');
    const manage = async () => {
      await get('live-commands').click();
      await get('live-panel-insert').click();
      await get('live-command-files').click();
      await expect(page.getByRole('dialog')).toBeVisible();
    };
    await manage();
    await page
      .getByRole('dialog')
      .locator('input[type=file]')
      .setInputFiles(path.resolve(__dirname, '../assets/upload-test.png'));
    const row = get('asset-item').filter({ hasText: 'upload-test.png' });
    await expect(row).toBeVisible();
    expect(await read()).toBe('Evidence');
    await page.keyboard.press('Escape');
    await expect(get('toc-preview-upload-test.png')).toBeVisible();
    await manage();
    await row.getByTestId('asset-insert-default-button').click();
    await expect.poll(read).toContain('upload-test.png');
    await expect(doc).toBeFocused();
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(read).toBe('Evidence');
    expect(await files()).toHaveLength(1);
    await page.setViewportSize({ width: 320, height: 675 });
    await manage();
    const remove = row.getByTestId('asset-delete-button');
    await remove.click();
    const confirmation = get('asset-delete-confirmation');
    await expect(confirmation).toContainText('upload-test.png');
    await expect(confirmation.getByRole('button', { name: 'Cancel' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(remove).toBeFocused();
    expect(await files()).toHaveLength(1);
    await remove.click();
    await get('asset-delete-confirm').click();
    await expect(row).toHaveCount(0);
    await page.keyboard.press('Escape');
    await page.setViewportSize({ width: 1280, height: 820 });
    await expect(get('toc-preview-upload-test.png')).toHaveCount(0);
    expect(await files()).toHaveLength(0);
    expect(await read()).toBe('Evidence');
  } finally {
    await ctx.dispose();
  }
});

test('a late upload refreshes the visible attachment list after closing the manager', async ({
  page,
}) => {
  test.skip(!inline, 'Requires inline editing');
  const ctx = await loggedIn();
  const slug = 'late-upload-' + randomUUID();
  try {
    const id = await createPageViaApi(ctx, { slug, title: slug, content: 'Evidence' });
    await loginEditor(page);
    await page.goto(toAppPath('/' + slug));
    const doc = page.locator('article .live-editor');
    await expect(doc).toHaveAttribute('contenteditable', 'true');
    await doc.locator('p').click();
    const get = (name: string) => page.getByTestId(name);
    await get('live-commands').click();
    await get('live-panel-insert').click();
    await get('live-command-files').click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    const endpoint = '**/api/pages/' + id + '/assets';
    let release!: () => void;
    const hold = new Promise<void>((resolve) => (release = resolve));
    await page.route(endpoint, async (route) => {
      if (route.request().method() === 'POST') await hold;
      await route.continue();
    });
    try {
      const uploading = page.waitForRequest(
        (req) => req.method() === 'POST' && req.url().endsWith('/' + id + '/assets'),
      );
      await dialog
        .locator('input[type=file]')
        .setInputFiles(path.resolve(__dirname, '../assets/upload-test.png'));
      await uploading;
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
    } finally {
      release();
    }
    await expect
      .poll(async () => (await (await ctx.get('/api/pages/' + id + '/assets')).json()).files.length)
      .toBe(1);
    await expect(get('toc-preview-upload-test.png')).toBeVisible();
    expect((await (await ctx.get('/api/pages/' + id)).json()).content.trim()).toBe('Evidence');
  } finally {
    await ctx.dispose();
  }
});
