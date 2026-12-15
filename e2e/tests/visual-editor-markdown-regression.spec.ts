import test, { type Page, expect } from '@playwright/test';
import { browserFetch, createPage, expectOk, pageByPathUrl } from '../helpers/api';
import {
  loginEditor,
  openFixture,
  placeCaret,
  source,
  typeChineseCharacter,
  visualName,
} from '../helpers/visualEditor';
import { toAppPath } from '../pages/appPath';

async function saveAndRead(page: Page, slug: string) {
  const button = page.getByTestId('save-page-button');
  await expect(button).toBeEnabled();
  await button.click();
  await expect(button).toBeDisabled();
  const saved = expectOk(
    await browserFetch<{ content: string }>(page, pageByPathUrl(slug)),
    'read saved Markdown',
  );
  await page.goto(toAppPath('/' + slug));
  const article = page.locator('.page-viewer__content');
  await expect(article).toBeVisible();
  return { article, content: saved.content };
}

test.describe('Markdown editing fidelity', () => {
  test.skip(process.env.E2E_VISUAL_EDITOR !== '1', 'Start the server with visual editing enabled');
  test.beforeEach(async ({ page }) => {
    await loginEditor(page);
    expectOk(
      await browserFetch(page, '/api/user-settings', {
        method: 'PUT',
        body: { autoSave: false },
      }),
      'disable auto-save',
    );
  });

  test('editing soft and hard breaks in one paragraph retains both', async ({ page }) => {
    const { editor, slug } = await openFixture(page, 'Alpha\nBravo\\\nCharlie');
    await placeCaret(editor.locator('p'), 3);
    await page.keyboard.type('X');
    const { article, content } = await saveAndRead(page, slug);
    expect(content).toBe('AlpXha\nBravo\\\nCharlie');
    await expect(article.locator('p br')).toHaveCount(1);
    await page.goto(toAppPath('/e/' + slug));
    expect(await source(page)).toBe(content);
  });

  test('Chinese input next to a soft break leaves no intermediate letters', async ({ page }) => {
    const { editor, slug } = await openFixture(page, '甲\n乙');
    await placeCaret(editor.locator('p'), 1);
    await typeChineseCharacter(page);
    const { article, content } = await saveAndRead(page, slug);
    expect(content).toBe('甲改\n乙');
    await expect(article.locator('p br')).toHaveCount(0);
  });

  test('typing, pasting, editing and reopening Wiki links preserves their targets', async ({
    page,
  }) => {
    const target = 'Guide' + Date.now();
    const path = target.toLowerCase();
    await createPage(page, { title: target, slug: path, content: 'Target' });
    const { editor, slug } = await openFixture(page, 'See');
    const line = editor.locator('p');
    await placeCaret(line);
    await page.keyboard.type(' [[' + target + ']] ');
    const alias = '[[' + target + '|使用说明]]';
    await editor.evaluate((el, text) => {
      const data = new DataTransfer();
      data.setData('text/plain', text);
      el.dispatchEvent(
        new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
      );
    }, alias);
    await expect(line).toContainText(alias);
    await placeCaret(line);
    await page.keyboard.insertText('。');
    const { article, content } = await saveAndRead(page, slug);
    expect(content).toBe('See [[' + target + ']] ' + alias + '。');
    for (const name of [target, '使用说明']) {
      await expect(article.getByRole('link', { name, exact: true })).toHaveAttribute(
        'href',
        toAppPath('/' + path),
      );
    }
    await page.goto(toAppPath('/e/' + slug));
    await page.getByRole('tab', { name: visualName }).click();
    await expect(line).toHaveText(content);
    await placeCaret(line, content.indexOf('说明'));
    await page.keyboard.insertText('新');
    expect(await source(page)).toBe(content.replace('使用说明', '使用新说明'));
  });

  test('Shift+Enter in a table keeps a single row with an editable break', async ({ page }) => {
    const { editor, slug } = await openFixture(
      page,
      '| Name | Target |\n| --- | --- |\n| A | [[Page]] |',
    );
    const cell = editor.locator('td p').first();
    await placeCaret(cell);
    await page.keyboard.press('Shift+Enter');
    await page.keyboard.insertText('B');
    const { article, content } = await saveAndRead(page, slug);
    expect(content).toContain('A<br>B');
    expect(content).toContain('[[Page]]');
    await expect(article.locator('tbody tr')).toHaveCount(1);
    await expect(article.locator('td br')).toHaveCount(1);
    await page.goto(toAppPath('/e/' + slug));
    await page.getByRole('tab', { name: visualName }).click();
    await expect(cell.locator('br')).toHaveCount(1);
    await placeCaret(cell);
    await page.keyboard.insertText('C');
    expect(await source(page)).toContain('A<br>BC');
  });

  test('a divider shortcut applies only to its own paragraph and leaves a typing position', async ({
    page,
  }) => {
    const { editor } = await openFixture(page, 'Before\n\nAfter');
    await placeCaret(editor.locator('p').first());
    await page.keyboard.press('Enter');
    await page.keyboard.type('---');
    await page.keyboard.press('Enter');
    await expect(editor.locator('hr')).toHaveCount(1);
    await page.keyboard.type('Next');
    expect(await source(page)).toBe('Before\n\n---\n\nNext\n\nAfter');
  });
});
