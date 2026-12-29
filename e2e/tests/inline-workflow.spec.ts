import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { type Page, expect, test } from '@playwright/test';
import { browserFetch, createPage, expectOk, pageByPathUrl } from '../helpers/api';
import { loginEditor } from '../helpers/visualEditor';
import { toAppPath } from '../pages/appPath';
import AddPageDialog from '../pages/AddPageDialog';
import CopyPageDialog from '../pages/CopyPageDialog';
import ViewPage from '../pages/ViewPage';
import TreeView from '../pages/TreeView';

const body = (page: Page) => page.locator('article .live-editor');
const ready = async (page: Page) => {
  await expect(page.getByTestId('live-status')).toHaveAttribute('data-status', 'saved', {
    timeout: 12000,
  });
  await expect(page.getByTestId('edit-page-button')).toHaveCount(0);
  await expect(body(page)).toHaveAttribute('contenteditable', 'true');
};
async function command(page: Page, name: string) {
  await page.getByTestId('live-commands').click();
  await page.getByTestId('live-panel-insert').click();
  await page.getByTestId('live-command-' + name).click();
}

test.describe('one document editing surface', () => {
  test.skip(
    process.env.E2E_INLINE_EDITING !== '1' || process.env.E2E_COLLABORATION !== '1',
    'Inline editing required',
  );
  test.beforeEach(async ({ page }) => {
    await loginEditor(page);
  });

  test('create, copy and follow a bookmarked edit link without opening the old editor', async ({
    page,
  }) => {
    const slug = 'one-' + randomUUID();
    await new TreeView(page).clickRootAddButton();
    const add = new AddPageDialog(page);
    await add.fillTitle(slug);
    await add.submitWithEnter();
    await expect(page).toHaveURL((url) => url.pathname === toAppPath('/' + slug));
    await ready(page);
    await body(page).click();
    await page.keyboard.insertText('This must be copied');
    await new ViewPage(page).clickCopyPageButton();
    const copy = new CopyPageDialog(page);
    await copy.fillTitle(slug + '-copy');
    await (await copy.getCreateButton()).click();
    await expect(page).toHaveURL((url) => url.pathname === toAppPath('/' + slug + '-copy'));
    await ready(page);
    await expect(body(page)).toContainText('This must be copied');
    await page.goto(toAppPath('/e/' + slug + '?from=bookmark#memo'));
    await expect(page).toHaveURL(
      (url) =>
        url.pathname === toAppPath('/' + slug) &&
        url.search === '?from=bookmark' &&
        url.hash === '#memo',
    );
    await ready(page);
    await expect(body(page)).toContainText('This must be copied');
  });

  test('filters slash commands and keeps literal text with Shift+Enter', async ({ page }) => {
    const slug = 'slash-' + randomUUID();
    await createPage(page, { slug, title: slug, content: 'Before' });
    await page.goto(toAppPath('/' + slug));
    await ready(page);
    await body(page).locator('p').click();
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await page.keyboard.insertText('/h2');
    const option = page.getByRole('option', { name: 'Heading 2' });
    await expect(option).toBeVisible();
    await page.keyboard.press('Enter');
    await page.keyboard.insertText('Next');
    await expect(body(page).locator('h2')).toHaveText('Next');
    await page.keyboard.press('Enter');
    await page.keyboard.insertText('/h2');
    await expect(option).toBeVisible();
    await page.keyboard.press('Shift+Enter');
    await expect(option).toBeHidden();
    await ready(page);
    await page.reload();
    await ready(page);
    await expect(body(page).locator('h2')).toHaveText('Next');
    await expect(body(page).locator('p').last()).toHaveText('/h2');
  });

  test('source corrections keep CRLF and never replace a newer revision', async ({ page }) => {
    const slug = 'source-' + randomUUID();
    const content = '## Start\r\n\r\nFirst';
    await createPage(page, { title: slug, slug, content });
    const read = async () =>
      expectOk(
        await browserFetch<{ id: string; version: string; content: string }>(
          page,
          pageByPathUrl(slug),
        ),
        'read',
      );
    const { id } = await read();
    await page.goto(toAppPath('/' + slug));
    await ready(page);
    const source = page.getByTestId('live-source');
    const append = async () => {
      await page.getByTestId('toolbar-overflow-button').click();
      await page.getByTestId('live-source-menu-item').click();
      await source.locator('.cm-line').last().click();
      await page.keyboard.press('End');
      await page.keyboard.insertText(' **bold**');
      await expect(source.locator('.cm-content')).toContainText('**bold**');
    };
    await append();
    await page.getByTestId('live-source-apply').click();
    await expect(source).toBeHidden();
    await expect(body(page).locator('strong')).toHaveText('bold');
    await ready(page);
    const exact = async () =>
      expectOk(
        await browserFetch<{ page: { content: string } }>(
          page,
          '/api/pages/' + id + '/collaboration',
        ),
        'exact body',
      ).page.content;
    expect(await exact()).toBe(content + ' **bold**');
    await append();
    const version = (await read()).version;
    expectOk(
      await browserFetch(page, '/api/pages/' + id, {
        method: 'PUT',
        body: { version, title: slug, slug, content: 'Remote edit' },
      }),
      'remote change',
    );
    await expect(body(page)).toHaveText('Remote edit', { timeout: 10000 });
    await page.getByTestId('live-source-apply').click();
    await expect(source.getByRole('alert')).toBeVisible();
    expect(await exact()).toBe('Remote edit');
    page.once('dialog', (d) => d.accept());
    await page.keyboard.press('Escape');
    await expect(source).toBeHidden();
  });

  test('uploads an image, leaves a delayed file in the manager after the selection moves', async ({
    page,
  }) => {
    const slug = 'files-' + randomUUID();
    await createPage(page, { slug, title: slug, content: 'First\n\nSecond' });
    const read = async () =>
      expectOk(await browserFetch<{ content: string }>(page, pageByPathUrl(slug)), 'read');
    await page.goto(toAppPath('/' + slug));
    await ready(page);
    await body(page).locator('p').last().click();
    await page.keyboard.press('End');
    await command(page, 'image');
    const chooser = page.waitForEvent('filechooser');
    await page.getByTestId('asset-upload-dropzone').click();
    await (await chooser).setFiles(path.resolve(__dirname, '../assets/upload-test.png'));
    await expect(body(page).locator('img[alt="upload-test.png"]')).toBeVisible();
    await ready(page);
    expect((await read()).content).toContain('upload-test.png');
    await body(page).locator('p').first().click();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const url = '**/api/pages/*/assets';
    await page.route(url, async (route) => {
      if (route.request().method() === 'POST') await gate;
      await route.continue();
    });
    try {
      const started = page.waitForRequest(
        (req) => req.url().endsWith('/assets') && req.method() === 'POST',
      );
      await body(page).evaluate((el) => {
        const data = new DataTransfer();
        data.items.add(new File(['kept in manager'], 'pending.txt', { type: 'text/plain' }));
        el.dispatchEvent(
          new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
        );
      });
      await started;
      await page.keyboard.press('End');
      await page.keyboard.insertText(' new');
      const done = page.waitForResponse(
        (res) => res.url().endsWith('/assets') && res.request().method() === 'POST',
      );
      release();
      expect((await done).ok()).toBeTruthy();
      await ready(page);
      await command(page, 'attachment');
      await expect(page.getByTestId('asset-item').filter({ hasText: 'pending.txt' })).toBeVisible();
      const stored = (await read()).content;
      expect(stored).toContain('First new');
      expect(stored).not.toContain('pending.txt');
    } finally {
      release();
    }
  });
});
