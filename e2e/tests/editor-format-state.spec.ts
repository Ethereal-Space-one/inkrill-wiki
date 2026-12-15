import { randomUUID } from 'node:crypto';
import { type Page, expect, test } from '@playwright/test';
import { createPage } from '../helpers/api';
import { loginEditor } from '../helpers/visualEditor';
import { toAppPath } from '../pages/appPath';

async function openSource(page: Page, content: string) {
  await loginEditor(page);
  const slug = 'format-state-' + randomUUID();
  await createPage(page, { title: 'Formatting state', slug, content });
  await page.goto(toAppPath('/e/' + slug));
  if (process.env.E2E_VISUAL_EDITOR === '1')
    await page.getByRole('tab', { name: 'Markdown', exact: true }).click();
  const editor = page.locator('.cm-content');
  await editor.focus();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('ArrowLeft');
  return editor;
}

const format = (page: Page, name: string) =>
  page.locator('.markdown-toolbar button[data-format="' + name + '"]');

test('Markdown toolbar distinguishes cursor, selected run, mixed selection and plain text', async ({
  page,
}) => {
  const prefix = '## 采购 **';
  const editor = await openSource(page, prefix + '核对**后');
  const bold = format(page, 'bold');
  const heading = format(page, 'heading2');
  await expect(heading).toHaveAttribute('aria-pressed', 'true');
  await expect(bold).toHaveAttribute('aria-pressed', 'false');
  for (let i = 0; i < prefix.length; i++) await page.keyboard.press('ArrowRight');
  await expect(bold).toHaveAttribute('aria-pressed', 'true');
  for (let i = 0; i < 2; i++) await page.keyboard.press('Shift+ArrowRight');
  await expect(bold).toHaveAttribute('aria-pressed', 'true');
  for (let i = 0; i < 3; i++) await page.keyboard.press('Shift+ArrowRight');
  await expect(bold).toHaveAttribute('aria-pressed', 'mixed');
  await expect(heading).toHaveAttribute('aria-pressed', 'true');
  await expect
    .poll(() => bold.evaluate((el) => getComputedStyle(el, '::after').borderBottomStyle))
    .toBe('dashed');
  await page.keyboard.press('ArrowRight');
  await expect(bold).toHaveAttribute('aria-pressed', 'false');
  await expect(editor).toHaveText(prefix + '核对**后');
  await expect(page.getByTestId('save-page-button')).toBeDisabled();
});

test('Markdown toolbar refreshes after formatting, undo, redo and moving the caret', async ({
  page,
}) => {
  const editor = await openSource(page, '复核');
  await page.keyboard.press('ControlOrMeta+a');
  const bold = format(page, 'bold');
  await bold.click();
  await expect(editor).toHaveText('**复核**');
  await expect(bold).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(editor).toHaveText('复核');
  await expect(bold).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect(editor).toHaveText('**复核**');
  await expect(bold).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('ArrowRight');
  await expect(bold).toHaveAttribute('aria-pressed', 'false');
});

test('Markdown toolbar distinguishes emphasis and highlights from literal code', async ({
  page,
}) => {
  const prefix = '=r=**';
  const label = '说明';
  const between = '**== ';
  const code = '`*文*==字==`';
  await openSource(page, prefix + label + between + code);
  for (let i = 0; i < prefix.length; i++) await page.keyboard.press('ArrowRight');
  await expect(format(page, 'highlight')).toHaveAttribute('aria-pressed', 'true');
  await expect(format(page, 'bold')).toHaveAttribute('aria-pressed', 'true');
  for (let i = 0; i < label.length + between.length + 2; i++)
    await page.keyboard.press('ArrowRight');
  await expect(format(page, 'inlineCode')).toHaveAttribute('aria-pressed', 'true');
  await expect(format(page, 'bold')).toHaveAttribute('aria-pressed', 'false');
  await expect(format(page, 'italic')).toHaveAttribute('aria-pressed', 'false');
  await expect(format(page, 'highlight')).toHaveAttribute('aria-pressed', 'false');
});

test('source selection stays legible when the system theme changes', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  const editor = await openSource(page, '合同附件');
  await page.keyboard.press('ControlOrMeta+a');
  const contrast = () =>
    editor.locator('.cm-line').evaluate((line) => {
      const style = getComputedStyle(line, '::selection');
      function luminance(rgb: string) {
        const [r, g, b] = (rgb.match(/[\d.]+/g) ?? []).map((part) => {
          const value = Number(part) / 255;
          return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      }
      return (luminance(style.backgroundColor) + 0.05) / (luminance(style.color) + 0.05);
    });
  await expect.poll(contrast).toBeGreaterThanOrEqual(4.5);
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect.poll(contrast).toBeLessThanOrEqual(1 / 4.5);
  await expect.poll(() => page.evaluate(() => getSelection()?.toString())).toBe('合同附件');
  await expect(page.getByTestId('save-page-button')).toBeDisabled();
});
