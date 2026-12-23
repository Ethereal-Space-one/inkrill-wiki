import { type Locator, expect, test } from '@playwright/test';
import { browserFetch, expectOk, pageByPathUrl } from '../helpers/api';
import {
  loginEditor,
  openFixture,
  placeCaret,
  source,
  typeChineseCharacter,
  visualName,
} from '../helpers/visualEditor';
import { toAppPath } from '../pages/appPath';

async function selectEnd(run: Locator, text: string) {
  await placeCaret(run);
  for (let i = 0; i < text.length; i++) await run.page().keyboard.press('Shift+ArrowLeft');
  await expect.poll(() => run.page().evaluate(() => getSelection()?.toString())).toBe(text);
}

test.describe('Visual editor inline replacements', () => {
  test.skip(process.env.E2E_VISUAL_EDITOR !== '1', 'Start the server with visual editing enabled');

  test.beforeEach(async ({ page }) => {
    await loginEditor(page);
    expectOk(
      await browserFetch(page, '/api/user-settings', { method: 'PUT', body: { autoSave: false } }),
      'disable autosave',
    );
  });

  for (const [name, original, selector, selected, expected, replacement = 'New'] of [
    [
      'whole link',
      '[报销Ab](https://example.org/a "title")',
      'a',
      '报销Ab',
      '[New](https://example.org/a "title")',
    ],
    ['bold link suffix', '[**报销Ab**](/docs)', 'strong', '销Ab', '[**报New**](/docs)'],
    ['colored highlight', '=r=报销Ab==', 'mark', '报销Ab', '=r=New=='],
    ['highlight suffix', '==报销Ab==', 'mark', '销Ab', '==报New=='],
    ['angle URL suffix', '<https://example.org/old>', 'a', 'old', '<https://example.org/New>'],
    ['whole URL', '<https://a.io>', 'a', 'https://a.io', '<https://b.io>', 'https://b.io'],
    ['whole email', '<a@old.org>', 'a', 'a@old.org', '<b@new.org>', 'b@new.org'],
  ]) {
    test('replaces ' + name + ' through save and reopen', async ({ page }) => {
      const { editor, slug } = await openFixture(page, '前' + original + '后');
      const run = editor.locator(selector);
      await selectEnd(run, selected);
      await page.keyboard.type(replacement);
      await expect(run).toContainText(replacement);
      const button = page.getByTestId('save-page-button');
      await button.click();
      await expect(button).toBeDisabled();
      const saved = expectOk(
        await browserFetch<{ content: string }>(page, pageByPathUrl(slug)),
        'read saved page',
      );
      expect(saved.content).toBe('前' + expected + '后');
      if (expected.startsWith('<')) {
        const address = expected.slice(1, -1);
        await page.goto(toAppPath('/' + slug));
        await expect(
          page.locator('.page-viewer__content a').filter({ hasText: address }),
        ).toHaveAttribute('href', address.includes('@') ? 'mailto:' + address : address);
      }
      await page.goto(toAppPath('/e/' + slug));
      await page.getByRole('tab', { name: visualName }).click();
      await expect(run).toContainText(replacement);
      expect(await source(page)).toBe(saved.content);
    });
  }

  test('keeps outside typing plain, pre-fills the link dialog and retains its title', async ({
    page,
  }) => {
    const { editor } = await openFixture(page, '前[报销](/docs "说明")后');
    const link = editor.locator('a');
    await placeCaret(link);
    await page.keyboard.type('new');
    await expect(link).toHaveText('报销');
    await selectEnd(link, '报销');
    await page.keyboard.press('ControlOrMeta+k');
    await expect(page.locator('#link-url')).toHaveValue('/docs');
    await page.locator('#link-text').fill('新标题');
    await page.locator('#link-url').press('Enter');
    await expect(link).toHaveText('新标题');
    expect(await source(page)).toBe('前[新标题](/docs "说明")new后');
  });

  test('preserves a selected highlight after Chinese input and leaves it on space', async ({
    page,
  }) => {
    const { editor } = await openFixture(page, '前=r=报销Ab==后');
    const mark = editor.locator('mark');
    await selectEnd(mark, '报销Ab');
    await typeChineseCharacter(page);
    await expect(mark).toHaveText('改');
    await page.keyboard.press('ControlOrMeta+z');
    await expect(mark).toHaveText('报销Ab');
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect(mark).toHaveText('改');
    await selectEnd(mark, '改');
    await page.keyboard.type('New text');
    expect(await source(page)).toBe('前=r=New== text后');
  });

  for (const [original, selector, expected] of [
    ['[**待办**](/guide "说明")', 'a strong', '[**改改**](/guide "说明")'],
    ['=r=待办==', 'mark', '=r=改改=='],
  ]) {
    test('keeps two consecutive Chinese commits in ' + selector, async ({ page }) => {
      const { editor } = await openFixture(page, '前' + original + '后');
      const run = editor.locator(selector);
      await selectEnd(run, '待办');
      await typeChineseCharacter(page);
      await expect(run).toHaveText('改');
      await typeChineseCharacter(page);
      await expect(run).toHaveText('改改');
      await page.keyboard.press('ArrowRight');
      await typeChineseCharacter(page);
      expect(await source(page)).toBe('前' + expected + '后改');
    });
  }

  test('editing part of a link with Chinese input retains its address and title', async ({
    page,
  }) => {
    const { editor, slug } = await openFixture(page, '- [ ] 参见[操作步骤](/guide "说明")');
    const link = editor.locator('li a');
    await selectEnd(link, '步骤');
    await typeChineseCharacter(page);
    await expect(link).toHaveText('操作改');
    await page.keyboard.press('ControlOrMeta+z');
    await expect(link).toHaveText('操作步骤');
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect(link).toHaveText('操作改');
    const save = page.getByTestId('save-page-button');
    await save.click();
    await expect(save).toBeDisabled();
    await page.goto(toAppPath('/e/' + slug));
    expect(await source(page)).toBe('- [ ] 参见[操作改](/guide "说明")');
  });

  test('updates an angle email address and follows undo and redo', async ({ page }) => {
    const { editor } = await openFixture(page, '前<old@example.org>后');
    const link = editor.locator('a');
    await placeCaret(link, 3);
    for (let count = 0; count < 3; count++) await page.keyboard.press('Shift+ArrowLeft');
    await page.keyboard.insertText('new');
    await expect(link).toHaveText('new@example.org');
    await page.keyboard.press('ControlOrMeta+z');
    await expect(link).toHaveText('old@example.org');
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect(link).toHaveText('new@example.org');
    expect(await source(page)).toBe('前<new@example.org>后');
  });
});
