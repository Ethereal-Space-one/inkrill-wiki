import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { type Page, expect, test } from '@playwright/test';
import { browserFetch, createPage, expectOk, pageByPathUrl } from '../helpers/api';
import { loginEditor, openLineMenu, placeCaret } from '../helpers/visualEditor';
import { toAppPath } from '../pages/appPath';

test.skip(
  process.env.E2E_INLINE_EDITING !== '1' || process.env.E2E_COLLABORATION !== '1',
  'Inline editing required',
);

const original = '开场\n\n相册\n\n结尾';
const picture = (name: string) => ({
  name,
  mimeType: 'image/png',
  buffer: readFileSync(path.resolve(__dirname, '../assets/upload-test.png')),
});
// Three seconds of a solid colour, 64 × 48 VP8, no audio.
const clip = {
  name: 'demo.webm',
  mimeType: 'video/webm',
  buffer: Buffer.from(
    'GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwH/////////EU2bdKtNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHGTbuMU6uEElTDZ1OsggET7AEAAAAAAABoAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmoCrXsYMPQkBNgIRMYXZmV0GETGF2ZkSJiECncAAAAAAAFlSua8iuAQAAAAAAAD/XgQFzxYgAAAAAAAAAAZyBACK1nIN1bmSIgQCGhVZfVlA4g4EBI+ODhBPeQ1XgkLCBQLqBMJqBAlWwhFW5gQESVMNnrHNzqWPAi2PFiAAAAAAAAAABZ8iYRaOHRU5DT0RFUkSHi0xhdmMgbGlidnB4H0O2dUCI54EAo7uBAACAUAMAnQEqQAAwAABHCIWFiIWEiAICAnWqA/gCBwjVZ5mPN9IA/v6ldP/ziWOp3d2f/ylXgsbm+KOWgQFNANEBAAEQEAAYABhYL/QACIwAAKOWgQKbANEBAAEQEAAYABhYL/QACIwAAKOWgQPoANEBAAEQEAAYABhYL/QACIwAAB9DtnXj54IFNaOWgQAAANEBAAEQEAAYABhYL/QACIwAAKOWgQFOANEBAAEQEAAYABhYL/QACIwAAKOWgQKbANEBAAEQEAAYABhYL/QACIwAAKOVgQPoALEBAAEQEBRgAGFgv9AAIjAAH0O2dZznggpro5aBAAAA0QEAARAQABgAGFgv9AAIjAAA',
    'base64',
  ),
};

async function fixture(page: Page, kind: 'video' | 'carousel') {
  await loginEditor(page);
  const slug = 'media-block-' + randomUUID();
  await createPage(page, { slug, title: slug, content: original });
  const url = toAppPath('/' + slug);
  await page.goto(url);
  const doc = page.locator('article .live-editor');
  const dialog = page.getByTestId('media-dialog');
  const block = doc.locator('[data-protected-kind="special"]');
  const row = dialog.getByTestId('media-item');
  const ready = async () => {
    await expect(doc).toHaveAttribute('contenteditable', 'true');
    await expect(page.getByTestId('live-status')).toHaveAttribute('data-status', 'saved');
  };
  const read = async () =>
    expectOk(await browserFetch<{ content: string }>(page, pageByPathUrl(slug)), 'read').content;
  const insert = async () => {
    await placeCaret(doc.locator(':scope > p').first());
    const menu = await openLineMenu(page, doc.locator(':scope > p').nth(1));
    await menu.getByTestId('live-insert-' + kind).click();
    await expect(dialog).toBeVisible();
  };
  const edit = async () => {
    await block.hover();
    await block.getByTestId('live-edit-structured').click();
    await expect(dialog).toBeVisible();
  };
  const apply = async () => {
    await dialog.getByTestId('structured-apply').click();
    await expect(dialog).toBeHidden();
    await page.keyboard.press('ControlOrMeta+s');
    await ready();
  };
  await ready();
  return {
    url,
    doc,
    dialog,
    block,
    row,
    ready,
    read,
    insert,
    edit,
    apply,
    upload: dialog.locator('input[type=file]'),
  };
}

