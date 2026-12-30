import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test, { expect } from '@playwright/test';
import { browserFetch, expectOk, pageByPathUrl } from '../helpers/api';
import { csrfHeader } from '../helpers/apiContext';
import { loginEditor } from '../helpers/visualEditor';
import CopyPageDialog from '../pages/CopyPageDialog';
import DeletePageDialog from '../pages/DeletePageDialog';
import ViewPage from '../pages/ViewPage';
import { toAppPath } from '../pages/appPath';

type StoredPage = { id: string; version: string; content: string };

test('a normal copy keeps both image paths usable and examples intact after trashing the source', async ({
  page,
}) => {
  await loginEditor(page);
  const view = new ViewPage(page);
  await view.expectUserLoggedIn();
  const slug = 'original-' + randomUUID();
  const duplicate = 'duplicate-' + randomUUID();
  const read = async (name: string) =>
    expectOk(await browserFetch<StoredPage>(page, toAppPath(pageByPathUrl(name))), 'read ' + name);
  const { id } = expectOk(
    await browserFetch<StoredPage>(page, toAppPath('/api/pages'), {
      method: 'POST',
      body: { title: slug, slug, kind: 'page', parentId: null },
    }),
    'create source',
  );
  const endpoint = toAppPath('/api/pages/' + id);
  const png = await readFile(path.resolve(__dirname, '../assets/upload-test.png'));
  const upload = await page.request.post(endpoint + '/assets', {
    headers: await csrfHeader(page.request),
    multipart: { file: { name: 'pic.png', mimeType: 'image/png', buffer: png } },
  });
  expect(upload.status()).toBe(201);
  const example = '![sample](/assets/' + id + '/pic.png)';
  const markdown = (owner: string) =>
    [
      '![relative](assets/' + owner + '/pic.png)',
      '![absolute](/assets/' + owner + '/pic.png)',
      '`' + example + '`',
      '```\n' + example + '\n```',
    ].join('\n\n');
  const { version } = await read(slug);
  expectOk(
    await browserFetch(page, endpoint, {
      method: 'PUT',
      body: { version, title: slug, slug, content: markdown(id) },
    }),
    'save source',
  );

  // The live editor mounts before the loading preview leaves the article.
  // Check the settled copy, not an image in the transient preview.
  const article =
    process.env.E2E_COLLABORATION === '1' && process.env.E2E_INLINE_EDITING === '1'
      ? page.getByTestId('inline-document')
      : page.locator('article.page-viewer__content');
  await page.goto(toAppPath('/' + slug));
  await expect(article.getByAltText('relative')).toBeVisible();
  await view.clickCopyPageButton();
  const dialog = new CopyPageDialog(page);
  await dialog.fillTitle(duplicate);
  await dialog.submitWithoutRedirect();
  // Classic editing redirects to /e/... while inline editing opens the document directly.
  const destination = toAppPath('/' + duplicate);
  await expect(page).toHaveURL((url) =>
    [destination, toAppPath('/e/' + duplicate)].includes(url.pathname),
  );

  await page.goto(toAppPath('/' + slug));
  await expect(article.getByAltText('absolute')).toBeVisible();
  expect((await read(slug)).content).toBe(markdown(id));
  await view.clickDeletePageButton();
  const removed = page.waitForResponse(
    (r) => r.request().method() === 'DELETE' && new URL(r.url()).pathname === endpoint,
  );
  await new DeletePageDialog(page).confirmDeletion();
  expect((await removed).status()).toBe(200);
  expect((await page.request.get(toAppPath('/assets/' + id + '/pic.png'))).status()).toBe(404);

  await page.goto(destination);
  const copy = await read(duplicate);
  expect(copy.id).not.toBe(id);
  expect(copy.content).toBe(markdown(copy.id));
  const asset = toAppPath('/assets/' + copy.id + '/pic.png');
  const response = await page.request.get(asset);
  expect(response.status()).toBe(200);
  expect(await response.body()).toEqual(png);
  for (const alt of ['relative', 'absolute']) {
    const image = article.getByAltText(alt, { exact: true });
    await expect(image).toBeVisible();
    await expect(image).toHaveJSProperty('naturalWidth', 600);
    expect(await image.evaluate((el: HTMLImageElement) => new URL(el.src).pathname)).toBe(asset);
  }
  await expect(article.locator('p code')).toHaveText(example);
  await expect(article.locator('pre code')).toHaveText(example);
});
