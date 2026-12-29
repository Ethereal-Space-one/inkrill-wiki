import { randomUUID } from 'node:crypto';
import { type Page, expect, test } from '@playwright/test';
import { browserFetch, createPage, expectOk, pageByPathUrl } from '../helpers/api';
import { inlineCommand, openInlineMenu } from '../helpers/inlineCommand';
import { loginEditor, openLineMenu, placeCaret } from '../helpers/visualEditor';
import { toAppPath } from '../pages/appPath';

test.skip(
  process.env.E2E_INLINE_EDITING !== '1' || process.env.E2E_COLLABORATION !== '1',
  'Enable inline editing and collaboration',
);
test.use({ viewport: { width: 1716, height: 960 } });

const task = 'Before\n\n- [x] Review\n\n  Notes\n\nAfter';
const quoted = task.replace('Notes', '> Notes');
const lists = ['bulletList', 'orderedList', 'taskList'];

async function openDocument(page: Page, content: string) {
  await loginEditor(page);
  const slug = 'inline-list-' + randomUUID();
  await createPage(page, { slug, title: slug, content });
  await page.goto(toAppPath('/' + slug));
  const editor = page.locator('article .live-editor');
  const ready = async () => {
    await expect(editor).toHaveAttribute('contenteditable', 'true');
    await expect(page.getByTestId('live-status')).toHaveAttribute('data-status', 'saved');
  };
  await ready();
  const read = async () =>
    expectOk(await browserFetch<{ content: string }>(page, pageByPathUrl(slug)), 'read').content;
  const saved = async (expected: string) => {
    await expect.poll(read, { timeout: 12000 }).toBe(expected);
    await ready();
  };
  const reopen = async () => {
    await page.reload();
    await ready();
  };
  const version = async () =>
    expectOk(await browserFetch<{ version: string }>(page, pageByPathUrl(slug)), 'read version')
      .version;
  return { editor, saved, reopen, version };
}

test('a continuation and its quote cannot change the parent task from either menu', async ({
  page,
}) => {
  const { editor, saved, reopen } = await openDocument(page, task);
  const notes = editor.locator('li p').filter({ hasText: 'Notes' });
  const protectedTask = async () => {
    await expect(editor.getByRole('checkbox')).toBeChecked();
    await placeCaret(notes);
    const commands = await openInlineMenu(page);
    for (const name of lists) {
      await expect(commands.getByTestId('live-command-' + name)).toBeDisabled();
    }
    await page.keyboard.press('Escape');
    await expect(commands).toBeHidden();
    const menu = await openLineMenu(page, notes);
    for (const name of lists) {
      await expect(menu.getByTestId('visual-line-format-' + name)).toBeDisabled();
    }
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
  };
  await protectedTask();
  await placeCaret(notes);
  await inlineCommand(page, 'quote');
  await expect(editor.locator('li blockquote p')).toHaveText('Notes');
  await saved(quoted);
  await reopen();
  await protectedTask();
  await saved(quoted);
});

test('a parent can change list type without detaching its checked child', async ({ page }) => {
  const content = 'Before\n\n- Parent\n  - [x] Child\n\nAfter';
  const numbered = 'Before\n\n1. Parent\n   - [x] Child\n\nAfter';
  const { editor, saved, reopen } = await openDocument(page, content);
  const parent = editor.locator('li p').filter({ hasText: 'Parent' });
  const child = editor.locator('li li');
  await placeCaret(parent);
  const commands = await openInlineMenu(page);
  await expect(commands.getByTestId('live-command-quote')).toBeDisabled();
  await expect(commands.getByTestId('live-command-heading2')).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(commands).toBeHidden();
  const menu = await openLineMenu(page, parent);
  for (const name of ['paragraph', 'quote', 'heading2', 'codeBlock']) {
    await expect(menu.getByTestId('visual-line-format-' + name)).toBeDisabled();
  }
  await menu.getByTestId('visual-line-format-orderedList').click();
  await expect(editor.locator('ol li ul li p')).toHaveText('Child');
  await saved(numbered);
  await inlineCommand(page, 'undo');
  await saved(content);
  await inlineCommand(page, 'redo');
  await saved(numbered);
  await reopen();
  await expect(child.getByRole('checkbox')).toBeChecked();
  await placeCaret(parent);
  await inlineCommand(page, 'taskList');
  await saved(content.replace('- Parent', '- [ ] Parent'));
  await expect(child.getByRole('checkbox')).toBeChecked();
  await placeCaret(parent);
  await inlineCommand(page, 'bulletList');
  await saved(content);
  await reopen();
  await expect(child.getByRole('checkbox')).toBeChecked();
});

