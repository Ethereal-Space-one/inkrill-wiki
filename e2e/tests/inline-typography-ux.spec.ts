import { randomUUID } from 'node:crypto';
import { type Page, expect, test } from '@playwright/test';
import { browserFetch, createPage, expectOk, pageByPathUrl } from '../helpers/api';
import { loginEditor, openLineMenu, placeCaret } from '../helpers/visualEditor';
import { toAppPath } from '../pages/appPath';

test.skip(
  process.env.E2E_INLINE_EDITING !== '1' || process.env.E2E_COLLABORATION !== '1',
  'Requires inline collaboration',
);

const editor = (page: Page) => page.locator('article .live-editor');
const tools = (page: Page) => page.getByTestId('live-selection-toolbar');
async function ready(page: Page) {
  await expect(editor(page)).toHaveAttribute('contenteditable', 'true');
  await expect(page.getByTestId('live-status')).toHaveAttribute('data-status', 'saved');
}
async function open(page: Page, content: string) {
  await loginEditor(page);
  const slug = 'inline-typography-' + randomUUID();
  await createPage(page, { title: slug, slug, content });
  await page.goto(toAppPath('/' + slug));
  await ready(page);
  return async () =>
    expectOk(await browserFetch<{ content: string }>(page, pageByPathUrl(slug)), 'read').content;
}

test('the selection bar combines underline, bold and centering through autosave, preview and reload', async ({
  page,
}) => {
  const read = await open(page, '## 本周计划\n\n今日书目\n\n下一段');
  const line = editor(page).locator('p').first();
  await placeCaret(line);
  await page.keyboard.press('Shift+ArrowLeft');
  await page.keyboard.press('Shift+ArrowLeft');
  const underline = tools(page).getByTestId('live-command-underline');
  await underline.click();
  await expect(line.locator('u')).toHaveText('书目');
  await expect(underline).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(line.locator('u')).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect(line.locator('u')).toHaveText('书目');
  await tools(page).getByTestId('live-command-bold').click();
  await tools(page).getByTestId('live-command-align').click();
  const align = page.getByTestId('live-align-menu');
  await expect(align.getByTestId('live-align-left')).toHaveAttribute('aria-current', 'true');
  await align.getByTestId('live-align-center').click();
  await expect(line).toHaveCSS('text-align', 'center');
  await expect(line.locator('strong u, u strong')).toHaveText('书目');
  await expect.poll(read).toContain('<!-- inkrill:align=center -->');
  await ready(page);
  const saved = await read();
  expect(saved).toContain('<u>');
  await page.keyboard.press('Escape');
  await page.getByTestId('toolbar-overflow-button').click();
  await page.getByTestId('live-preview-menu-item').click();
  const preview = page.getByTestId('live-preview');
  await expect(preview.locator('article p').first()).toHaveCSS('text-align', 'center');
  await expect(preview.locator('strong u, u strong')).toHaveText('书目');
  await expect(preview).not.toContainText('inkrill:align');
  await page.keyboard.press('Escape');
  await page.reload();
  await ready(page);
  await expect(line).toHaveCSS('text-align', 'center');
  await expect(line.locator('strong u, u strong')).toHaveText('书目');
  await expect(editor(page).locator('p').last()).toHaveText('下一段');
  expect(await read()).toBe(saved);
});

test('line menu aligns the intended heading in both tabs and restores legacy Markdown exactly', async ({
  page,
}) => {
  const original = '开场\n\n读书会\n---\n\n__重点__\n\n$$\nx^2\n$$\n\n- [x] 已读';
  const read = await open(page, original);
  const peer = await page.context().newPage();
  try {
    await peer.goto(page.url());
    await ready(peer);
    await placeCaret(editor(page).locator('p').first());
    const heading = editor(page).locator('h2');
    await (await openLineMenu(page, heading)).getByTestId('live-align-right').click();
    await expect(heading).toHaveCSS('text-align', 'right');
    await expect(editor(peer).locator('h2')).toHaveCSS('text-align', 'right');
    await expect.poll(read).toBe(original.replace('---', '---\n<!-- inkrill:align=right -->'));
    await page.reload();
    await ready(page);
    const menu = await openLineMenu(page, heading);
    await expect(menu.getByTestId('live-align-right')).toHaveAttribute('aria-current', 'true');
    await menu.getByTestId('live-align-left').click();
    await expect.poll(read).toBe(original);
    await expect(editor(peer).locator('h2')).not.toHaveCSS('text-align', 'right');
    await expect(editor(page).getByRole('checkbox')).toBeChecked();
    const task = await openLineMenu(page, editor(page).locator('li p'));
    await expect(task.getByTestId('live-align-right')).toHaveCount(0);
  } finally {
    await peer.close();
  }
});
