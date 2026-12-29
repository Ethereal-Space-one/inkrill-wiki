import { inlineCommand, openInlineMenu } from '../helpers/inlineCommand';
import { randomUUID } from 'node:crypto';
import { type Locator, type Page, expect, test } from '@playwright/test';
import { browserFetch, createPage, expectOk, pageByPathUrl } from '../helpers/api';
import { loginEditor, openLineMenu, placeCaret } from '../helpers/visualEditor';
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
async function paste(
  editor: Locator,
  text: string,
  html = '',
  mode: 'default' | 'literal' | 'preview' = 'default',
) {
  await expect(editor).toBeFocused();
  await editor.evaluate(
    (root, data) => {
      const clipboard = new DataTransfer();
      clipboard.setData('text/plain', data.text);
      if (data.html) clipboard.setData('text/html', data.html);
      if (data.mode === 'preview') {
        clipboard.setData('text/markdown', data.text);
        clipboard.items.add(new File(['preview'], 'sheet.png', { type: 'image/png' }));
      }
      if (data.mode === 'literal')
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
    { text, html, mode },
  );
}

const mergedSheet = [
  '<table><tr><th colspan="3">本周收货</th></tr>',
  '<tr><td rowspan="2">一行<br>二行</td><td>0042</td><td>核对|完成</td></tr>',
  '<tr><td>0037</td><td>0</td></tr></table>',
].join('');

test.describe('smart paste on a live document', () => {
  test.skip(
    process.env.E2E_INLINE_EDITING !== '1' || process.env.E2E_COLLABORATION !== '1',
    'Enable inline editing and collaboration',
  );
  test.beforeEach(async ({ page }) => {
    await loginEditor(page);
  });

  test('ink themes and print keep typed and pasted Markdown intact', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
    const { editor, source } = await documentForPaste(page);
    await placeCaret(editor.locator('p'));
    await page.keyboard.insertText('清晨');
    await paste(editor, '## 湖畔\n\n**远山**');
    await expect(editor.locator('strong')).toHaveText('远山');
    await expect.poll(source).toContain('**远山**');
    await saved(page);
    const markdown = await source();
    expect(markdown).toContain('清晨');
    const sheet = page.locator('body');
    await expect(sheet).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(sheet).toHaveCSS('background-color', 'rgb(21, 23, 22)');
    const top = () => editor.evaluate((element) => element.getBoundingClientRect().top);
    const before = await top();
    await openInlineMenu(page);
    expect(Math.abs((await top()) - before)).toBeLessThan(1);
    await page.keyboard.press('Escape');
    await page.emulateMedia({ media: 'print' });
    await expect(sheet).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    await page.emulateMedia({ media: 'screen', colorScheme: 'light' });
    await page.reload();
    await saved(page);
    expect(await source()).toBe(markdown);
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
    await inlineCommand(page, 'redo');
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

  test('merged cells become an editable rectangle only after confirmation and undo as one paste', async ({
    page,
  }) => {
    const { editor, source } = await documentForPaste(page);
    const text = '本周收货\t\t\n一行\n二行\t0042\t核对|完成\n\t0037\t0';
    const dialog = page.getByTestId('live-table-paste');
    const table = editor.locator('table');
    const writes: string[] = [];
    page.on('request', (request) => {
      if (request.method() === 'PUT' && new URL(request.url()).pathname.endsWith('/collaboration'))
        writes.push(request.postDataJSON().content);
    });
    await placeCaret(editor.locator('p'));
    await paste(editor, text, mergedSheet);
    await expect(dialog).toBeVisible();
    await expect(editor).toHaveText('保留');
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await saved(page);
    expect(await source()).toBe('保留');
    await placeCaret(editor.locator('p'));
    await paste(editor, text, mergedSheet);
    await expect(dialog).toBeVisible();
    expect(writes).toEqual([]);
    await page.getByTestId('live-table-values').click();
    await expect(dialog).toBeHidden();
    const checkGrid = async (batch: string) => {
      await expect(table.locator('tr')).toHaveCount(3);
      await expect(table.locator('th')).toHaveText(['本周收货', '', '']);
      await expect(table.locator('td')).toHaveText([
        '一行二行',
        batch,
        '核对|完成',
        '',
        '0037',
        '0',
      ]);
      await expect(table.locator('td').first().locator('br')).toHaveCount(1);
    };
    await checkGrid('0042');
    await saved(page);
    const stored = await source();
    expect(stored).toContain('一行<br>二行');
    expect(stored).toContain('核对\\|完成');
    expect(writes).toEqual([stored]);
    await inlineCommand(page, 'undo');
    await expect(editor).toHaveText('保留');
    await saved(page);
    expect(await source()).toBe('保留');
    await inlineCommand(page, 'redo');
    await checkGrid('0042');
    await saved(page);
    expect(await source()).toBe(stored);
    await placeCaret(table.locator('td p').nth(1));
    await page.keyboard.insertText('A');
    await saved(page);
    expect(await source()).toBe(stored.replace('0042', '0042A'));
    await page.reload();
    await saved(page);
    await checkGrid('0042A');
  });

  test('a sheet with Markdown and an image preview still asks before pasting and never uploads the preview', async ({
    page,
  }) => {
    const { editor, source } = await documentForPaste(page);
    const uploads: string[] = [];
    page.on('request', (request) => {
      if (request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/assets'))
        uploads.push(request.url());
    });
    await placeCaret(editor.locator('p'));
    await paste(editor, '# 本周收货', mergedSheet, 'preview');
    await expect(page.getByTestId('live-table-paste')).toBeVisible();
    expect(await source()).toBe('保留');
    await page.getByTestId('live-table-values').click();
    await expect(editor.locator('table tr')).toHaveCount(3);
    await saved(page);
    expect(await source()).toContain('一行<br>二行');
    expect(uploads).toEqual([]);
  });

  test('the original text option uses the plain clipboard flavor without interpreting Markdown', async ({
    page,
  }) => {
    const { editor, source } = await documentForPaste(page);
    const text = '**原文**\t编号\n样本\t0042';
    await placeCaret(editor.locator('p'));
    await paste(editor, text, mergedSheet);
    await page.getByTestId('live-table-plain').click();
    await expect(editor).toHaveText('保留' + text);
    await expect(editor.locator('table,strong')).toHaveCount(0);
    await saved(page);
    expect(await source()).toContain('0042');
    await page.reload();
    await saved(page);
    await expect(editor).toHaveText('保留' + text);
    await expect(editor.locator('table,strong')).toHaveCount(0);
  });

  test('a peer edit invalidates the pending conversion of an HTML-only table', async ({ page }) => {
    const { editor, source } = await documentForPaste(page);
    const peer = await page.context().newPage();
    try {
      await peer.goto(page.url());
      await saved(peer);
      await placeCaret(editor.locator('p'));
      await paste(editor, '', mergedSheet);
      const dialog = page.getByTestId('live-table-paste');
      await expect(dialog).toBeVisible();
      await expect(page.getByTestId('live-table-plain')).toHaveCount(0);
      await placeCaret(peer.locator('article .live-editor p'));
      await peer.keyboard.insertText('更新');
      await expect(editor).toHaveText('保留更新');
      await expect(dialog).toBeHidden();
      await expect(editor.locator('table')).toHaveCount(0);
      expect(await source()).toBe('保留更新');
    } finally {
      await peer.close();
    }
  });

  test('one literal paste from the line menu targets that paragraph, then restores smart paste', async ({
    page,
  }) => {
    const { editor, source } = await documentForPaste(page, '上段\n\n下段');
    const first = editor.locator('p').first();
    const last = editor.locator('p').last();
    await placeCaret(first);
    const menu = await openLineMenu(page, last);
    await menu.getByTestId('live-command-pastePlain').click();
    await expect(page.getByTestId('live-plain-paste')).toBeVisible();
    await paste(editor, '**保留**');
    await expect(page.getByTestId('live-plain-paste')).toHaveCount(0);
    await expect(last).toHaveText('下段**保留**');
    await paste(editor, ' *解析*');
    await expect(last.locator('em')).toHaveText('解析');
    await expect(first).toHaveText('上段');
    await saved(page);
    expect(await source()).toContain('*解析*');
    await page.reload();
    await saved(page);
    await expect(last).toHaveText('下段**保留** 解析');
    await expect(first).toHaveText('上段');
  });

  test('literal shortcut and menu each apply to one paste only, across multiple paragraphs', async ({
    page,
  }) => {
    const { editor, source } = await documentForPaste(page);
    await placeCaret(editor.locator('p'));
    await paste(editor, '**字面**', '<b>字面</b>', 'literal');
    await expect(editor).toHaveText('保留**字面**');
    await inlineCommand(page, 'pastePlain');
    const pending = page.getByTestId('live-plain-paste');
    await expect(pending).toBeVisible();
    await paste(editor, '\n\n## 标题\n\n**原文**');
    await expect(pending).toHaveCount(0);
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

  test('pending literal paste can be cancelled from a narrow screen without losing the caret', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 740 });
    const { editor, source } = await documentForPaste(page, '前后');
    const pending = page.getByTestId('live-plain-paste');
    await placeCaret(editor.locator('p'), 1);
    await inlineCommand(page, 'pastePlain');
    await expect(pending).toBeInViewport();
    await page.getByTestId('live-cancel-plain-paste').click();
    await expect(pending).toHaveCount(0);
    await paste(editor, '**重点**');
    await expect(editor).toHaveText('前重点后');
    await expect(editor.locator('strong')).toHaveText('重点');
    await page.keyboard.press('ControlOrMeta+z');
    await expect(editor).toHaveText('前后');
    await inlineCommand(page, 'pastePlain');
    await page.keyboard.press('Escape');
    await expect(pending).toHaveCount(0);
    await inlineCommand(page, 'pastePlain');
    await openInlineMenu(page);
    await expect(page.getByTestId('live-command-pastePlain')).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await page.getByTestId('live-command-pastePlain').click();
    await expect(pending).toHaveCount(0);
    await expect(editor).toBeFocused();
    await saved(page);
    expect(await source()).toBe('前后');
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
