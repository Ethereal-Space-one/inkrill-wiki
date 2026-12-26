import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { browserFetch, createPage, expectOk, pageByPathUrl } from '../helpers/api';
import { loginEditor } from '../helpers/visualEditor';
import { toAppPath } from '../pages/appPath';

test.skip(
  process.env.E2E_COLLABORATION !== '1' || process.env.E2E_INLINE_EDITING !== '1',
  'Requires inline collaboration',
);

for (const width of [320, 1280]) {
  test(
    'peer names keep text readable without changing layout or history at ' + width,
    async ({ page }) => {
      await page.setViewportSize({ width, height: 680 });
      await page.emulateMedia({
        reducedMotion: 'reduce',
        colorScheme: width === 320 ? 'dark' : 'light',
      });
      await loginEditor(page);
      const title = '西湖采风计划';
      const slug = 'peers-' + randomUUID();
      const content = ['# ' + title, '南山路集合', '白堤', '孤山'].join('\n\n');
      await createPage(page, { title, slug, content });
      await page.goto(toAppPath('/' + slug));
      await expect(page.getByTestId('live-status')).toHaveAttribute('data-status', 'saved');
      const editor = page.locator('article .live-editor');
      const read = async () =>
        expectOk(
          await browserFetch<{ content: string; version: string }>(
            page,
            toAppPath(pageByPathUrl(slug)),
          ),
          'read',
        );
      const original = await read();
      const peer = await page.context().newPage();
      try {
        await peer.goto(page.url());
        await expect(peer.getByTestId('live-status')).toHaveAttribute('data-status', 'saved');
        await expect(page.getByTestId('live-members')).toBeVisible();
        await page.evaluate(() => document.fonts.ready);
        const line = editor.locator('p').nth(1);
        const before = await line.boundingBox();
        await peer.locator('article .live-editor p').nth(1).click();
        await peer.keyboard.press('End');
        await peer.keyboard.press('Shift+ArrowLeft');
        await expect(line.locator('.live-peer-selection')).toHaveText('堤');
        const badge = page.locator('.live-peer-label[data-visible]');
        await expect(badge).toBeInViewport({ ratio: 1 });
        await expect(badge).toHaveCSS('pointer-events', 'none');
        await expect(badge).toHaveCSS('animation-name', 'none');
        expect(
          await badge.evaluate((node) => {
            const label = node.getBoundingClientRect();
            const range = document.createRange();
            const article = document.querySelector('article .live-editor')!;
            const walker = document.createTreeWalker(article, NodeFilter.SHOW_TEXT);
            while (walker.nextNode()) {
              range.selectNodeContents(walker.currentNode);
              if (
                Array.from(range.getClientRects()).some(
                  (r) =>
                    r.width > 0 &&
                    r.height > 0 &&
                    r.right > label.left &&
                    r.left < label.right &&
                    r.bottom > label.top &&
                    r.top < label.bottom,
                )
              )
                return false;
            }
            return true;
          }),
        ).toBe(true);
        expect(await line.boundingBox()).toEqual(before);
        await expect(line).toHaveText('白堤');
        await expect(editor.locator('.live-peer-label')).toHaveCount(0);
        await page.emulateMedia({ media: 'print' });
        await expect(badge).toBeHidden();
        await expect(line.locator('.live-peer-caret')).toBeHidden();
        await page.emulateMedia({ media: 'screen' });
        expect(await read()).toMatchObject({
          content: original.content,
          version: original.version,
        });
      } finally {
        await peer.close();
      }
      await expect(editor.locator('.live-peer-caret')).toHaveCount(0);
      await expect(page.locator('.live-peer-label')).toHaveCount(0);
    },
  );
}
