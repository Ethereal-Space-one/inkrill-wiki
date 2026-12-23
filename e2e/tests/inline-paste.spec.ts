import { randomUUID } from 'node:crypto';
import { type Locator, type Page, expect, test } from '@playwright/test';
import { browserFetch, createPage, expectOk, pageByPathUrl } from '../helpers/api';
import { loginEditor, placeCaret } from '../helpers/visualEditor';
import { toAppPath } from '../pages/appPath';

const saved = (page: Page) =>
  expect(page.getByTestId('live-status')).toHaveAttribute('data-status', 'saved', {
    timeout: 12000,
  });

async function documentForPaste(page: Page, content = '保留') {
  const slug = 'inline-paste-' + randomUUID();
  await createPage(page, { slug, title: slug, content });
  await page.goto(toAppPath('/' + slug));
  await saved(page);
  const editor = page.locator('article.page-viewer__content .live-editor');
  await expect(editor).toHaveAttribute('contenteditable', 'true');
  const source = async () =>
    expectOk(
      await browserFetch<{ content: string }>(page, pageByPathUrl(slug)),
      'read pasted content',
    ).content;
  return { editor, source };
}

// Dispatch through the real editing surface without touching the OS clipboard.
async function paste(editor: Locator, text: string, html = '', literal = false) {
  await expect(editor).toBeFocused();
  await editor.evaluate(
    (root, data) => {
      const clipboard = new DataTransfer();
      clipboard.setData('text/plain', data.text);
      if (data.html) clipboard.setData('text/html', data.html);
      if (data.literal)
        root.dispatchEvent(
          new KeyboardEvent('keydown', {
            bubbles: true,
            cancelable: true,
            key: 'V',
            code: 'KeyV',
            shiftKey: true,
            ctrlKey: true,
          }),
        );
      const event = new ClipboardEvent('paste', { bubbles: true, cancelable: true });
      Object.defineProperty(event, 'clipboardData', { value: clipboard });
      root.dispatchEvent(event);
    },
    { text, html, literal },
  );
}

async function action(page: Page, command: 'undo' | 'redo' | 'pastePlain') {
  await page.getByTestId('live-commands').click();
  await page.getByTestId('live-command-' + command).click();
}

