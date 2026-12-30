import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { browserFetch, createPage, expectOk, pageByPathUrl } from '../helpers/api';
import { loginEditor, openLineMenu, placeCaret } from '../helpers/visualEditor';
import { toAppPath } from '../pages/appPath';

test.skip(
  process.env.E2E_INLINE_EDITING !== '1' || process.env.E2E_COLLABORATION !== '1',
  'Enable inline editing and collaboration',
);
const examples = {
  paragraph: '本周书目',
  bulletList: '- 本周书目',
  orderedList: '1. 本周书目',
  taskList: '- [ ] 本周书目',
  quote: '> 本周书目',
  codeBlock: '```\n本周书目\n```',
};
const formats = Object.keys(examples) as (keyof typeof examples)[];
const body = (key: keyof typeof examples) => '开场\n\n' + examples[key] + '\n\n尾声';

for (const from of formats) {
  test(
    'line menu round trips from ' + from + ' without changing adjacent paragraphs',
    async ({ page }) => {
      await loginEditor(page);
      const slug = 'line-roundtrip-' + randomUUID();
      await createPage(page, { title: slug, slug, content: body(from) });
      await page.goto(toAppPath('/' + slug));
      const editor = page.locator('article .live-editor');
      const line = editor.locator('p,pre').filter({ hasText: '本周书目' });
      const read = async () =>
        expectOk(await browserFetch<{ content: string }>(page, pageByPathUrl(slug)), 'read')
          .content;
      const ready = async () => {
        await expect(editor).toHaveAttribute('contenteditable', 'true');
        await expect(page.getByTestId('live-status')).toHaveAttribute('data-status', 'saved');
      };
      await ready();
      for (const to of formats) {
        if (from === 'paragraph' && to === from) continue;
        await test.step(from + ' → ' + to, async () => {
          const menu = await openLineMenu(page, line);
          await expect(menu.getByTestId('visual-line-format-' + from)).toHaveAttribute(
            'aria-current',
            'true',
          );
          const choice = menu.getByTestId('visual-line-format-' + to);
          await expect(choice).toBeEnabled();
          await choice.click();
          await expect(menu).toBeHidden();
          await expect(editor).toBeFocused();
          const expected = to === from ? 'paragraph' : to;
          await page.keyboard.press('ControlOrMeta+s');
          await expect.poll(read).toBe(body(expected));
          await ready();
          await page.keyboard.press('ControlOrMeta+z');
          await page.keyboard.press('ControlOrMeta+s');
          await expect.poll(read).toBe(body(from));
          await ready();
        });
      }
      await page.reload();
      await ready();
      await expect(line).toHaveCount(1);
      const menu = await openLineMenu(page, line);
      await expect(menu.getByTestId('visual-line-format-' + from)).toHaveAttribute(
        'aria-current',
        'true',
      );
      await page.keyboard.press('Escape');
      expect(await read()).toBe(body(from));
    },
  );
}

test('inserting from a different task line never changes the number or completion of tasks', async ({
  page,
}) => {
  await loginEditor(page);
  const slug = 'line-asset-' + randomUUID();
  const content = '原光标\n\n- [x] 读书\n  - [ ] 子项\n\n后文';
  await createPage(page, { title: slug, slug, content });
  await page.goto(toAppPath('/' + slug));
  const doc = page.locator('article .live-editor');
  await expect(doc).toHaveAttribute('contenteditable', 'true');
  const read = async () =>
    expectOk(await browserFetch<{ content: string }>(page, pageByPathUrl(slug)), 'read').content;
  const parent = doc.locator('li p').filter({ hasText: '读书' });
  const verify = async () => {
    await expect(doc.locator('li')).toHaveCount(2);
    await expect(doc.getByRole('checkbox').first()).toBeChecked();
    await expect(doc.getByRole('checkbox').last()).not.toBeChecked();
    await expect(doc.locator('li li p')).toHaveText('子项');
    await expect(doc.locator(':scope > p').first()).toHaveText('原光标');
  };
  const file = page.getByTestId('asset-item').getByTestId('asset-insert-default-button');
  await doc.locator(':scope > p').first().click();
  await (await openLineMenu(page, parent)).getByTestId('live-command-files').click();
  await page
    .getByRole('dialog')
    .locator('input[type=file]')
    .setInputFiles({
      name: 'notes.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('reading'),
    });
  await expect(file).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();
  expect(await read()).toBe(content);
  await doc.locator(':scope > p').first().click();
  await (await openLineMenu(page, parent)).getByTestId('live-command-files').click();
  await file.click();
  const attachment = doc.locator('li [data-inline-link]');
  await expect(attachment).toHaveText('notes.txt');
  await verify();
  await expect.poll(read).toContain('  [notes.txt](');
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(read).toBe(content);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect.poll(read).toContain('  [notes.txt](');
  await page.reload();
  await expect(attachment).toHaveText('notes.txt');
  await verify();
});

test('table links, typing tools and keyboard access never compete for the same focus', async ({
  page,
}) => {
  await loginEditor(page);
  const slug = 'line-table-' + randomUUID();
  const content = '|书名|资料|\n|---|---|\n|甲|[资料](https://example.org)|';
  await createPage(page, { title: slug, slug, content });
  await page.goto(toAppPath('/' + slug));
  const doc = page.locator('article .live-editor');
  await expect(doc).toHaveAttribute('contenteditable', 'true');
  const panel = page.getByTestId('live-selection-toolbar');
  await doc.locator('td p').first().click();
  await expect(panel.getByTestId('live-command-table')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await page.keyboard.press('Alt+F10');
  await expect(
    page.getByTestId('live-command-menu').getByTestId('live-command-addColumn'),
  ).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(doc).toBeFocused();
  await doc.locator('[data-inline-link]').click();
  await expect(page.getByTestId('live-link-tools')).toBeVisible();
  await expect(panel).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('live-link-tools')).toBeHidden();
  await expect(panel.getByTestId('live-command-table')).toBeVisible();
  expect(
    expectOk(await browserFetch<{ content: string }>(page, pageByPathUrl(slug)), 'read').content,
  ).toBe(content);
});

