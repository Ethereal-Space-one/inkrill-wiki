import { randomUUID } from 'node:crypto';
import { type Page, expect, test } from '@playwright/test';
import { browserFetch, createPage, expectOk, pageByPathUrl } from '../helpers/api';
import { loginEditor, placeCaret } from '../helpers/visualEditor';
import { toAppPath } from '../pages/appPath';

test.skip(
  process.env.E2E_INLINE_EDITING !== '1' || process.env.E2E_COLLABORATION !== '1',
  'Enable inline editing and collaboration',
);

async function open(page: Page, paragraph: string) {
  await loginEditor(page);
  const slug = 'selection-' + randomUUID();
  await createPage(page, { title: 'Review', slug, content: '# Review\n\n' + paragraph });
  await page.goto(toAppPath('/' + slug));
  const editor = page.locator('article .live-editor');
  await expect(editor).toHaveAttribute('contenteditable', 'true');
  await expect(page.getByTestId('live-status')).toHaveAttribute('data-status', 'saved');
  const read = async () =>
    expectOk(
      await browserFetch<{ content: string; version: string }>(
        page,
        toAppPath(pageByPathUrl(slug)),
      ),
      'read page',
    );
  return { editor, text: editor.locator('p').first(), read };
}

test('keeps the first paragraph and its heading clear when selecting the last line', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'dark' });
  const { editor, text, read } = await open(
    page,
    '从白堤一路向西，观察湖面上风的方向。记录光线变化与远处船只的倒影，归档前还要进行一次复核',
  );
  const before = await read();
  await placeCaret(text);
  const original = await text.boundingBox();
  await page.keyboard.press('Shift+ArrowLeft');
  await page.keyboard.press('Shift+ArrowLeft');
  const panel = page.getByTestId('live-selection-tools');
  await expect(panel).toBeVisible();
  await expect(panel).toHaveCSS('animation-name', 'none');
  await expect(panel.locator('button[tabindex="0"]')).toHaveCount(1);
  await expect
    .poll(() =>
      panel.evaluate((el) => {
        const paragraph = document.querySelector('article .live-editor p')!.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(document.querySelector('article .live-editor h1')!);
        const heading = range.getBoundingClientRect();
        const tools = el.getBoundingClientRect();
        const gap = paragraph.top - tools.bottom;
        const clear =
          tools.left >= heading.right ||
          tools.right <= heading.left ||
          tools.top >= heading.bottom ||
          tools.bottom <= heading.top;
        return clear && gap >= 0 && gap <= 24;
      }),
    )
    .toBe(true);
  expect(await text.boundingBox()).toEqual(original);
  await page.keyboard.press('Alt+F10');
  await page.keyboard.press('End');
  await expect(page.getByTestId('live-format-link')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(editor).toBeFocused();
  await expect.poll(() => page.evaluate(() => getSelection()?.toString())).toBe('复核');
  expect((await read()).version).toEqual(before.version);
});

test('releasing a format button after a peer edits the selected text cannot format the replacement', async ({
  page,
}) => {
  const { editor, text, read } = await open(page, '开始复核此项');
  const peer = await page.context().newPage();
  try {
    await peer.goto(page.url());
    await expect(peer.getByTestId('live-status')).toHaveAttribute('data-status', 'saved');
    await placeCaret(text);
    for (let i = 0; i < 6; i++) await page.keyboard.press('Shift+ArrowLeft');
    const bold = page.getByTestId('live-format-bold');
    await expect(bold).toBeVisible();
    // Dispatch both ends onto the same control even if the toolbar moves.
    await bold.dispatchEvent('pointerdown', { button: 0, pointerType: 'mouse' });
    // The remote caret can be the first DOM child before the text arrives.
    // Move by visible characters, independent of presence decorations.
    await placeCaret(peer.locator('article .live-editor p').first());
    await peer.keyboard.press('ArrowLeft');
    await peer.keyboard.press('ArrowLeft');
    await peer.keyboard.press('Shift+ArrowLeft');
    expect(await peer.evaluate(() => getSelection()?.toString())).toBe('核');
    await peer.keyboard.insertText('查');
    await expect(text).toHaveText('开始复查此项', { timeout: 12000 });
    await bold.dispatchEvent('pointerup', { button: 0, pointerType: 'mouse' });
    await bold.dispatchEvent('click');
    await expect(editor.locator('strong')).toHaveCount(0);
    await expect.poll(async () => (await read()).content.trim()).toBe('# Review\n\n开始复查此项');
    await bold.click();
    await expect(editor.locator('strong')).toHaveText('开始复查此项');
  } finally {
    await peer.close();
  }
});