test.describe('smart paste on a live document', () => {
  test.skip(
    process.env.E2E_INLINE_EDITING !== '1' || process.env.E2E_COLLABORATION !== '1',
    'Enable inline editing and collaboration',
  );
  test.beforeEach(async ({ page }) => {
    await loginEditor(page);
  });

  test('Markdown becomes editable blocks, with one undo and durable redo after saving', async ({
    page,
  }) => {
    const { editor, source } = await documentForPaste(page);
    await placeCaret(editor.locator('p'));
    const markdown = [
      '## 项目笔记',
      '**粗体** 和 *斜体*，见 [手册](https://example.org/guide)',
      '- [x] 完成\n- [ ] 待办',
      '| 项目 | 价格 |\n| --- | --- |\n| A\\|B | 12 |',
      '```ts\nconst answer = "**原文**"\n```',
    ].join('\n\n');
    await paste(editor, markdown);
    await expect(editor.locator('h2')).toHaveText('项目笔记');
    await expect(editor.locator('strong')).toHaveText('粗体');
    await expect(editor.locator('em')).toHaveText('斜体');
    await expect(editor.locator('[data-visual-link]')).toHaveText('手册');
    const tasks = editor.locator('li.visual-editor__task input');
    await expect(tasks.first()).toBeChecked();
    await expect(tasks.last()).not.toBeChecked();
    await expect(editor.locator('td').first()).toHaveText('A|B');
    await expect(editor.locator('pre code')).toHaveText('const answer = "**原文**"');
    await saved(page);
    const stored = await source();
    expect(stored).toContain('## 项目笔记');
    expect(stored).toContain('[手册](https://example.org/guide)');
    expect(stored).toContain('- [x] 完成');
    expect(stored).toContain('A\\|B');
    await page
      .locator('[data-sonner-toast]')
      .getByRole('button', { name: 'Undo', exact: true })
      .click();
    await expect(editor).toHaveText('保留');
    await saved(page);
    expect(await source()).toBe('保留');
    await action(page, 'redo');
    await expect(editor.locator('h2')).toHaveText('项目笔记');
    await saved(page);
    expect(await source()).toBe(stored);
    await page.reload();
    await saved(page);
    await placeCaret(editor.locator('h2'));
    await page.keyboard.insertText('更新');
    await saved(page);
    expect(await source()).toContain('## 项目笔记更新');
  });

  test('rendered ChatGPT HTML preserves links, code and tables without copying buttons or scripts', async ({
    page,
  }) => {
    const { editor, source } = await documentForPaste(page);
    await placeCaret(editor.locator('p'));
    await paste(
      editor,
      '结论\n重点 详情\n项目\t状态\nA\t完成\nconst a = 1;',
      [
        '<article><h2>结论</h2><p><strong>重点</strong> <a href="/guide">详情</a></p>',
        '<table><tr><th>项目</th><th>状态</th></tr><tr><td>A</td><td>完成</td></tr></table>',
        '<pre><div>js<button>复制代码</button></div><div><code class="language-js"><span>const</span> a = 1;</code></div></pre>',
        '<script>bad()</script></article>',
      ].join(''),
    );
    await expect(editor.locator('h2')).toHaveText('结论');
    await expect(editor.locator('strong')).toHaveText('重点');
    await expect(editor.locator('td').last()).toHaveText('完成');
    await expect(editor.locator('pre code')).toHaveText('const a = 1;');
    await saved(page);
    const stored = await source();
    expect(stored).toContain('[详情](/guide)');
    expect(stored).toContain('js\nconst a = 1;');
    expect(stored).not.toMatch(/复制代码|bad\(\)|<script>/);
    await page.reload();
    await saved(page);
    await expect(editor.locator('h2')).toHaveText('结论');
    await expect(editor.locator('pre code')).toHaveText('const a = 1;');
  });

  test('literal shortcut and menu each apply to one paste only, across multiple paragraphs', async ({
    page,
  }) => {
    const { editor, source } = await documentForPaste(page);
    await placeCaret(editor.locator('p'));
    await paste(editor, '**字面**', '<b>字面</b>', true);
    await expect(editor).toHaveText('保留**字面**');
    await action(page, 'pastePlain');
    await paste(editor, '\n\n## 标题\n\n**原文**');
    await expect(editor.locator('h2,strong')).toHaveCount(0);
    await expect(editor.locator('p').last()).toHaveText('**原文**');
    await placeCaret(editor.locator('p').last());
    await paste(editor, ' *转换*');
    await expect(editor.locator('em')).toHaveText('转换');
    await saved(page);
    const stored = await source();
    expect(stored).toContain('*转换*');
    await page.reload();
    await saved(page);
    await expect(editor.locator('h2,strong')).toHaveCount(0);
    await expect(editor).toContainText('## 标题');
    await expect(editor).toContainText('**原文**');
    await expect(editor.locator('em')).toHaveText('转换');
  });

  test('code stays literal and typing directly before and after a paste has independent undo', async ({
    page,
  }) => {
    const { editor, source } = await documentForPaste(page, '~~~txt\ncode\n~~~\n\nA');
    await placeCaret(editor.locator('pre code'));
    await paste(editor, '\n**literal**\n# heading');
    await expect(editor.locator('pre code')).toHaveText('code\n**literal**\n# heading');
    await expect(editor.locator('strong,h1')).toHaveCount(0);
    const line = editor.locator('p');
    await placeCaret(line);
    await page.keyboard.insertText('B');
    await paste(editor, '**C**');
    await page.keyboard.insertText('D');
    await expect(line).toHaveText('ABCD');
    await page.keyboard.press('ControlOrMeta+z');
    await expect(line).toHaveText('ABC');
    await page.keyboard.press('ControlOrMeta+z');
    await expect(line).toHaveText('AB');
    await saved(page);
    const stored = await source();
    expect(stored).toContain('code\n**literal**\n# heading');
    expect(stored).toMatch(/\n\nAB$/);
  });
});
