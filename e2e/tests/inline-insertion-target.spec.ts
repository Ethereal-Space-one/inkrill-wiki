import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { type Page, expect, test } from '@playwright/test';
import { browserFetch, createPage, expectOk, pageByPathUrl } from '../helpers/api';
import { loginEditor, openLineMenu, placeCaret } from '../helpers/visualEditor';
import { toAppPath } from '../pages/appPath';

test.skip(
  process.env.E2E_INLINE_EDITING !== '1' || process.env.E2E_COLLABORATION !== '1',
  'Enable inline editing and collaboration',
);

const wide = { width: 1716, height: 900 };
const initial = '# 首行\n\n|名称|数量|\n|---|---|\n|花束|5|\n\n**已加粗**';

async function open(page: Page) {
  await page.setViewportSize(wide);
  await loginEditor(page);
  const slug = 'insertion-' + randomUUID();
  await createPage(page, { title: slug, slug, content: initial });
  await page.goto(toAppPath('/' + slug));
  const editor = page.locator('article .live-editor');
  await expect(editor).toHaveAttribute('contenteditable', 'true');
  await expect(page.getByTestId('live-status')).toHaveAttribute('data-status', 'saved');
  const read = async () =>
    expectOk(
      await browserFetch<{ content: string }>(page, toAppPath(pageByPathUrl(slug))),
      'read page',
    ).content;
  return { editor, read };
}

for (const action of ['image', 'attachment', 'link', 'table']) {
  test(
    'the first line menu chooses its own target for ' + action + ' before the editor has focus',
    async ({ page }) => {
      const { editor, read } = await open(page);
      const heading = editor.locator('h1');
      await expect(editor).not.toBeFocused();
      const menu = await openLineMenu(page, heading);
      await menu.getByTestId('visual-line-insert-' + action).click();
      if (action === 'table') {
        await expect(page.locator('input[type="radio"][value="below"]')).toBeChecked();
        await page.locator('button[data-size="2-2"]').click();
        await expect(editor.locator('table')).toHaveCount(2);
        await expect.poll(read).toMatch(/^# 首行\n\n\|[\s\S]*\|\n\n\|名称\|数量\|/);
      } else if (action === 'link') {
        await page.locator('#link-text').fill('来源');
        await page.locator('#link-url').fill('https://example.org/docs');
        await page.locator('#link-url').press('Enter');
        await expect(heading).toHaveText('首行来源');
        await expect.poll(read).toContain('# 首行[来源](https://example.org/docs)');
      } else {
        const picker = page.getByTestId('asset-upload-dropzone');
        await expect(picker).toBeVisible();
        await picker
          .locator('input[type=file]')
          .setInputFiles(
            action === 'image'
              ? path.resolve(__dirname, '../assets/upload-test.png')
              : { name: 'note.txt', mimeType: 'text/plain', buffer: Buffer.from('note') },
          );
        await expect
          .poll(read)
          .toContain(
            action === 'image' ? '# 首行\n\n![upload-test.png](' : '# 首行\n\n[note.txt](',
          );
      }
      await expect(editor).toBeFocused();
      await page.keyboard.press('ControlOrMeta+z');
      await expect.poll(read).toBe(initial);
    },
  );
}

for (const kind of ['block', 'table']) {
  test(
    'folding an open ' + kind + ' menu releases its selection and does not reopen it on resize',
    async ({ page }) => {
      const { editor, read } = await open(page);
      await placeCaret(editor.locator(kind === 'block' ? 'h1' : 'td p').first());
      const menu = page.getByTestId(kind === 'block' ? 'visual-line-menu' : 'live-table-menu');
      if (kind === 'block') await page.keyboard.press('Shift+F10');
      else await page.getByTestId('live-command-table').click();
      await expect(menu).toBeVisible();
      await page.setViewportSize({ width: 320, height: 740 });
      await expect(menu).toHaveCount(0);
      await placeCaret(editor.locator(':scope > p').last());
      await page.keyboard.press('Shift+ArrowLeft');
      await page.setViewportSize(wide);
      await expect(page.getByTestId('live-selection-toolbar')).toBeVisible();
      await expect(page.getByTestId('live-command-bold')).toHaveAttribute('aria-pressed', 'true');
      await expect(menu).toHaveCount(0);
      expect(await read()).toBe(initial);
    },
  );
}