test('closing a gallery stops queued uploads without inserting a partial block', async ({
  page,
}) => {
  const { dialog, insert, upload, read } = await fixture(page, 'carousel');
  await insert();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const posts: string[] = [];
  await page.route('**/api/pages/*/assets', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    posts.push(route.request().url());
    const response = await route.fetch();
    await gate;
    await route.fulfill({ response });
  });
  const complete = page.waitForEvent(
    'requestfinished',
    (request) => request.method() === 'POST' && request.url().endsWith('/assets'),
  );
  try {
    await upload.setInputFiles([picture('started.png'), picture('queued.png')]);
    await expect.poll(() => posts.length).toBe(1);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  } finally {
    release();
  }
  await complete;
  // The browser dispatches upload completion before the next two paint frames.
  await page.evaluate(
    () =>
      new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
  );
  expect(await read()).toBe(original);
  expect(posts).toHaveLength(1);
});

test('gallery upload, reordering, file substitution and removal keep every attachment independently readable', async ({
  page,
}) => {
  const { dialog, block, row, ready, read, insert, edit, apply, upload, doc } = await fixture(
    page,
    'carousel',
  );
  await insert();
  await upload.setInputFiles([picture('first.png'), picture('second.png'), picture('third.png')]);
  await expect(row).toHaveCount(3);
  await row.nth(1).getByTestId('media-up').click();
  await expect(row.first()).toContainText('second.png');
  await apply();
  const gallery = block.getByTestId('media-carousel');
  const photos = gallery.locator('img');
  await expect(photos).toHaveCount(3);
  await expect(photos.first()).toHaveAttribute('alt', 'second.png');
  await expect
    .poll(() =>
      photos.evaluateAll((els) => els.every((el) => (el as HTMLImageElement).naturalWidth > 0)),
    )
    .toBe(true);
  const originalUrls = await photos.evaluateAll((els) =>
    els.map((el) => (el as HTMLImageElement).src),
  );
  await expect.poll(read).toContain('相册\n\n:::inkrill-carousel');
  const saved = await read();
  expect(saved.indexOf('second.png')).toBeLessThan(saved.indexOf('first.png'));
  expect(saved).toMatch(/:::\n\n结尾$/);
  await gallery.getByTestId('media-next').click();
  await expect(gallery).toContainText('2 / 3');
  await gallery.getByTestId('media-prev').click();
  await expect(gallery).toContainText('1 / 3');
  await gallery.getByTestId('media-show-all').click();
  for (const photo of await photos.all()) await expect(photo).toBeVisible();
  expect(await read()).toBe(saved);
  await placeCaret(doc.locator(':scope > p').last());
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(read).toBe(original);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect.poll(read).toBe(saved);
  await page.reload();
  await ready();
  await edit();
  await row.first().getByTestId('media-replace').click();
  await upload.setInputFiles(picture('fourth.png'));
  await expect(row.first()).toContainText('fourth.png');
  await row.last().getByTestId('media-remove').click();
  await apply();
  await expect(photos).toHaveCount(2);
  await expect.poll(read).toContain('fourth.png');
  const changed = await read();
  expect(changed).not.toMatch(/second\.png|third\.png/);
  await edit();
  await dialog.getByTestId('media-library').click();
  await dialog.getByTestId('media-option').filter({ hasText: 'third.png' }).click();
  await expect(row).toHaveCount(3);
  await dialog.getByTestId('structured-cancel').click();
  expect(await read()).toBe(changed);
  await edit();
  await dialog.getByTestId('structured-delete').click();
  expect(await read()).toBe(changed);
  await dialog.getByTestId('structured-confirm-delete').click();
  await expect.poll(read).toBe(original);
  for (const url of originalUrls) expect((await page.request.get(url)).ok()).toBe(true);
});

