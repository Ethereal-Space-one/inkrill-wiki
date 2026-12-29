import { randomUUID } from 'node:crypto';
import { type Page, expect, test } from '@playwright/test';
import { browserFetch, createPage, expectOk, pageByPathUrl } from '../helpers/api';
import { inlineCommand } from '../helpers/inlineCommand';
import { loginEditor, placeCaret } from '../helpers/visualEditor';
import { toAppPath } from '../pages/appPath';

async function openDocument(page: Page, content: string) {
  const slug = 'inline-commands-' + randomUUID();
  await createPage(page, { slug, title: slug, content });
  await page.goto(toAppPath('/' + slug));
  const editor = page.locator('article.page-viewer__content .live-editor');
  await expect(editor).toHaveAttribute('contenteditable', 'true', { timeout: 15000 });
  const saved = async () => {
    await expect(page.getByTestId('live-status')).toHaveAttribute('data-status', 'saved', {
      timeout: 15000,
    });
    return expectOk(await browserFetch<{ content: string }>(page, pageByPathUrl(slug)), 'read page')
      .content;
  };
  async function run(action: string) {
    if (['addColumn', 'addRow', 'resetTableWidths'].includes(action)) {
      await page.getByTestId('live-command-table').click();
      await expect(page.getByTestId('live-table-menu')).toBeVisible();
      await page.getByTestId('live-command-' + action).click();
    } else {
      await inlineCommand(page, action);
    }
  }
  return { editor, saved, run };
}

