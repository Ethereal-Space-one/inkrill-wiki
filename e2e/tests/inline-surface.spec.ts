import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { type Page, expect, test } from '@playwright/test';
import { browserFetch, createPage, expectOk, pageByPathUrl } from '../helpers/api';
import { loginEditor, placeCaret } from '../helpers/visualEditor';
import { toAppPath } from '../pages/appPath';

async function openDocument(page: Page, content: string) {
  await loginEditor(page);
  const slug = 'surface-' + randomUUID();
  await createPage(page, { title: slug, slug, content });
  await page.goto(toAppPath('/' + slug));
  const body = page.locator('article .live-editor');
  await expect(body).toHaveAttribute('contenteditable', 'true');
  await expect(page.getByTestId('live-status')).toHaveAttribute('data-status', 'saved', {
    timeout: 12000,
  });
  const read = async () =>
    expectOk(await browserFetch<{ content: string }>(page, pageByPathUrl(slug)), 'read').content;
  return { slug, body, read };
}

test.describe('editing on the page', () => {
  test.skip(
    process.env.E2E_INLINE_EDITING !== '1' || process.env.E2E_COLLABORATION !== '1',
    'Inline editing required',
  );

  test('replace all preserves marks, destinations and protected blocks, then undo once', async ({
    page,
  }) => {
    const original = 'River **river** [river](https://example.com/river)\n\n$$\nriver\n$$';
    const { body, read } = await openDocument(page, original);
    await body.locator('p').first().click();
    await page.keyboard.press('ControlOrMeta+f');
    const panel = page.getByTestId('live-find');
    const query = page.getByTestId('live-find-query');
    await expect(query).toBeFocused();
    await query.fill('river');
    await expect(panel).toContainText('1/3');
    await query.press('Enter');
    await expect(panel).toContainText('2/3');
    await page.getByTestId('live-find-expand').click();
    await page.getByTestId('live-replacement').fill('新词');
    page.once('dialog', (dialog) => dialog.dismiss());
    await page.getByTestId('live-replace-all').click();
    await expect(panel).toContainText('2/3');
    page.once('dialog', (dialog) => dialog.accept());
    await page.getByTestId('live-replace-all').click();
    await expect(panel).toContainText('0/0');
    await expect
      .poll(read)
      .toBe('新词 **新词** [新词](https://example.com/river)\n\n$$\nriver\n$$');
    await page.keyboard.press('Escape');
    await expect(body).toBeFocused();
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(read).toBe(original);
  });

  test('change a paragraph in place and download its current Markdown from the page menu', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1360, height: 850 });
    const { slug, body, read } = await openDocument(page, 'First\n\nSecond');
    await body
      .locator('p')
      .last()
      .hover({ position: { x: 6, y: 10 } });
    await page.getByTestId('visual-line-handle').click();
    await page.getByTestId('visual-line-format-heading2').click();
    await expect(body.locator('h2')).toHaveText('Second');
    await page.getByTestId('toolbar-overflow-button').click();
    const waiting = page.waitForEvent('download');
    await page.getByTestId('live-download-menu-item').click();
    const file = await waiting;
    expect(file.suggestedFilename()).toBe(slug + '.md');
    expect(await readFile(await file.path(), 'utf8')).toBe('First\n\n## Second');
    await expect.poll(read).toBe('First\n\n## Second');
  });

  test('find and replace remain reachable at 320px without horizontal scrolling', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 690 });
    const { body, read } = await openDocument(page, '花开 花落');
    await page.getByTestId('toolbar-overflow-button').click();
    await page.getByTestId('live-find-menu-item').click();
    await page.getByTestId('live-find-query').fill('花');
    await page.getByTestId('live-find-expand').click();
    await page.getByTestId('live-replacement').fill('春');
    await expect(page.getByTestId('live-replace-all')).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      320,
    );
    await page.getByTestId('live-replace').click();
    await expect.poll(read).toBe('春开 花落');
    await body.locator('p').click();
    await expect(page.getByTestId('live-find')).toHaveCount(0);
  });
  test('replace across two tables and prose is a single undo step', async ({ page }) => {
    const original =
      '| Term | Value |\n| :--- | ---: |\n| old | 3 |\n\n**old**\n\n| Term | Value |\n| --- | --- |\n| old | 5 |';
    const { read, body } = await openDocument(page, original);
    await expect(body.locator('table')).toHaveCount(2);
    await page.getByTestId('live-find-button').click();
    await page.getByTestId('live-find-query').fill('old');
    await page.getByTestId('live-find-expand').click();
    await page.getByTestId('live-replacement').fill('new');
    page.once('dialog', (dialog) => dialog.accept());
    await page.getByTestId('live-replace-all').click();
    await expect.poll(read).toBe(original.replaceAll('old', 'new'));
    await page.keyboard.press('Escape');
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(read).toBe(original);
    await page.reload();
    await expect(body.locator('table')).toHaveCount(2);
    await expect(body.locator('strong')).toHaveText('old');
  });

  test('pin and unpin from the sidebar after typing without stale page versions', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1360, height: 850 });
    const { slug, body, read } = await openDocument(page, 'Before');
    const append = async (text: string) => {
      // Two rapid clicks at identical coordinates can select the previous
      // word on WebKit. This scenario appends across a pin version change.
      await placeCaret(body.locator('p'));
      expect(await page.evaluate(() => getSelection()?.isCollapsed)).toBe(true);
      await page.keyboard.insertText(text);
    };
    await append(' first');
    const link = page
      .locator('a[data-testid^="tree-node-link-"]')
      .filter({ hasText: slug })
      .first();
    await link.hover();
    await page.getByTestId('tree-view-action-button-open-more-actions').first().click();
    await page.getByTestId('tree-view-action-button-pin').click();
    const item = page.getByTestId('pinned-page-item').filter({ hasText: slug });
    await expect(item).toBeVisible();
    await expect.poll(read).toBe('Before first');
    await append(' second');
    await item.hover();
    await item.getByRole('button').click();
    await expect(item).toHaveCount(0);
    await expect.poll(read).toBe('Before first second');
    await page.reload();
    await expect(body).toHaveText('Before first second');
    await expect(item).toHaveCount(0);
  });
});