test('playable upload, broken video download, reuse and cancellation preserve the original player', async ({
  page,
  browserName,
}) => {
  const { dialog, block, row, ready, read, insert, edit, apply, upload } = await fixture(
    page,
    'video',
  );
  await insert();
  await upload.setInputFiles(clip);
  await expect(row).toContainText('demo.webm');
  await apply();
  const video = block.locator('video');
  const link = block.getByTestId('media-download');
  await expect(link).toHaveAttribute('download', 'demo.webm');
  if (browserName === 'chromium') {
    await expect(video).toHaveAttribute('controls', '');
    await video.evaluate((el) => (el as HTMLVideoElement).play());
    await expect
      .poll(() => video.evaluate((el) => (el as HTMLVideoElement).currentTime))
      .toBeGreaterThan(0);
    await video.evaluate((el) => (el as HTMLVideoElement).pause());
  }
  await expect.poll(read).toContain(':::inkrill-video\n[demo.webm](/assets/');
  const saved = await read();
  const originalUrl = await link.getAttribute('href');
  await edit();
  const copy = Buffer.from('different content');
  await upload.setInputFiles({ ...clip, buffer: copy });
  await expect(row).not.toContainText('demo.webm');
  await apply();
  await expect(link).not.toHaveAttribute('download', 'demo.webm');
  const replacement = await link.getAttribute('href');
  expect(await (await page.request.get(replacement!)).body()).toEqual(copy);
  expect(await (await page.request.get(originalUrl!)).body()).toEqual(clip.buffer);
  await page.reload();
  await ready();
  await edit();
  await upload.setInputFiles(path.resolve(__dirname, '../assets/upload-test.mp4'));
  await expect(row).toContainText('upload-test.mp4');
  await apply();
  await expect(block.getByRole('alert')).toBeVisible();
  await expect(link).toHaveAttribute('download', 'upload-test.mp4');
  const href = await link.getAttribute('href');
  const bytes = readFileSync(path.resolve(__dirname, '../assets/upload-test.mp4'));
  expect(await (await page.request.get(href!)).body()).toEqual(bytes);
  if (browserName === 'chromium') {
    const download = page.waitForEvent('download');
    await link.click();
    expect((await download).suggestedFilename()).toBe('upload-test.mp4');
  }
  await edit();
  await dialog.getByTestId('media-library').click();
  await dialog.getByTestId('media-option').filter({ hasText: 'demo.webm' }).click();
  await apply();
  await expect.poll(read).toBe(saved);
  await edit();
  await row.getByTestId('media-remove').click();
  await expect(dialog.getByTestId('structured-apply')).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  expect(await read()).toBe(saved);
});

test('gallery submission after a collaborator writes cannot overwrite the new text', async ({
  page,
}) => {
  const { url, dialog, read, insert, row, upload, doc } = await fixture(page, 'carousel');
  const peer = await page.context().newPage();
  try {
    await peer.goto(url);
    const editor = peer.locator('article .live-editor');
    await expect(editor).toHaveAttribute('contenteditable', 'true');
    await insert();
    await upload.setInputFiles([picture('left.png'), picture('right.png')]);
    await expect(row).toHaveCount(2);
    await placeCaret(editor.locator('p').last());
    await peer.keyboard.insertText('远端更新');
    await peer.keyboard.press('ControlOrMeta+s');
    await expect(doc).toContainText('远端更新');
    if (await dialog.isVisible()) {
      await dialog.getByTestId('structured-apply').click();
      await expect(dialog.getByRole('alert')).toBeVisible();
      await page.keyboard.press('Escape');
    }
    expect(await read()).toBe(original + '远端更新');
  } finally {
    await peer.close();
  }
});