test('a divider and a protected diagram never offer to insert files at a previous caret', async ({
  page,
}) => {
  await loginEditor(page);
  const slug = 'line-protected-' + randomUUID();
  const content = '第一段\n\n---\n\n~~~mermaid\nflowchart TD\nA --> B\n~~~\n\n尾声';
  await createPage(page, { title: slug, slug, content });
  await page.goto(toAppPath('/' + slug));
  const doc = page.locator('article .live-editor');
  await expect(doc).toHaveAttribute('contenteditable', 'true');
  for (const row of [doc.locator('hr'), doc.locator('[data-protected-kind="mermaid"]')]) {
    await placeCaret(doc.locator('p').first());
    const menu = await openLineMenu(page, row);
    await expect(menu.getByTestId('visual-line-insert-below')).toBeEnabled();
    await expect(menu.getByTestId('live-command-files')).toHaveCount(0);
    await expect(menu.getByTestId('visual-line-insert-image')).toHaveCount(0);
    await expect(menu.getByTestId('visual-line-insert-attachment')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
  }
  expect(
    expectOk(await browserFetch<{ content: string }>(page, pageByPathUrl(slug)), 'read').content,
  ).toBe(content);
});

test('all six heading buttons can be applied and cancelled, and a new line is added at the target', async ({
  page,
}) => {
  await loginEditor(page);
  const slug = 'line-headings-' + randomUUID();
  const original = '开场\n\n书目\n\n尾声';
  await createPage(page, { title: slug, slug, content: original });
  await page.goto(toAppPath('/' + slug));
  const doc = page.locator('article .live-editor');
  await expect(doc).toHaveAttribute('contenteditable', 'true');
  const read = async () =>
    expectOk(await browserFetch<{ content: string }>(page, pageByPathUrl(slug)), 'read').content;
  const line = doc.locator('p,h1,h2,h3,h4,h5,h6').filter({ hasText: '书目' });
  for (let level = 1; level <= 6; level++) {
    const id = 'visual-line-format-heading' + level;
    await (await openLineMenu(page, line)).getByTestId(id).click();
    await expect(doc.locator('h' + level)).toHaveText('书目');
    await page.keyboard.press('ControlOrMeta+s');
    await expect.poll(read).toBe(original.replace('书目', '#'.repeat(level) + ' 书目'));
    await page.reload();
    await expect(doc).toHaveAttribute('contenteditable', 'true');
    const current = (await openLineMenu(page, line)).getByTestId(id);
    await expect(current).toHaveAttribute('aria-current', 'true');
    await current.click();
    await page.keyboard.press('ControlOrMeta+s');
    await expect.poll(read).toBe(original);
  }
  await placeCaret(doc.locator('p').last());
  await (await openLineMenu(page, line)).getByTestId('visual-line-insert-below').click();
  await expect(doc).toBeFocused();
  await page.keyboard.insertText('补充');
  await page.keyboard.press('ControlOrMeta+s');
  await expect.poll(read).toBe('开场\n\n书目\n\n补充\n\n尾声');
});

test('typing styles and the last chosen colour apply to the line that opened the menu', async ({
  page,
}) => {
  await loginEditor(page);
  const slug = 'line-styles-' + randomUUID();
  const actions = [
    ['bold', 'strong'],
    ['italic', 'em'],
    ['strikethrough', 's,del'],
    ['inlineCode', 'code'],
    ['color', '[data-visual-text-color="#245acc"]'],
    ['applyColor', '[data-visual-text-color="#245acc"]'],
  ];
  const content = ['开场', ...actions.map(([action]) => action)].join('\n\n');
  await createPage(page, { title: slug, slug, content });
  await page.goto(toAppPath('/' + slug));
  const doc = page.locator('article .live-editor');
  await expect(doc).toHaveAttribute('contenteditable', 'true');
  for (const [i, [action, selector]] of actions.entries()) {
    await placeCaret(doc.locator('p').first());
    const line = doc.locator('p').nth(i + 1);
    await (await openLineMenu(page, line)).getByTestId('live-command-' + action).click();
    if (action === 'color') {
      const dialog = page.getByRole('dialog', { name: /^(Text color|字体颜色)$/ });
      await dialog.getByRole('radio', { name: /^(Blue|蓝色)$/ }).check();
      await dialog.getByRole('button', { name: /^(Apply|应用)$/ }).click();
    }
    await expect(doc).toBeFocused();
    await page.keyboard.insertText('新字');
    await expect(line.locator(selector)).toHaveText('新字');
  }
  await page.keyboard.press('ControlOrMeta+s');
  await expect(page.getByTestId('live-status')).toHaveAttribute('data-status', 'saved');
  await page.reload();
  await expect(doc).toHaveAttribute('contenteditable', 'true');
  await expect(doc.locator('p').first()).toHaveText('开场');
  for (const [i, [, selector]] of actions.entries())
    await expect(
      doc
        .locator('p')
        .nth(i + 1)
        .locator(selector),
    ).toHaveText('新字');
});
