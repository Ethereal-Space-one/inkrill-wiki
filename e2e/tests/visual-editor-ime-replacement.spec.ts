import { type Page, expect, test } from '@playwright/test';
import {
  loginEditor,
  openFixture,
  placeCaret,
  source,
  typeChineseCharacter,
} from '../helpers/visualEditor';
import { browserFetch, expectOk } from '../helpers/api';

test.beforeEach(async ({ page, browserName }) => {
  test.skip(
    process.env.E2E_VISUAL_EDITOR !== '1' || browserName !== 'chromium',
    'Visual mode and Chromium IME required',
  );
  await loginEditor(page);
  expectOk(
    await browserFetch(page, '/api/user-settings', { method: 'PUT', body: { autoSave: false } }),
    'manual save',
  );
});

async function selectLabel(page: Page) {
  for (let i = 0; i < 2; i++) await page.keyboard.press('Shift+ArrowLeft');
  await expect.poll(() => page.evaluate(() => getSelection()?.toString())).toBe('待办');
}

for (const kind of ['link', 'partial link', 'source'])
  test(
    'cancelling a Chinese replacement restores the selected ' + kind + ' without creating an edit',
    async ({ page }) => {
      const visual = kind !== 'source';
      const prefix = kind === 'partial link' ? '本周' : '';
      const initial = visual ? '前[**' + prefix + '待办**](/guide "说明")后' : '前待办后';
      const { editor } = await openFixture(page, initial);
      if (visual) await placeCaret(editor.locator('strong'));
      else {
        await source(page);
        await expect(page.locator('.cm-content')).toBeFocused();
        await page.keyboard.press('ControlOrMeta+a');
        await page.keyboard.press('ArrowRight');
        await page.keyboard.press('ArrowLeft');
      }
      await selectLabel(page);
      const cdp = await page.context().newCDPSession(page);
      try {
        for (const text of ['d', 'dai', ''])
          await cdp.send('Input.imeSetComposition', {
            text,
            selectionStart: text.length,
            selectionEnd: text.length,
          });
      } finally {
        await cdp.detach();
      }
      await expect.poll(() => page.evaluate(() => getSelection()?.toString())).toBe('待办');
      await expect(page.getByTestId('save-page-button')).toBeDisabled();
      await typeChineseCharacter(page);
      await expect(visual ? editor.locator('a strong') : page.locator('.cm-content')).toHaveText(
        visual ? prefix + '改' : '前改后',
      );
      await page.keyboard.press('ControlOrMeta+z');
      await expect(visual ? editor : page.locator('.cm-content')).toHaveText(
        '前' + prefix + '待办后',
      );
      await expect(page.getByTestId('save-page-button')).toBeDisabled();
      if (visual) expect(await source(page)).toBe(initial);
    },
  );

for (const [original, selector, expected] of [
  ['[**待办**](/guide "说明")', 'a strong', '[**改改，**](/guide "说明")'],
  ['=r=待办==', 'mark', '=r=改改，=='],
])
  test(
    'Backspace keeps subsequent Chinese input inside the active ' + selector + ' replacement',
    async ({ page }) => {
      const { editor } = await openFixture(page, '前' + original + '后');
      const run = editor.locator(selector);
      await placeCaret(run);
      await selectLabel(page);
      await typeChineseCharacter(page);
      await typeChineseCharacter(page);
      await expect(run).toHaveText('改改');
      await page.keyboard.press('Backspace');
      await expect(run).toHaveText('改');
      await typeChineseCharacter(page);
      await page.keyboard.insertText('，');
      await expect(run).toHaveText('改改，');
      expect(await source(page)).toBe('前' + expected + '后');
    },
  );
