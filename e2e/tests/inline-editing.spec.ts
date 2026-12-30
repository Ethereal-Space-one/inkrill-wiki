import { inlineCommand } from '../helpers/inlineCommand';
import { randomUUID } from 'node:crypto';
import { type Page, expect, test } from '@playwright/test';
import { browserFetch, createPage, expectOk, pageByPathUrl } from '../helpers/api';
import { loginEditor } from '../helpers/visualEditor';
import { toAppPath } from '../pages/appPath';
import TreeView from '../pages/TreeView';

const ready = (p: Page) =>
  expect(p.getByTestId('live-status')).toHaveAttribute('data-status', 'saved', { timeout: 12000 });
const body = (p: Page) => p.locator('article.page-viewer__content .live-editor');
const original = '## 项目笔记\n\n今日计划\n\n最后一行';
async function fixture(p: Page, content = original) {
  const slug = 'inline-' + randomUUID();
  await createPage(p, { slug, title: slug, content });
  const read = async () =>
    expectOk(await browserFetch<{ content: string; id: string }>(p, pageByPathUrl(slug)), 'read');
  const { id } = await read();
  const history = async () =>
    expectOk(
      await browserFetch<{ revisions: { id: string }[] }>(p, '/api/pages/' + id + '/revisions'),
      'history',
    ).revisions;
  await p.goto(toAppPath('/' + slug));
  await ready(p);
  await expect(body(p)).toHaveAttribute('contenteditable', 'true');
  return { slug, read, history, id };
}
async function append(page: Page, value: string) {
  await body(page).locator('p').last().click();
  await page.keyboard.press('End');
  await page.keyboard.insertText(value);
}
test.describe('direct editing on the reading route', () => {
  test.skip(
    process.env.E2E_INLINE_EDITING !== '1' || process.env.E2E_COLLABORATION !== '1',
    'Enable inline editing and collaboration',
  );
  test.beforeEach(async ({ page }) => {
    await loginEditor(page);
  });
  test('ordinary typing never invokes viewer hotkeys, autosaves once and survives refresh', async ({
    page,
  }) => {
    const { slug, read, history } = await fixture(page);
    await expect(page.getByTestId('live-dialog')).toHaveCount(0);
    await expect(page.getByTestId('live-selection-toolbar')).toBeHidden();
    const before = (await history()).length;
    await append(page, ' ');
    await page.keyboard.type('eEdit');
    await expect(body(page)).toContainText('最后一行 eEdit');
    await ready(page);
    expect((await read()).content).toBe(original + ' eEdit');
    expect((await history()).length).toBe(before + 1);
    expect(new URL(page.url()).pathname).toBe(toAppPath('/' + slug));
    await page.reload();
    await ready(page);
    await expect(body(page)).toContainText('最后一行 eEdit');
    await expect(page.getByTestId('live-resume')).toHaveCount(0);
  });
  for (const width of [320, 390, 1280]) {
    test(
      'formats a selected range and leaves a clean reading view at ' + width,
      async ({ page }) => {
        await page.setViewportSize({ width, height: 800 });
        const { read } = await fixture(page, original + '\n\n[原始链接](https://example.org/)');
        const p = body(page).locator('p').first();
        await p.click();
        await page.keyboard.press('End');
        for (let i = 0; i < 2; i++) await page.keyboard.press('Shift+ArrowLeft');
        expect(await page.evaluate(() => getSelection()?.toString())).toBe('计划');
        const tools = page.getByTestId('live-selection-toolbar');
        await expect(page.getByTestId('live-toolbar')).toHaveCount(0);
        await expect(tools).toBeVisible();
        const bounds = await tools.boundingBox();
        expect(bounds!.x).toBeGreaterThanOrEqual(0);
        expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width + 1);
        await inlineCommand(page, 'bold');
        await expect(p.locator('strong')).toHaveText('计划');
        await page.keyboard.press('ControlOrMeta+s');
        await ready(page);
        expect((await read()).content).toContain('今日**计划**');
        await page.keyboard.press('Escape');
        await expect(tools).toBeHidden();
        await expect(page.getByTestId('live-mode')).toHaveCount(0);
        await page.getByTestId('toolbar-overflow-button').click();
        await page.getByTestId('live-preview-menu-item').click();
        const preview = page.getByTestId('live-preview');
        await expect(preview).toBeVisible();
        await expect(preview.getByRole('link', { name: '原始链接' })).toHaveAttribute(
          'href',
          'https://example.org/',
        );
        await expect(preview.locator('article h2')).toHaveCount(1);
        await expect(preview.locator('article h2[id]')).toHaveCount(0);
        await expect(preview.locator('[contenteditable=true]')).toHaveCount(0);
        await page.keyboard.press('Escape');
        await expect(preview).toBeHidden();
        await expect(body(page)).toBeVisible();
        await expect(body(page).locator('h2[id]')).toHaveCount(1);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
          width,
        );
      },
    );
  }
  test('changing pages waits for the in-flight save and leaves the next page untouched', async ({
    page,
  }) => {
    const title = 'Other-' + randomUUID();
    await createPage(page, { slug: title.toLowerCase(), title, content: 'Other body' });
    const { read, id } = await fixture(page);
    let release!: () => void;
    const pause = new Promise<void>((resolve) => {
      release = resolve;
    });
    const url = '**/api/pages/' + id + '/collaboration';
    await page.route(url, async (route) => {
      if (route.request().method() === 'PUT') await pause;
      await route.continue();
    });
    try {
      await append(page, '马上切换');
      const clicked = new TreeView(page).clickPageByTitle(title);
      await expect(page.getByTestId('live-status')).toHaveAttribute('data-status', 'saving');
      await expect(body(page)).toContainText('马上切换');
      release();
      await clicked;
      await expect(body(page)).toHaveText('Other body');
      await ready(page);
      expect((await read()).content).toBe(original + '马上切换');
    } finally {
      release();
    }
  });
  test('stays on a document with unsent changes when navigation is declined, and retries on reconnect', async ({
    page,
  }) => {
    const title = 'Exit-' + randomUUID();
    await createPage(page, { slug: title.toLowerCase(), title, content: 'Other body' });
    const { read } = await fixture(page);
    const url = '**/collaboration';
    await page.route(url, (route) => route.abort());
    await append(page, '暂存');
    await expect(page.getByTestId('live-status')).toHaveAttribute('data-status', 'offline');
    let prompted = false;
    page.once('dialog', async (d) => {
      prompted = true;
      await d.dismiss();
    });
    const tree = new TreeView(page);
    await tree.getNumberOfTreeNodes();
    await (await tree.findPageByTitle(title)).click();
    await expect.poll(() => prompted).toBe(true);
    await expect(body(page)).toContainText('暂存');
    await page.unroute(url);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await ready(page);
    expect((await read()).content).toBe(original + '暂存');
  });
  test('Chinese IME candidates are never published, and the confirmed text creates one version', async ({
    page,
    browserName,
  }) => {
    test.skip(browserName !== 'chromium', 'Uses Chromium input composition');
    const { read, history } = await fixture(page, '甲乙');
    const before = (await history()).length;
    const cdp = await page.context().newCDPSession(page);
    try {
      await body(page).locator('p').click();
      await page.keyboard.press('End');
      await page.keyboard.press('ArrowLeft');
      await cdp.send('Input.imeSetComposition', {
        text: 'xie',
        selectionStart: 3,
        selectionEnd: 3,
      });
      await expect(body(page)).toHaveText('甲xie乙');
      // Let the normal idle save deadline elapse during the composition.
      await page.waitForTimeout(850);
      expect((await read()).content).toBe('甲乙');
      expect((await history()).length).toBe(before);
      await cdp.send('Input.insertText', { text: '写' });
      await expect.poll(async () => (await read()).content).toBe('甲写乙');
      await ready(page);
      expect((await history()).length).toBe(before + 1);
    } finally {
      await cdp.detach();
    }
  });
});
