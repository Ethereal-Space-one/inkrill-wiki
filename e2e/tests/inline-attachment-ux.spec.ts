import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { type Page, expect, test } from '@playwright/test';
import { createPage } from '../helpers/api';
import { loginEditor } from '../helpers/visualEditor';
import { toAppPath } from '../pages/appPath';

async function setup(page: Page) {
  const slug = 'file-ux-' + randomUUID();
  await loginEditor(page);
  await createPage(page, { slug, title: slug, content: 'Agenda: ' });
  await page.goto(toAppPath('/' + slug));
  const doc = page.locator('article .live-editor');
  await expect(doc).toHaveAttribute('contenteditable', 'true');
  await doc.locator('p').click();
  await page.keyboard.press('End');
  return doc;
}

async function manage(page: Page) {
  await page.getByTestId('live-commands').click();
  await page.getByTestId('live-panel-insert').click();
  await page.getByTestId('live-command-files').click();
  await expect(page.getByRole('dialog')).toBeVisible();
}

test.describe('inline attachments', () => {
  test.skip(
    process.env.E2E_INLINE_EDITING !== '1' || process.env.E2E_COLLABORATION !== '1',
    'Inline editing required',
  );

  test('distinguishes long Chinese attachment versions before insertion and after reload', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 780 });
    const doc = await setup(page);
    const prefix = '产品评审纪要及负责人安排和下一阶段联合验收详细说明';
    const names = [prefix + '更新版.txt', prefix + '修订版.txt'];
    await manage(page);
    await page
      .getByRole('dialog')
      .locator('input[type=file]')
      .setInputFiles(
        names.map((name, index) => ({
          name,
          mimeType: 'text/plain',
          buffer: Buffer.from('version ' + index),
        })),
      );
    const rows = page.getByTestId('asset-item');
    await expect(rows).toHaveCount(2);
    await page.keyboard.press('Escape');
    await page.reload();
    await expect(doc).toHaveAttribute('contenteditable', 'true');
    await doc.locator('p').click();
    await page.getByTestId('live-commands').click();
    await page.getByTestId('live-panel-insert').click();
    await page.getByTestId('live-command-attachment').click();
    for (const name of names) {
      const label = rows.filter({ hasText: name }).locator('.asset-item__filename');
      await expect(label).toBeVisible();
      expect(
        await label.evaluate(
          (el) => el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1,
        ),
      ).toBe(true);
    }
    await rows.filter({ hasText: names[1] }).getByTestId('asset-insert-default-button').click();
    const link = doc.locator('[data-inline-link]');
    await expect(link).toHaveText(names[1]);
    await expect(page.getByTestId('live-status')).toHaveAttribute('data-status', 'saved');
    await page.reload();
    await expect(link).toHaveText(names[1]);
    const href = await link.getAttribute('data-inline-link');
    expect(decodeURIComponent(href!)).toContain('/' + names[1]);
    const response = await page.request.get(toAppPath(href!));
    expect(await response.text()).toBe('version 1');
  });

  test('removes a generated filename from a sentence without deleting the file', async ({
    page,
  }) => {
    const doc = await setup(page);
    await doc.locator('p').evaluate((p) => window.getSelection()?.collapse(p.firstChild, 1));
    await expect.poll(() => page.evaluate(() => window.getSelection()?.anchorOffset)).toBe(1);
    await manage(page);
    const name = 'chan-pin-ping-shen-ji-yao.txt';
    const row = page.getByTestId('asset-item').filter({ hasText: name });
    await page
      .getByRole('dialog')
      .locator('input[type=file]')
      .setInputFiles({
        name,
        mimeType: 'text/plain',
        buffer: Buffer.from('source'),
      });
    await row.getByTestId('asset-insert-default-button').click();
    const link = doc.locator('[data-inline-link]');
    await expect(link).toHaveText(name);
    await expect(doc).toHaveText('A' + name + 'genda:');
    const href = await link.getAttribute('data-inline-link');
    await expect(page.getByTestId('live-status')).toHaveAttribute('data-status', 'saved');
    await manage(page);
    await row.getByTestId('asset-locate-reference').click();
    await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe(name);
    await manage(page);
    await row.getByTestId('asset-remove-reference').click();
    await expect(doc).toHaveText('Agenda:');
    await expect(page.getByTestId('live-status')).toHaveAttribute('data-status', 'saved');
    await page.reload();
    await expect(doc).toHaveText('Agenda:');
    await expect(link).toHaveCount(0);
    await manage(page);
    await expect(row.getByTestId('asset-reference-count')).toHaveText('Not inserted');
    expect(await (await page.request.get(toAppPath(href!))).text()).toBe('source');
  });

  test('tracks usage and unlinks without losing the file or its label', async ({ page }) => {
    const doc = await setup(page);
    await manage(page);
    const row = page.getByTestId('asset-item').filter({ hasText: 'agenda.txt' });
    const usage = row.getByTestId('asset-reference-count');
    await page
      .getByRole('dialog')
      .locator('input[type=file]')
      .setInputFiles({
        name: 'agenda.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from('minutes'),
      });
    await expect(usage).toHaveText('Not inserted');
    await row.getByTestId('asset-insert-default-button').click();
    const link = doc.locator('[data-inline-link$="/agenda.txt"]');
    await expect(link).toHaveText('agenda.txt');
    await manage(page);
    await expect(usage).toHaveText('Used once in the text');
    await row.getByTestId('asset-delete-button').click();
    await expect(page.getByTestId('asset-delete-confirmation')).toContainText(
      'Used once in the text',
    );
    await page.keyboard.press('Escape');
    await row.getByTestId('asset-locate-reference').click();
    await expect(page.getByRole('dialog')).toBeHidden();
    await expect
      .poll(() => page.evaluate(() => window.getSelection()?.toString()))
      .toBe('agenda.txt');
    await manage(page);
    await row.getByTestId('asset-unlink-reference').click();
    await expect(link).toHaveCount(0);
    await expect(doc).toContainText('agenda.txt');
    await expect(page.getByTestId('live-status')).toHaveAttribute('data-status', 'saved');
    await page.reload();
    await expect(doc).toHaveAttribute('contenteditable', 'true');
    await expect(link).toHaveCount(0);
    await expect(doc).toContainText('agenda.txt');
    await manage(page);
    await expect(usage).toHaveText('Not inserted');
  });

  test('groups rapid screenshot pastes and locates the correct numbered image after reloading', async ({
    page,
  }) => {
    const doc = await setup(page);
    const png = readFileSync(path.resolve(__dirname, '../assets/upload-test.png')).toString(
      'base64',
    );
    await doc.evaluate((element, bytes) => {
      for (let i = 0; i < 12; i++) {
        const data = new DataTransfer();
        data.items.add(
          new File([Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0))], 'clipboard.png', {
            type: 'image/png',
          }),
        );
        element.dispatchEvent(
          new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
        );
      }
    }, png);
    // ProseMirror places two src-less image separators around each inline image.
    await expect(doc.locator('img[src]')).toHaveCount(12, { timeout: 20000 });
    const successes = page.locator('[data-sonner-toast][data-type="success"]');
    await expect(successes).toHaveCount(1);
    await expect(successes).toContainText('Uploaded 12 files');
    await expect(page.getByTestId('live-status')).toHaveAttribute('data-status', 'saved');
    await page.reload();
    await expect(doc.locator('img[src]')).toHaveCount(12);
    await expect(page.getByTestId('toc-preview-clipboard-10.png').locator('img')).toHaveAttribute(
      'src',
      /\/clipboard-10\.png$/,
    );
    await page.setViewportSize({ width: 320, height: 550 });
    await manage(page);
    const rows = page.getByTestId('asset-item');
    await expect(rows).toHaveCount(12);
    const names = await rows.locator('.asset-item__filename').allTextContents();
    expect(names).toContain('clipboard-2.png');
    expect(names.indexOf('clipboard-2.png')).toBeLessThan(names.indexOf('clipboard-10.png'));
    const row = rows.filter({ hasText: 'clipboard-10.png' });
    await expect(row.getByTestId('asset-reference-count')).toHaveText('Used once in the text');
    expect(await row.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await row.getByTestId('asset-locate-reference').click();
    await expect(
      doc.locator('img[alt="clipboard-10.png"].ProseMirror-selectednode'),
    ).toBeInViewport();
  });
});