test.describe('inline document commands', () => {
  test.skip(
    process.env.E2E_INLINE_EDITING !== '1' || process.env.E2E_COLLABORATION !== '1',
    'Enable inline editing and collaboration',
  );
  test.beforeEach(async ({ page }) => {
    await loginEditor(page);
  });

  test('formats blocks, checks a task and reverses the change on a narrow screen', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    const { editor, run, saved } = await openDocument(page, '计划\n\n检查记录');
    await placeCaret(editor.locator('p').first());
    await run('heading2');
    await expect(editor.locator('h2')).toHaveText('计划');
    await expect(editor).toBeFocused();
    await placeCaret(editor.locator('p').last());
    await run('taskList');
    const task = editor.getByRole('checkbox');
    await task.check();
    await run('undo');
    await expect(task).not.toBeChecked();
    await run('redo');
    await expect(task).toBeChecked();
    expect(await saved()).toContain('## 计划\n\n- [x] 检查记录');
    await page.reload();
    await expect(task).toBeChecked();
  });

  test('uses the selected label for a link and restores the editor focus', async ({ page }) => {
    const { editor, run, saved } = await openDocument(page, '链接示例');
    await placeCaret(editor.locator('p'));
    await page.keyboard.press('Shift+ArrowLeft');
    await page.keyboard.press('Shift+ArrowLeft');
    await expect.poll(() => page.evaluate(() => getSelection()?.toString())).toBe('示例');
    await run('link');
    await expect(page.locator('#link-text')).toHaveValue('示例');
    await page.locator('#link-url').fill('https://example.org/');
    await page.locator('#link-url').press('Enter');
    await expect(editor).toBeFocused();
    await expect(editor.locator('[data-visual-link]')).toHaveText('示例');
    expect(await saved()).toContain('链接[示例](https://example.org/)');
    await page.keyboard.press('ArrowRight');
    await editor.locator('[data-inline-link]').click();
    const link = page.getByTestId('live-link-tools').getByRole('link');
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute('href', 'https://example.org/');
    await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    await page.keyboard.press('Escape');
    await expect(link).toBeHidden();
  });

  test('converts a marked heading to a list in one step and restores it with one undo', async ({
    page,
  }) => {
    const original = '## **自由讨论**\n\n后文';
    const { editor, run, saved } = await openDocument(page, original);
    await placeCaret(editor.locator('h2'));
    await run('bulletList');
    await expect(editor.locator('li strong')).toHaveText('自由讨论');
    await run('undo');
    await expect(editor.locator('h2 strong')).toHaveText('自由讨论');
    await expect.poll(saved).toBe(original);
    await run('redo');
    await expect.poll(saved).toMatch(/^[-+*] \*\*自由讨论\*\*\n\n后文$/);
    await page.reload();
    await expect(editor.locator('li strong')).toHaveText('自由讨论');
    await placeCaret(editor.locator('li p'));
    await run('heading2');
    await expect(editor.locator('h2 strong')).toHaveText('自由讨论');
    await expect.poll(saved).toBe(original);
  });

  test.describe('touch media', () => {
    test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
    test('keeps the selection visible across formatting, insert and table tools', async ({
      page,
    }) => {
      const content = '本周复核事项\n\n|名称|备注|\n|---|---|\n|茶叶|核对|';
      const { editor, saved } = await openDocument(page, content);
      const trigger = page.getByTestId('live-commands');
      const toolbar = page.getByTestId('live-selection-toolbar');
      await expect(toolbar).toBeHidden();
      const selection = () => page.evaluate(() => getSelection()?.toString());
      const paragraph = editor.locator(':scope > p').first();
      const cell = editor.locator('td p').last();
      for (const target of [paragraph, cell]) {
        await placeCaret(target);
        await page.keyboard.press('Shift+ArrowLeft');
        await page.keyboard.press('Shift+ArrowLeft');
        const label = target === cell ? '核对' : '事项';
        await expect.poll(selection).toBe(label);
        await expect(toolbar).toHaveRole('toolbar');
        await expect(toolbar.getByTestId('live-command-bold')).toBeVisible();
        const table = toolbar.getByTestId('live-command-table');
        const directTable = target === cell && (await table.isVisible());
        await (directTable ? table : trigger).tap();
        const menu = page.getByTestId(directTable ? 'live-table-menu' : 'live-command-menu');
        if (target === cell) {
          await expect(page.getByTestId('live-table-target')).toHaveText('Row 2 · Column 2');
          await expect(page.getByTestId('live-command-addColumn')).toBeEnabled();
        } else {
          await expect(page.getByTestId('live-command-bold')).toHaveCount(1);
          await expect(menu.getByTestId('live-command-link')).toHaveCount(0);
          await expect(page.getByTestId('live-command-files')).toBeVisible();
          await expect(page.getByTestId('live-command-attachment')).toBeEnabled();
          await expect(page.getByTestId('live-command-deleteTable')).toHaveCount(0);
        }
        await expect(menu).toBeInViewport({ ratio: 0.99 });
        await expect
          .poll(async () => {
            const area = (await menu.boundingBox())!;
            const text = (await target.boundingBox())!;
            return area.y >= text.y + text.height || area.y + area.height <= text.y;
          })
          .toBe(true);
        await page.keyboard.press('Escape');
        await expect(editor).toBeFocused();
        await expect.poll(selection).toBe(label);
      }
      expect(await saved()).toBe(content);
    });

    test('reveals a bare link and previews an inline image without changing Markdown', async ({
      page,
    }) => {
      await page.route('**/assets/inline-fixture.svg*', (route) =>
        route.fulfill({
          contentType: 'image/svg+xml',
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="48"><rect width="64" height="48" fill="green"/></svg>',
        }),
      );
      const content = '网址 https://example.org/docs\n\n![封面](/assets/inline-fixture.svg)';
      const { editor, saved } = await openDocument(page, content);
      await editor.locator('[data-inline-link]').tap();
      const link = page.getByTestId('live-link-tools').getByRole('link');
      await expect(link).toBeVisible();
      await expect(link).toHaveAttribute('href', 'https://example.org/docs');
      const bounds = await page.getByTestId('live-link-tools').boundingBox();
      expect(bounds!.x).toBeGreaterThanOrEqual(0);
      expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(390);
      await page.getByTestId('live-link-close').tap();
      await expect(link).toBeHidden();
      await editor.locator('[data-inline-link]').tap();
      await expect(link).toBeVisible();
      const paragraph = editor.locator('p').first();
      const width = await paragraph.evaluate((el) => el.clientWidth);
      await paragraph.tap({ position: { x: width - 4, y: 8 } });
      await expect(link).toBeHidden();
      const image = editor.getByAltText('封面');
      await expect(image).toBeVisible();
      await expect
        .poll(() => image.evaluate((el) => (el as HTMLImageElement).naturalWidth))
        .toBe(64);
      await image.tap();
      await expect(page.getByRole('dialog').getByAltText('封面')).toBeVisible();
      expect(await saved()).toContain(content);
    });
  });

  test('resizes existing columns without rewriting their Markdown, then undoes, reopens and resets', async ({
    page,
  }) => {
    const table = '|名称 |  数量 |备注|\n|:---|---:|---|\n| __茶__ | 48 |A\\|B|';
    const original = table + '\n\n尾注';
    const { editor, run, saved } = await openDocument(page, original);
    const header = editor.locator('th').first();
    const widths = () =>
      editor
        .locator('col')
        .evaluateAll((cols) =>
          cols.map((col) => Number.parseInt((col as HTMLElement).style.width, 10) || 0),
        );
    await placeCaret(header.locator('p'));
    const before = await header.boundingBox();
    if (!before) throw new Error('Expected a visible table header');
    const x = before.x + before.width - 2;
    const y = before.y + before.height / 2;
    await page.mouse.move(x, y);
    await expect(header.locator('.column-resize-handle')).toBeVisible();
    await page.mouse.down();
    await page.mouse.move(x + 80, y, { steps: 8 });
    await page.mouse.up();
    await expect.poll(async () => (await widths())[0]).toBeGreaterThan(before.width + 65);
    const changed = await widths();
    const resized = table + '\n<!-- leafwiki:table-widths=' + changed.join(',') + ' -->\n\n尾注';
    await expect.poll(saved).toBe(resized);
    await run('undo');
    await expect.poll(saved).toBe(original);
    await run('redo');
    await expect.poll(saved).toBe(resized);
    await page.reload();
    await expect.poll(widths).toEqual(changed);
    await placeCaret(header.locator('p'));
    await run('resetTableWidths');
    await expect.poll(widths).toEqual([0, 0, 0]);
    await expect.poll(saved).toBe(original);
  });

  test('cancels table placement, inserts above on request and undoes without losing text', async ({
    page,
  }) => {
    const original = '## 标题\n\n保留整段正文';
    const { editor, run, saved } = await openDocument(page, original);
    await placeCaret(editor.locator('p'), 3);
    await page.keyboard.press('Shift+ArrowLeft');
    await run('table');
    const above = page.locator('input[type="radio"][value="above"]');
    await above.check();
    await page.keyboard.press('Escape');
    await expect(editor).toBeFocused();
    await expect(editor.locator('table')).toHaveCount(0);
    expect(await saved()).toBe(original);
    await run('table');
    await expect(above).not.toBeChecked();
    await above.check();
    await page.locator('button[data-size="2-2"]').click();
    await expect.poll(saved).toMatch(/^## 标题\n\n\|[\s\S]+\|\n\n保留整段正文$/);
    await run('undo');
    await expect(editor.locator('table')).toHaveCount(0);
    await expect.poll(saved).toBe(original);
  });

  test('inserts a table, types into a new column, moves with Tab and adds a row', async ({
    page,
  }) => {
    const { editor, run, saved } = await openDocument(page, '表前说明');
    await placeCaret(editor.locator('p'));
    await run('table');
    await expect(page.locator('input[type="radio"][value="below"]')).toBeChecked();
    await page.locator('button[data-size="2-2"]').click();
    await expect(editor).toBeFocused();
    await page.keyboard.insertText('名称');
    await page.keyboard.press('Tab');
    await page.keyboard.insertText('数量');
    await run('addColumn');
    await expect(editor.locator('th')).toHaveCount(3);
    await expect(editor).toBeFocused();
    await page.keyboard.insertText('备注');
    await page.keyboard.press('Tab');
    await run('addRow');
    await expect(editor.locator('tr')).toHaveCount(3);
    await expect(editor).toBeFocused();
    await page.keyboard.insertText('茶');
    await expect(editor.locator('tr').last().locator('td').first()).toHaveText('茶');
    const markdown = await saved();
    expect(markdown).toMatch(/名称.*数量.*备注/);
    expect(markdown).toContain('茶');
    expect(markdown).toMatch(/^表前说明\n\n\|/);
    await page.reload();
    await expect(editor.locator('tr')).toHaveCount(3);
    await expect(editor.locator('th').last()).toHaveText('备注');
  });
});
