import { randomUUID } from 'node:crypto';
import { type Page, expect, test } from '@playwright/test';
import { browserFetch, createPage, expectOk, pageByPathUrl } from '../helpers/api';
import { loginEditor, placeCaret } from '../helpers/visualEditor';
import { toAppPath } from '../pages/appPath';

async function open(page: Page, content: string) {
  const slug = 'inline-blocks-' + randomUUID();
  await createPage(page, { slug, title: slug, content });
  const { id } = expectOk(await browserFetch<{ id: string }>(page, pageByPathUrl(slug)), 'read');
  const saved = async () =>
    expectOk(
      await browserFetch<{ page: { content: string } }>(
        page,
        '/api/pages/' + id + '/collaboration',
      ),
      'exact body',
    ).page.content;
  await page.goto(toAppPath('/' + slug));
  const editor = page.locator('article .live-editor');
  await expect(page.getByTestId('live-status')).toHaveAttribute('data-status', 'saved', {
    timeout: 12000,
  });
  await expect(editor).toHaveAttribute('contenteditable', 'true');
  return { editor, saved };
}

test.describe('inline block tools', () => {
  test.skip(
    process.env.E2E_INLINE_EDITING !== '1' || process.env.E2E_COLLABORATION !== '1',
    'Inline editing required',
  );
  test.beforeEach(async ({ page }) => {
    await loginEditor(page);
  });

  test('renders equations and diagrams, preserves their source and keeps code editable', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const markdown = [
      'Start',
      '$$\nE=mc^2\n$$',
      '~~~mermaid\nflowchart TD\nA --> B\n~~~',
      '~~~js\nlet x = 1;\n~~~',
      'End',
    ].join('\n\n');
    const { editor, saved } = await open(page, markdown);
    const diagram = editor.locator('[data-protected-kind="mermaid"]');
    await expect(diagram.getByTestId('live-block-preview').locator('svg').first()).toBeVisible({
      timeout: 15000,
    });
    await expect(editor.locator('.katex-display')).toBeVisible();
    await diagram.hover();
    await diagram.getByTestId('live-toggle-block').click();
    await expect(diagram.locator('.live-block-literal')).toBeVisible();
    await expect(diagram.locator('.live-block-literal')).toContainText('A --> B');
    expect(await saved()).toBe(markdown);
    const code = editor.locator('.live-code pre code');
    await placeCaret(code);
    await page.keyboard.insertText(' // note');
    await code.hover();
    await expect(editor.getByTestId('live-code-copy')).toBeVisible();
    // The visual writer normalizes a modified fence to backticks. The
    // adjacent protected Mermaid fence must still retain its original bytes.
    const expected = markdown.replace('~~~js\nlet x = 1;\n~~~', '```js\nlet x = 1; // note\n```');
    await expect.poll(saved).toBe(expected);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
  });

  test('jumps to the exact repeated formula in a CRLF document and applies only that correction', async ({
    page,
  }) => {
    const formula = '$$\r\nx=1\r\n$$';
    const markdown = ['First', formula, 'Second', formula, 'Last'].join('\r\n\r\n');
    const { editor, saved } = await open(page, markdown);
    const last = editor.locator('[data-protected-kind="math"]').last();
    await expect(editor.locator('.katex-display')).toHaveCount(2);
    await placeCaret(editor.locator(':scope > p').first());
    await page.keyboard.insertText(' note');
    await last.hover();
    await last.getByTestId('live-block-source').click();
    const source = page.getByTestId('live-source');
    await expect(source.locator('.cm-content')).toBeFocused();
    await page.keyboard.insertText('$$\nx=2\n$$');
    await expect(source.locator('.cm-content')).toContainText('x=2');
    page.once('dialog', (d) => d.accept());
    await page.getByTestId('live-source-apply').click();
    await expect(source).toBeHidden();
    const expected = ['First note', formula, 'Second', formula.replace('1', '2'), 'Last'].join(
      '\r\n\r\n',
    );
    await expect.poll(saved).toBe(expected);
    await page.reload();
    await expect(editor.locator('.katex-display')).toHaveCount(2);
    expect(await saved()).toBe(expected);
  });
});
