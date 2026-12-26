import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { browserFetch, createPage, expectOk, pageByPathUrl } from '../helpers/api';
import { loginEditor } from '../helpers/visualEditor';
import { toAppPath } from '../pages/appPath';

test.skip(
  process.env.E2E_INLINE_EDITING !== '1' || process.env.E2E_COLLABORATION !== '1',
  'Inline editing required',
);

for (const width of [1280, 320]) {
  test(
    'preview and source keep the reading position across repeated headings at ' + width + ' px',
    async ({ page }) => {
      await page.setViewportSize({ width, height: 740 });
      await loginEditor(page);
      const slug = 'context-' + randomUUID();
      const content = Array.from(
        { length: 80 },
        (_, index) => '## Repeated title\r\n\r\nQuestion ' + index,
      ).join('\r\n\r\n');
      await createPage(page, { slug, title: slug, content });
      const read = async () =>
        expectOk(await browserFetch<{ version: string }>(page, pageByPathUrl(slug)), 'version')
          .version;
      const before = await read();
      const copies: string[] = [];
      await page.exposeFunction('captureMarkdown', (text: string) => {
        copies.push(text);
      });
      await page.addInitScript(() => {
        Object.defineProperty(navigator, 'clipboard', {
          value: { writeText: Reflect.get(window, 'captureMarkdown') },
        });
      });
      await page.goto(toAppPath('/' + slug));
      await expect(page.getByTestId('live-status')).toHaveAttribute('data-status', 'saved', {
        timeout: 12000,
      });
      const scroller = page.locator('#scroll-container');
      const scrollTop = () => scroller.evaluate((node) => node.scrollTop);
      const heading = page.locator('article .live-editor h2').nth(42);
      await heading.evaluate((node) =>
        node.scrollIntoView({ block: 'start', behavior: 'instant' }),
      );
      await expect(heading).toBeInViewport();
      const top = await scrollTop();
      expect(top).toBeGreaterThan(1000);
      for (const tool of ['preview', 'source']) {
        await page.getByTestId('toolbar-overflow-button').click();
        await page.getByTestId('live-' + tool + '-menu-item').click();
        const dialog = page.getByTestId('live-' + tool);
        await expect(dialog).toBeVisible();
        await expect(dialog.getByText('Question 42', { exact: true })).toBeInViewport();
        await expect(dialog.getByText('Question 2', { exact: true })).not.toBeInViewport();
        if (tool === 'source') {
          const copy = dialog.getByTestId('live-source-copy');
          await expect(copy).toBeInViewport();
          await expect(dialog.getByTestId('live-source-apply')).toBeInViewport();
          await copy.click();
          await expect.poll(() => copies.length).toBe(1);
          expect(copies[0]).toBe(content);
          await expect(dialog).toBeVisible();
        }
        await page.keyboard.press('Escape');
        await expect(dialog).toBeHidden();
        await expect.poll(scrollTop).toBe(top);
        await expect(heading).toBeInViewport();
      }
      expect(await read()).toBe(before);
    },
  );
}
