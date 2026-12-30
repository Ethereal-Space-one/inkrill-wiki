import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { type Page, expect, test } from '@playwright/test';
import { browserFetch, createPage, expectOk, pageByPathUrl } from '../helpers/api';
import { csrfHeader } from '../helpers/apiContext';
import { loginEditor, placeCaret } from '../helpers/visualEditor';
import { inlineCommand } from '../helpers/inlineCommand';
import { toAppPath } from '../pages/appPath';
import CopyPageDialog from '../pages/CopyPageDialog';
import ViewPage from '../pages/ViewPage';

test.skip(
  process.env.E2E_INLINE_EDITING !== '1' || process.env.E2E_COLLABORATION !== '1',
  'Enable direct editing and collaboration',
);
type Snapshot = { id: string; version: string; content: string };
async function read(page: Page, slug: string) {
  return expectOk(await browserFetch<Snapshot>(page, toAppPath(pageByPathUrl(slug))), 'read page');
}

test('all layout commands can be found and dismissed without leaving temporary text', async ({
  page,
}) => {
  await loginEditor(page);
  const slug = 'layout-' + randomUUID();
  await createPage(page, { title: slug, slug, content: '# 读书会' });
  await page.goto(toAppPath('/' + slug));
  const doc = page.locator('article .live-editor');
  await expect(doc).toHaveAttribute('contenteditable', 'true');
  const before = await read(page, slug);
  for (const action of ['columns', 'video', 'carousel', 'subpages']) {
    await placeCaret(doc.locator(':scope > p').first());
    await page.keyboard.insertText('/' + action);
    const query = page.getByTestId('live-slash-query');
    await expect(query).toBeFocused();
    const hit = page.getByRole('option').first();
    await expect(hit).toHaveAttribute('id', new RegExp('-' + action + '$'));
    const title = (await hit.innerText()).split('/')[0].trim();
    expect(title).toBeTruthy();
    await query.fill(title);
    await expect(hit).toHaveAttribute('id', new RegExp('-' + action + '$'));
    if (action !== 'subpages') {
      await page.keyboard.press('Enter');
      await expect(
        page.getByTestId(action === 'columns' ? 'columns-dialog' : 'media-dialog'),
      ).toBeVisible();
    }
    await page.keyboard.press('Escape');
    await expect(doc).toBeFocused();
    expect((await read(page, slug)).version).toBe(before.version);
  }
  await page.keyboard.insertText('/columns');
  await page.keyboard.press('Enter');
  const cards = page.getByTestId('columns-body');
  await cards.first().fill('第一栏');
  await cards.last().fill('第二栏');
  await page.getByTestId('columns-apply').click();
  await expect(doc.getByTestId('columns-card')).toHaveText(['第一栏', '第二栏']);
  await expect.poll(async () => (await read(page, slug)).content).toContain(':::inkrill-columns 2');
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(async () => (await read(page, slug)).content).toBe(before.content);
});

test('a page copy rewrites image and video references in all block types and attachment lookup never removes the enclosing block', async ({
  page,
}) => {
  await loginEditor(page);
  const slug = 'source-' + randomUUID();
  const duplicate = 'duplicate-' + randomUUID();
  await createPage(page, { title: slug, slug });
  const { id, version } = await read(page, slug);
  const endpoint = toAppPath('/api/pages/' + id);
  const png = await readFile(path.resolve(__dirname, '../assets/upload-test.png'));
  const assets = [
    { name: 'a.png', mimeType: 'image/png', buffer: png },
    { name: 'b.png', mimeType: 'image/png', buffer: png },
    { name: 'clip.mp4', mimeType: 'video/mp4', buffer: Buffer.from('broken clip') },
  ];
  for (const file of assets) {
    const upload = await page.request.post(endpoint + '/assets', {
      headers: await csrfHeader(page.request),
      multipart: { file },
    });
    expect(upload.status()).toBe(201);
  }
  const content = (owner: string) =>
    [
      '正文',
      ':::inkrill-columns 2\n\n![左图](/assets/' +
        owner +
        '/a.png)\n\n<!-- inkrill:card -->\n\n右栏\n\n:::',
      ':::inkrill-subpages\n<!-- children -->\n:::',
      ':::inkrill-carousel\n![第一张](/assets/' +
        owner +
        '/a.png)\n\n![第二张](/assets/' +
        owner +
        '/b.png)\n:::',
      ':::inkrill-video\n[视频](/assets/' + owner + '/clip.mp4)\n:::',
      '结尾',
    ].join('\n\n');
  expectOk(
    await browserFetch(page, endpoint, {
      method: 'PUT',
      body: { version, title: slug, slug, content: content(id) },
    }),
    'save page',
  );
  const doc = page.locator('article .live-editor');
  const verify = async () => {
    await expect(doc).toHaveAttribute('contenteditable', 'true');
    await expect(doc.locator('[data-layout-block]')).toHaveCount(4);
    await expect(doc.getByTestId('columns-card')).toHaveCount(2);
    await expect(doc.getByTestId('media-carousel').locator('img')).toHaveCount(2);
    await expect(doc.getByTestId('media-download')).toBeVisible();
  };
  await page.goto(toAppPath('/' + slug));
  await verify();
  await placeCaret(doc.locator(':scope > p').first());
  await inlineCommand(page, 'files');
  const row = page.getByTestId('asset-item').filter({ hasText: 'a.png' });
  await expect(row.getByTestId('asset-reference-count')).toContainText('2');
  await expect(row.getByTestId('asset-remove-reference')).toHaveCount(0);
  await expect(row.getByTestId('asset-unlink-reference')).toHaveCount(0);
  await row.locator('select').selectOption('1');
  await row.getByTestId('asset-locate-reference').click();
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(doc.locator('.ProseMirror-selectednode [data-layout-block="carousel"]')).toHaveCount(
    1,
  );
  expect((await read(page, slug)).content).toBe(content(id));
  await new ViewPage(page).clickCopyPageButton();
  const copy = new CopyPageDialog(page);
  await copy.fillTitle(duplicate);
  await copy.submitWithoutRedirect();
  await expect(page).toHaveURL((url) => url.pathname === toAppPath('/' + duplicate));
  await verify();
  const saved = await read(page, duplicate);
  expect(saved.id).not.toBe(id);
  expect(saved.content).toBe(content(saved.id));
  for (const file of assets) {
    const response = await page.request.get(toAppPath('/assets/' + saved.id + '/' + file.name));
    expect(response.status()).toBe(200);
    expect(await response.body()).toEqual(file.buffer);
  }
  await placeCaret(doc.locator(':scope > p').last());
  await page.keyboard.insertText('继续写作');
  await expect
    .poll(async () => (await read(page, duplicate)).content)
    .toBe(content(saved.id) + '继续写作');
  await page.reload();
  await verify();
  expect((await read(page, slug)).content).toBe(content(id));
});
