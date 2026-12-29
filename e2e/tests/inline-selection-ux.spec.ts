import { randomUUID } from 'node:crypto';
import { type Page, expect, test } from '@playwright/test';
import { browserFetch, createPage, expectOk, pageByPathUrl } from '../helpers/api';
import { inlineCommand } from '../helpers/inlineCommand';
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

test('opens one floating toolbar without shifting the selected text and preserves keyboard selection', async ({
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
  const toolbar = page.getByTestId('live-selection-toolbar');
  await expect(toolbar).toBeHidden();
  await expect(page.getByTestId('live-toolbar')).toHaveCount(0);
  const original = await text.boundingBox();
  await page.keyboard.press('Shift+ArrowLeft');
  await page.keyboard.press('Shift+ArrowLeft');
  await expect.poll(() => page.evaluate(() => getSelection()?.toString())).toBe('复核');
  await expect(toolbar).toBeInViewport({ ratio: 0.99 });
  await expect(toolbar).toHaveRole('toolbar');
  await expect(toolbar).toHaveAttribute('aria-keyshortcuts', 'Alt+F10');
  await expect(page.getByTestId('visual-line-handle')).toBeHidden();
  await expect(toolbar.locator('button[tabindex="0"]')).toHaveCount(1);
  const bar = (await toolbar.boundingBox())!;
  expect(await text.boundingBox()).toEqual(original);
  const selected = await page.evaluate(
    () => getSelection()!.getRangeAt(0).getBoundingClientRect().top,
  );
  expect(bar.y + bar.height).toBeLessThanOrEqual(selected);
  await page.keyboard.press('Alt+F10');
  await expect(page.getByTestId('live-command-bold')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('live-command-italic')).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByTestId('live-command-bold')).toBeFocused();
  await page.keyboard.press('End');
  await expect(page.getByTestId('live-commands')).toBeFocused();
  await page.keyboard.press('Home');
  await expect(toolbar.locator('button:enabled').first()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(toolbar).toBeHidden();
  await expect(editor).toBeFocused();
  await expect.poll(() => page.evaluate(() => getSelection()?.toString())).toBe('复核');
  expect((await read()).version).toEqual(before.version);
  await page.keyboard.press('Alt+F10');
  // After explicit dismissal the keyboard shortcut opens the full menu.
  const menu = page.getByTestId('live-command-menu');
  await expect(menu).toBeVisible();
  await expect(toolbar).toBeHidden();
  await menu.getByTestId('live-command-bold').press('Enter');
  await expect(editor).toBeFocused();
  await expect(text.locator('strong')).toHaveText('复核');
  await expect.poll(async () => (await read()).content).toContain('**复核**');
});

for (const input of ['mouse', 'keyboard']) {
  test(
    'releasing a format button after a peer edit cannot format the replacement via ' + input,
    async ({ page }) => {
      await page.setViewportSize({ width: 1365, height: 768 });
      const { editor, text, read } = await open(page, '开始复核此项');
      const peer = await page.context().newPage();
      try {
        await peer.goto(page.url());
        await expect(peer.getByTestId('live-status')).toHaveAttribute('data-status', 'saved');
        await placeCaret(text);
        for (let i = 0; i < 6; i++) await page.keyboard.press('Shift+ArrowLeft');
        const bold = page.getByTestId('live-command-bold');
        await expect(bold).toBeVisible();
        if (input === 'mouse') {
          // Send the press and release to the same button even if its location changes.
          await bold.dispatchEvent('pointerdown', { button: 0, pointerType: 'mouse' });
        } else {
          await page.keyboard.press('Alt+F10');
          await expect(bold).toBeFocused();
          await page.keyboard.down('Space');
        }
        // The remote caret can be the first DOM child before the text arrives.
        // Move by visible characters, independent of presence decorations.
        await placeCaret(peer.locator('article .live-editor p').first());
        await peer.keyboard.press('ArrowLeft');
        await peer.keyboard.press('ArrowLeft');
        await peer.keyboard.press('Shift+ArrowLeft');
        expect(await peer.evaluate(() => getSelection()?.toString())).toBe('核');
        await peer.keyboard.insertText('查');
        await expect(text).toHaveText('开始复查此项', { timeout: 12000 });
        if (input === 'mouse') {
          await bold.dispatchEvent('pointerup', { button: 0, pointerType: 'mouse' });
          await bold.dispatchEvent('click', { detail: 1 });
        } else {
          await expect(bold).toBeFocused();
          await page.keyboard.up('Space');
        }
        await expect(editor.locator('strong')).toHaveCount(0);
        await expect
          .poll(async () => (await read()).content.trim())
          .toBe('# Review\n\n开始复查此项');
        await bold.click();
        await expect(editor.locator('strong')).toHaveText('开始复查此项');
      } finally {
        await peer.close();
      }
    },
  );
}

for (const width of [1365, 320]) {
  test(
    'hides tools off screen and reveals the selection without changing it at width ' + width,
    async ({ page }) => {
      await page.setViewportSize({ width, height: 740 });
      const content = [
        '库存复核',
        ...Array.from({ length: 54 }, (_, index) => '第' + index + '项'),
      ].join('\n\n');
      const { editor, text, read } = await open(page, content);
      const before = await read();
      await placeCaret(text);
      await page.keyboard.press('Shift+ArrowLeft');
      await page.keyboard.press('Shift+ArrowLeft');
      await expect.poll(() => page.evaluate(() => getSelection()?.toString())).toBe('复核');
      // Finish the native key selection and its caret scrolling first. A real
      // scroll gesture starts after the user sees the selected word.
      await page.locator('#scroll-container').evaluate(async (el) => {
        await new Promise<void>((done) =>
          requestAnimationFrame(() => requestAnimationFrame(() => done())),
        );
        el.scrollTop = el.scrollHeight;
        await new Promise<void>((done) =>
          requestAnimationFrame(() => requestAnimationFrame(() => done())),
        );
      });
      await expect(text).not.toBeInViewport();
      await expect(page.getByTestId('live-selection-toolbar')).toBeHidden();
      await page.keyboard.press('Alt+F10');
      await expect(text).toBeInViewport();
      await expect(editor.locator('strong')).toHaveCount(0);
      expect((await read()).version).toEqual(before.version);
      await inlineCommand(page, 'bold');
      await expect(text.locator('strong')).toHaveText('复核');
      await expect
        .poll(async () => (await read()).content.trim())
        .toBe(before.content.trim().replace('复核', '**复核**'));
      await inlineCommand(page, 'undo');
      await expect.poll(async () => (await read()).content).toBe(before.content);
    },
  );
}
