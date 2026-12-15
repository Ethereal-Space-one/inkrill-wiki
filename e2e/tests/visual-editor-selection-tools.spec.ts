import { type Locator, type Page, expect, test } from '@playwright/test';
import { browserFetch, expectOk, pageByPathUrl } from '../helpers/api';
import { loginEditor, openFixture, placeCaret, source } from '../helpers/visualEditor';
import { toAppPath } from '../pages/appPath';

const bold = /^(Bold|加粗)$/;
const link = /^(Link|链接)$/;
function tools(page: Page) {
  return page.getByRole('group', { name: /^(Selection formatting|选区格式)$/ });
}
async function selectEnd(target: Locator, text: string) {
  const page = target.page();
  await placeCaret(target);
  for (let i = 0; i < text.length; i++) await page.keyboard.press('Shift+ArrowLeft');
  await expect.poll(() => page.evaluate(() => getSelection()?.toString())).toBe(text);
}

test.describe('Visual selection tools', () => {
  test.skip(process.env.E2E_VISUAL_EDITOR !== '1', 'Visual editor is off');
  test.beforeEach(async ({ page }) => {
    await loginEditor(page);
    expectOk(
      await browserFetch(page, '/api/user-settings', { method: 'PUT', body: { autoSave: false } }),
      'manual save',
    );
  });
  test('applies a mixed format to the selection, clears it, and preserves undo', async ({
    page,
  }) => {
    const { editor, slug } = await openFixture(
      page,
      '## 交付计划\n\n检查**合同**附件\n\n> 保留说明',
    );
    const p = editor.locator(':scope > p');
    const primary = page.getByRole('toolbar').getByRole('button', { name: bold });
    const quick = tools(page).getByRole('button', { name: bold });
    await selectEnd(p, '合同附件');
    await expect(quick).toHaveAttribute('aria-pressed', 'mixed');
    await expect(primary).toHaveAttribute('aria-pressed', 'mixed');
    await quick.click();
    await expect(p.locator('strong')).toHaveText('合同附件');
    await expect(primary).toHaveAttribute('aria-pressed', 'true');
    await expect(quick).toHaveAttribute('aria-pressed', 'true');
    await expect(editor).toBeFocused();
    await quick.click();
    await expect(p.locator('strong')).toHaveCount(0);
    await expect(primary).toHaveAttribute('aria-pressed', 'false');
    await page.keyboard.press('ControlOrMeta+z');
    await expect(p.locator('strong')).toHaveText('合同附件');
    await page.getByTestId('save-page-button').click();
    await expect(page.getByTestId('save-page-button')).toBeDisabled();
    const expected = '## 交付计划\n\n检查**合同附件**\n\n> 保留说明';
    expect(
      expectOk(await browserFetch<{ content: string }>(page, pageByPathUrl(slug)), 'saved').content,
    ).toBe(expected);
    await page.goto(toAppPath('/e/' + slug));
    expect(await source(page)).toBe(expected);
  });
  test('opens the current link and removes just its address without losing the text', async ({
    page,
  }) => {
    const { editor } = await openFixture(page, '前[**说明**](/guide "保留")后');
    const p = editor.locator('p');
    await selectEnd(p.locator('strong'), '说明');
    await tools(page).getByRole('button', { name: link }).click();
    await expect(page.locator('#link-url')).toHaveValue('/guide');
    await expect(page.locator('#link-text')).toHaveValue('说明');
    await expect(tools(page)).toBeHidden();
    await page.keyboard.press('Escape');
    await tools(page)
      .getByRole('button', { name: /^(Remove link|移除链接)$/ })
      .click();
    await expect(p.locator('a')).toHaveCount(0);
    await expect(p.locator('strong')).toHaveText('说明');
    await page.keyboard.press('ControlOrMeta+z');
    await expect(p.locator('a strong')).toHaveText('说明');
    expect(await source(page)).toBe('前[**说明**](/guide "保留")后');
  });
  test('follows the active block, keeps keyboard focus, and dismisses before leaving', async ({
    page,
  }) => {
    const { editor } = await openFixture(
      page,
      '#### 小标题\n\n- [x] 复核\n\n> 签字\n\n~~~txt\nplain\n~~~',
    );
    const formats = page.getByRole('button', { name: /^(Block formats|段落格式)$/ });
    await placeCaret(editor.locator('h4'));
    await expect(formats).toContainText(/Heading 4|四级标题/);
    await formats.click();
    await expect(page.getByRole('menuitem', { name: /^(Heading 4|四级标题)$/ })).toHaveAttribute(
      'aria-current',
      'true',
    );
    await page.keyboard.press('Escape');
    await placeCaret(editor.locator('li p'));
    await expect(formats).toContainText(/Task list|任务列表/);
    await selectEnd(editor.locator('blockquote p'), '签字');
    await expect(formats).toContainText(/Quote|引用/);
    await expect(tools(page)).toBeVisible();
    await page.keyboard.press('Alt+F10');
    await expect(tools(page).getByRole('button', { name: bold })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(tools(page)).toBeHidden();
    await expect(editor).toBeFocused();
    expect(await page.evaluate(() => getSelection()?.toString())).toBe('签字');
    await selectEnd(editor.locator('pre code'), 'plain');
    await expect(tools(page)).toBeHidden();
    await expect(formats).toContainText(/Code block|代码块/);
  });
  test('stays inside a narrow editor without covering the text and hides when scrolled away', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 700 });
    const { editor } = await openFixture(page, '**正文示例**\n\n' + '后续段落\n\n'.repeat(32));
    const target = editor.locator('strong');
    await selectEnd(target, '正文示例');
    const group = tools(page);
    await expect(group).toBeVisible();
    const toolBox = await group.boundingBox();
    const selected = await target.boundingBox();
    if (!toolBox || !selected) throw new Error('Missing selection bounds');
    expect(toolBox.x).toBeGreaterThanOrEqual(0);
    expect(toolBox.x + toolBox.width).toBeLessThanOrEqual(375);
    expect(
      toolBox.y >= selected.y + selected.height || toolBox.y + toolBox.height <= selected.y,
    ).toBe(true);
    const scroll = page.locator('.visual-editor__scroll');
    await scroll.evaluate((el) => (el.scrollTop = el.scrollHeight));
    await expect(group).toBeHidden();
    await scroll.evaluate((el) => (el.scrollTop = 0));
    await expect(group).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(group).toBeHidden();
    await expect(editor).toBeFocused();
  });
});