test('exit a quote inside a task with Quote or Paragraph, including after reopening', async ({
  page,
}) => {
  const { editor, saved, reopen } = await openDocument(page, quoted);
  const quote = editor.locator('li blockquote p');
  const menu = await openLineMenu(page, quote);
  const removeQuote = menu.getByTestId('visual-line-format-quote');
  await expect(removeQuote).toBeEnabled();
  await expect(removeQuote).toHaveAccessibleName(/^Remove quote$/i);
  await removeQuote.click();
  await expect(quote).toHaveCount(0);
  await saved(task);
  await inlineCommand(page, 'undo');
  await saved(quoted);
  await inlineCommand(page, 'redo');
  await saved(task);
  await inlineCommand(page, 'undo');
  await saved(quoted);
  await page.setViewportSize({ width: 390, height: 844 });
  await reopen();
  await placeCaret(quote);
  await inlineCommand(page, 'paragraph');
  await saved(task);
  await reopen();
  await expect(quote).toHaveCount(0);
  await expect(editor.locator('li p')).toHaveText(['Review', 'Notes']);
  await expect(editor.getByRole('checkbox')).toBeChecked();
});

test('exiting a quote at the start of an imported row keeps its child and one undo restores the source', async ({
  page,
}) => {
  const source = '- > Review\n  - [x] Child';
  const { editor, saved, reopen } = await openDocument(page, source);
  const quote = editor.locator('blockquote p');
  await placeCaret(quote);
  await inlineCommand(page, 'paragraph');
  await saved('- Review\n  - [x] Child');
  await expect(editor.locator('li li').getByRole('checkbox')).toBeChecked();
  await inlineCommand(page, 'undo');
  await saved(source);
  await reopen();
  await expect(quote).toHaveText('Review');
  await expect(editor.locator('li li').getByRole('checkbox')).toBeChecked();
});

test('removing a middle quote in a compact task preserves both neighboring quotes on reload', async ({
  page,
}) => {
  const source = '- [x] Review\n  > First\n  >\n  > Notes\n  >\n  > Last';
  const { editor, saved, reopen } = await openDocument(page, source);
  await placeCaret(editor.locator('blockquote p').filter({ hasText: 'Notes' }));
  await inlineCommand(page, 'quote');
  await saved('- [x] Review\n  > First\n\n  Notes\n  > Last');
  await reopen();
  await expect(editor.locator('blockquote p')).toHaveText(['First', 'Last']);
  await expect(editor.locator('li p')).toHaveText(['Review', 'First', 'Notes', 'Last']);
  await expect(editor.getByRole('checkbox')).toBeChecked();
});

test('typing keys leave the task owner and children intact outside explicit indent operations', async ({
  page,
}) => {
  const source = '- Before\n- [x] Review\n\n  Notes\n\n  - [ ] Child\n- After';
  const { editor, saved, reopen } = await openDocument(page, source);
  const lead = editor.locator('p').filter({ hasText: 'Review' });
  const notes = editor.locator('p').filter({ hasText: 'Notes' });
  await placeCaret(notes);
  await page.keyboard.press('Tab');
  await expect(editor.locator(':scope > ul > li')).toHaveCount(3);
  await placeCaret(lead, 0);
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Backspace');
  await expect(editor.locator('li li')).toHaveText('Child');
  await expect(editor.getByRole('checkbox').first()).toBeChecked();
  await saved(source);
  await reopen();
  await expect(editor.locator('li li')).toHaveText('Child');
  await expect(editor.locator(':scope > ul > li')).toHaveCount(3);
});