test.describe('small gallery', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 320, height: 620 } });
  test('horizontal touch, preview and print keep the pictures in order at 320px', async ({
    page,
    browserName,
  }) => {
    const { insert, upload, row, apply, block, dialog, read } = await fixture(page, 'carousel');
    await insert();
    await upload.setInputFiles([picture('alpha.png'), picture('beta.png')]);
    await expect(row).toHaveCount(2);
    expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await apply();
    const strip = block.getByTestId('media-strip');
    await expect(strip.locator('img')).toHaveCount(2);
    await strip.scrollIntoViewIfNeeded();
    await expect.poll(() => strip.evaluate((el) => el.clientHeight)).toBeGreaterThan(30);
    const bounds = (await strip.boundingBox())!;
    expect(bounds.width).toBeLessThanOrEqual(320);
    if (browserName === 'chromium') {
      const client = await page.context().newCDPSession(page);
      const point = (fraction: number) => ({
        x: bounds.x + bounds.width * fraction,
        y: bounds.y + bounds.height / 2,
      });
      await client.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [point(0.85)],
      });
      for (const x of [0.7, 0.5, 0.3, 0.1])
        await client.send('Input.dispatchTouchEvent', {
          type: 'touchMove',
          touchPoints: [point(x)],
        });
      await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await client.detach();
    } else await strip.evaluate((el) => el.scrollTo({ left: el.clientWidth }));
    await expect(block).toContainText('2 / 2');
    await page.getByTestId('toolbar-overflow-button').click();
    await page.getByTestId('live-preview-menu-item').click();
    const preview = page.getByTestId('live-preview').getByTestId('media-strip');
    await expect(preview.locator('img')).toHaveCount(2);
    await page.emulateMedia({ media: 'print' });
    await expect
      .poll(() => preview.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
      .toBe(true);
    await expect(preview.locator('img').first()).toHaveAttribute('alt', 'alpha.png');
    await expect(preview.locator('img').last()).toHaveAttribute('alt', 'beta.png');
    expect(await read()).toContain(':::inkrill-carousel');
  });
});

test('a renamed upload and a removed library choice are rechecked before insert', async ({
  page,
}) => {
  const { dialog, insert, row, upload, read, apply } = await fixture(page, 'carousel');
  await insert();
  await upload.setInputFiles(picture('chosen.png'));
  await expect(row).toHaveCount(1);
  const src = new URL((await row.locator('img').getAttribute('src')) ?? '', page.url());
  const id = src.pathname.split('/').at(-2);
  const assets = toAppPath('/api/pages/' + id + '/assets');
  const peer = await page.context().newPage();
  try {
    await peer.goto(toAppPath('/'));
    expectOk(
      await browserFetch(peer, assets + '/rename', {
        method: 'PUT',
        body: { old_filename: 'chosen.png', new_filename: 'updated.png' },
      }),
      'rename',
    );
    await dialog.getByTestId('structured-apply').click();
    await expect(dialog.getByRole('alert')).toContainText('chosen.png');
    expect(await read()).toBe(original);
    await row.getByTestId('media-replace').click();
    await dialog.getByTestId('media-library').click();
    await dialog.getByTestId('media-option').filter({ hasText: 'updated.png' }).click();
    expectOk(await browserFetch(peer, assets + '/updated.png', { method: 'DELETE' }), 'remove');
    await dialog.getByTestId('structured-apply').click();
    await expect(dialog.getByRole('alert')).toContainText('updated.png');
    expect(await read()).toBe(original);
    await row.getByTestId('media-replace').click();
    await upload.setInputFiles(picture('final.png'));
    await expect(row).toContainText('final.png');
    await apply();
    await expect.poll(read).toContain('final.png');
  } finally {
    await peer.close();
  }
});

test('removing one video can be undone after a peer sees the change, without deleting the file', async ({
  page,
}) => {
  const { doc, dialog, block, row, url, read, insert, edit, apply, upload, ready } = await fixture(
    page,
    'video',
  );
  await insert();
  await upload.setInputFiles(clip);
  await expect(row).toContainText(clip.name);
  await apply();
  const download = block.getByTestId('media-download');
  const href = await download.getAttribute('href');
  expect(href).toBeTruthy();
  const saved = await read();
  const peer = await page.context().newPage();
  try {
    await peer.goto(url);
    const shared = peer.locator('article .live-editor').getByTestId('media-download');
    await expect(shared).toBeVisible();
    await edit();
    await dialog.getByTestId('structured-delete').click();
    expect(await read()).toBe(saved);
    await dialog.getByTestId('structured-confirm-delete').click();
    await expect.poll(read).toBe(original);
    await expect(shared).toHaveCount(0);
    expect(await (await page.request.get(href!)).body()).toEqual(clip.buffer);
    await placeCaret(doc.locator(':scope > p').last());
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(read).toBe(saved);
    await expect(shared).toHaveAttribute('download', clip.name);
    await page.reload();
    await ready();
    await expect(download).toHaveAttribute('download', clip.name);
  } finally {
    await peer.close();
  }
});
