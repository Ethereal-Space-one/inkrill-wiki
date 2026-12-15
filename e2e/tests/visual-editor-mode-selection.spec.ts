import test, { type Page, expect } from '@playwright/test';
import { browserFetch, expectOk, pageByPathUrl } from '../helpers/api';
import { loginEditor, openFixture, placeCaret, source, visualName } from '../helpers/visualEditor';
import { toAppPath } from '../pages/appPath';

async function visual(page: Page) {
  await page.getByRole('tab', { name: visualName }).click();
  await expect(page.locator('.ProseMirror')).toBeFocused();
}

test.describe('Mode selection', () => {
  test.skip(process.env.E2E_VISUAL_EDITOR !== '1', 'Start the server with visual editing enabled');
  test.beforeEach(async ({ page }) => {
    await loginEditor(page);
    expectOk(
      await browserFetch(page, '/api/user-settings', { method: 'PUT', body: { autoSave: false } }),
      'manual save',
    );
  });
  test('keeps the exact duplicate and formatting across both modes, undo and save', async ({
    page,
  }) => {
    const initial = '## 订单\n\n核对[订单](/订单)，**订单**和订单。\n\n- [x] 订单';
    const { editor, slug } = await openFixture(page, initial);
    await placeCaret(editor.locator('strong'));
    await page.keyboard.press('Shift+ArrowLeft');
    await page.keyboard.press('Shift+ArrowLeft');
    await expect.poll(() => page.evaluate(() => getSelection()?.toString())).toBe('订单');
    expect(await source(page)).toBe(initial);
    await expect(page.locator('.cm-content')).toBeFocused();
    await page.keyboard.insertText('审批');
    await visual(page);
    await expect(editor.locator('strong')).toHaveText('审批');
    await page.keyboard.press('ControlOrMeta+z');
    await expect(editor.locator('strong')).toHaveText('订单');
    await expect(editor).toBeFocused();
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect(editor.locator('strong')).toHaveText('审批');
    const save = page.getByTestId('save-page-button');
    await save.click();
    await expect(save).toBeDisabled();
    const expected = initial.replace('**订单**', '**审批**');
    expect(
      expectOk(await browserFetch<{ content: string }>(page, pageByPathUrl(slug)), 'saved').content,
    ).toBe(expected);
    await page.goto(toAppPath('/e/' + slug));
    expect(await source(page)).toBe(expected);
  });
  test('round trips a strike across code, a paragraph boundary and a punctuated link', async ({
    page,
  }) => {
    const initial = '验收`工单`完毕\n\n核对[通知，签收](/guide "原文")材料\n\n> 附注';
    const { editor, slug } = await openFixture(page, initial);
    await editor.evaluate((node) => {
      node.focus();
      getSelection()!.setBaseAndExtent(
        node.querySelector('code')!.firstChild!,
        0,
        node.querySelector('a')!.firstChild!,
        3,
      );
    });
    const selected = () => page.evaluate(() => getSelection()?.toString().replaceAll('\n', ''));
    await expect.poll(selected).toBe('工单完毕核对通知，');
    const strike = page
      .getByRole('toolbar')
      .getByRole('button', { name: /^(Strikethrough|删除线)$/ });
    await expect(strike).toHaveAttribute('aria-pressed', 'false');
    await strike.click();
    await expect(editor.locator('s')).toHaveText(['工单完毕', '核对', '通知，']);
    await expect.poll(selected).toBe('工单完毕核对通知，');
    const written = await source(page);
    expect(written).toContain('~~`工单`完毕~~');
    expect(written).toContain('](/guide "原文")材料\n\n> 附注');
    for (let i = 0; i < 3; i++) {
      await expect(page.locator('.cm-content')).toBeFocused();
      await visual(page);
      await expect.poll(selected).toBe('工单完毕核对通知，');
      await expect(editor.locator('s code')).toHaveText('工单');
      await expect(editor.locator('a s')).toHaveText('通知，');
      expect(await source(page)).toBe(written);
    }
    await expect(page.locator('.cm-content')).toBeFocused();
    await visual(page);
    await page.keyboard.press('ControlOrMeta+z');
    await expect(editor.locator('s')).toHaveCount(0);
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect(editor.locator('s')).toHaveCount(3);
    const save = page.getByTestId('save-page-button');
    await save.click();
    await expect(save).toBeDisabled();
    await page.goto(toAppPath('/e/' + slug));
    await page.getByRole('tab', { name: visualName }).click();
    await expect(editor.locator('a')).toHaveText('通知，签收');
    await expect(editor.locator('a s')).toHaveText('通知，');
    expect(await source(page)).toBe(written);
  });
  test('overlapping bold and italic run across Chinese punctuation without literal stars', async ({
    page,
  }) => {
    const { editor } = await openFixture(page, '请**复核，签收**后归档');
    await placeCaret(editor.locator('p'), 0);
    for (let i = 0; i < 3; i++) await page.keyboard.press('Shift+ArrowRight');
    await page.keyboard.press('ControlOrMeta+i');
    await expect(editor.locator('p')).toHaveText('请复核，签收后归档');
    await expect(editor.locator('em')).toHaveText('请复核');
    const written = await source(page);
    await visual(page);
    await expect(editor.locator('p')).toHaveText('请复核，签收后归档');
    await expect(editor.locator('em')).toHaveText('请复核');
    await expect(editor.locator('strong')).toHaveText(['复核', '，签收']);
    expect(await source(page)).toBe(written);
  });
  test('retains a backward selection in a task and a caret after edits', async ({ page }) => {
    const initial = '## 文件\n\n- [ ] 审批\n- [x] 复核';
    const { editor } = await openFixture(page, initial);
    expect(await source(page)).toBe(initial);
    const cm = page.locator('.cm-content');
    await expect(cm).toBeFocused();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Shift+ArrowLeft');
    await page.keyboard.press('Shift+ArrowLeft');
    await visual(page);
    await expect.poll(() => page.evaluate(() => getSelection()?.toString())).toBe('复核');
    await page.keyboard.press('Shift+ArrowRight');
    await expect.poll(() => page.evaluate(() => getSelection()?.toString())).toBe('核');
    await page.keyboard.insertText('查');
    await expect(editor.locator('li').last()).toHaveText('复查');
    await page.keyboard.press('ArrowLeft');
    expect(await source(page)).toContain('复查');
    await expect(cm).toBeFocused();
    await page.keyboard.insertText('审');
    await visual(page);
    await page.keyboard.insertText('核');
    await expect(editor.locator('li').last()).toHaveText('复审核查');
  });
  test('round trips escaped characters and adjacent Chinese text before editing the source', async ({
    page,
  }) => {
    const initial = '前文\n\n申请**报销，**&#x540E;继续\n\n| 名称 |\n| --- |\n| A\\|B |\n\n尾段';
    const { editor, slug } = await openFixture(page, initial);
    for (const [selector, skip, label, replacement] of [
      [':scope > p:nth-child(2)', 0, '继续', '补充'],
      [':scope > p:nth-child(2)', 2, '后', '&#x518D;'],
      ['td p', 1, '|', '和'],
    ] as const) {
      await placeCaret(editor.locator(selector));
      for (let i = 0; i < skip; i++) await page.keyboard.press('ArrowLeft');
      for (let i = 0; i < label.length; i++) await page.keyboard.press('Shift+ArrowLeft');
      await expect.poll(() => page.evaluate(() => getSelection()?.toString())).toBe(label);
      await source(page);
      await expect(page.locator('.cm-content')).toBeFocused();
      await visual(page);
      await expect.poll(() => page.evaluate(() => getSelection()?.toString())).toBe(label);
      await source(page);
      await expect(page.locator('.cm-content')).toBeFocused();
      await page.keyboard.insertText(replacement);
      await visual(page);
    }
    const save = page.getByTestId('save-page-button');
    await save.click();
    await expect(save).toBeDisabled();
    await page.goto(toAppPath('/e/' + slug));
    await expect(editor.locator('strong')).toHaveText('报销，');
    await expect(editor).toContainText('再补充');
    await expect(editor.locator('td')).toHaveText('A和B');
    expect(await source(page)).toBe(
      initial.replace('&#x540E;继续', '&#x518D;补充').replace('A\\|B', 'A和B'),
    );
  });
  test('opening a protected block selects its source instead of the old caret', async ({
    page,
  }) => {
    const formula = '$$\nQ = a + b\n$$';
    const initial = '前段\n\n' + formula + '\n\n尾段';
    const { editor } = await openFixture(page, initial);
    await placeCaret(editor.locator('p').first());
    await editor.getByRole('button', { name: /^(Edit in Markdown|在 Markdown 中编辑)$/ }).click();
    await expect(page.locator('.cm-content')).toBeFocused();
    await page.keyboard.insertText('替换内容');
    expect(await source(page)).toBe('前段\n\n替换内容\n\n尾段');
    await page.keyboard.press('ControlOrMeta+z');
    expect(await source(page)).toBe(initial);
  });
  test('scrolls both editors to the same paragraph in a long document', async ({ page }) => {
    const { editor } = await openFixture(
      page,
      Array.from({ length: 180 }, (_, i) => '第' + i + '段内容').join('\n\n'),
    );
    const line = editor.locator('p').filter({ hasText: '第145段内容' });
    await placeCaret(line, 4);
    await page.getByRole('tab', { name: 'Markdown', exact: true }).click();
    await expect(page.locator('.cm-content')).toBeFocused();
    await expect(page.locator('.cm-line').filter({ hasText: '第145段内容' })).toBeInViewport();
    await visual(page);
    await expect(line).toBeInViewport();
    await expect(page.getByTestId('save-page-button')).toBeDisabled();
    await page.keyboard.insertText('章');
    await expect(editor.getByText('第145章段内容', { exact: true })).toHaveCount(1);
  });
});