test('a range crossing a list boundary cannot convert just the prose, in either direction', async ({
  page,
}) => {
  const original = '段落文字\n\n- 列表文字';
  const { editor, saved, version } = await openDocument(page, original);
  const before = await version();
  for (const reverse of [false, true]) {
    const first = editor.locator('p').first();
    const last = editor.locator('li p');
    await placeCaret(reverse ? last : first, reverse ? 'end' : 0);
    await page.keyboard.press(reverse ? 'Shift+ArrowUp' : 'Shift+ArrowDown');
    await page.keyboard.press(reverse ? 'Shift+Home' : 'Shift+End');
    const text = () => page.evaluate(() => getSelection()?.toString());
    await expect.poll(text).toMatch(/段落文字[\s\S]*列表文字/);
    const selected = await text();
    const menu = await openInlineMenu(page);
    await expect(menu).toContainText('This selection includes different structures.');
    for (const action of ['paragraph', 'heading2', 'orderedList', 'quote', 'codeBlock']) {
      await expect(menu.getByTestId('live-command-' + action)).toBeDisabled();
    }
    await page.keyboard.press('Escape');
    await expect(editor).toBeFocused();
    await expect.poll(text).toBe(selected);
    await expect(editor.locator('pre,blockquote,ol,h2')).toHaveCount(0);
    await saved(original);
    expect(await version()).toBe(before);
  }
});

test('toggling a task on a numbered row only removes its checkbox and undo restores the check', async ({
  page,
}) => {
  const original = '4. [x] First\n5. [x] Current\n6. [ ] Next';
  const { editor, saved, reopen } = await openDocument(page, original);
  const current = editor.locator('li p').filter({ hasText: 'Current' });
  const menu = await openLineMenu(page, current);
  const task = menu.getByTestId('visual-line-format-taskList');
  await expect(task).toHaveAttribute('aria-current', 'true');
  await expect(menu.getByTestId('visual-line-format-orderedList')).toHaveAttribute(
    'aria-current',
    'true',
  );
  await task.click();
  await saved('4. [x] First\n5. Current\n6. [ ] Next');
  await expect(editor.locator('ol>li')).toHaveCount(3);
  await expect(editor.getByRole('checkbox')).toHaveCount(2);
  await inlineCommand(page, 'undo');
  await saved(original);
  await reopen();
  await expect(editor.getByRole('checkbox').nth(1)).toBeChecked();
  await expect(editor.getByRole('checkbox').last()).not.toBeChecked();
});

test('changing the list marker preserves completion and undo restores the starting number', async ({
  page,
}) => {
  const original = '4. [x] Current';
  const { editor, saved, reopen } = await openDocument(page, original);
  const row = editor.locator('li p');
  await placeCaret(row);
  await inlineCommand(page, 'orderedList');
  await saved('- [x] Current');
  await expect(editor.getByRole('checkbox')).toBeChecked();
  const menu = await openLineMenu(page, row);
  for (const action of ['quote', 'codeBlock', 'heading2', 'bulletList']) {
    await expect(menu.getByTestId('visual-line-format-' + action)).toBeDisabled();
  }
  await menu.getByTestId('visual-line-format-orderedList').click();
  await saved(original);
  await inlineCommand(page, 'undo');
  await saved('- [x] Current');
  await inlineCommand(page, 'undo');
  await saved(original);
  await reopen();
  await expect(editor.getByRole('checkbox')).toBeChecked();
});
