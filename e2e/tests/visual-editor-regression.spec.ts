import test, { expect } from '@playwright/test';
import { browserFetch, expectOk, pageByPathUrl } from '../helpers/api';
import {
  loginEditor,
  markdownName,
  openFixture,
  openLineMenu,
  placeCaret,
  source,
  visualContent,
  visualName,
} from '../helpers/visualEditor';
import { toAppPath } from '../pages/appPath';

test.describe('Visual editor regression', () => {
  test.skip(process.env.E2E_VISUAL_EDITOR !== '1', 'Start the server with visual editing enabled');

  test.beforeEach(async ({ page }) => {
    await loginEditor(page);
  });

  for (const [placement, expected] of [
    [0, '> &#x20;\n>\n> AddedQuote'],
    [3, '> Quo\n>\n> Addedte'],
    ['end', '> Quote\n>\n> Added'],
  ] as const) {
    test(`Enter in a quoted paragraph at ${placement} starts a new quoted paragraph`, async ({
      page,
    }) => {
      const { editor } = await openFixture(page, '> Quote\n\nUnchanged');
      await placeCaret(editor.locator('blockquote > p'), placement);
      await page.keyboard.press('Enter');
      await expect(editor.locator('blockquote > p')).toHaveCount(2);
      await expect(editor).toBeFocused();
      await page.keyboard.insertText('Added');
      await expect(editor.locator(':scope > p')).toHaveText('Unchanged');
      expect(await source(page)).toBe(`${expected}\n\nUnchanged`);
    });
  }

  for (const [placement, expected] of [
    [3, '> Quo\\\n> Addedte'],
    ['end', '> Quote\\\n> Added'],
  ] as const) {
    test(`Shift+Enter at ${placement} creates a quoted hard break`, async ({ page }) => {
      const { editor } = await openFixture(page, '> Quote');
      await placeCaret(editor.locator('blockquote > p'), placement);
      await page.keyboard.press('Shift+Enter');
      await page.keyboard.insertText('Added');
      await expect(editor.locator('blockquote > p')).toHaveCount(1);
      await expect(editor.locator('blockquote > p > br')).toHaveCount(1);
      expect(await source(page)).toBe(expected);
    });
  }

  test('Enter on an empty quoted paragraph exits to body text', async ({ page }) => {
    const { editor } = await openFixture(page, '> Quote\n\nUnchanged');
    await placeCaret(editor.locator('blockquote > p'));
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await expect(editor).toBeFocused();
    await page.keyboard.insertText('Outside');
    await expect(editor.locator('blockquote > p')).toHaveText('Quote');
    await expect(editor.locator(':scope > p')).toHaveText(['Outside', 'Unchanged']);
    expect(await source(page)).toBe('> Quote\n\nOutside\n\nUnchanged');
  });

  test('Enter on an empty nested quote exits only the innermost quote', async ({ page }) => {
    const { editor } = await openFixture(page, '> Outer\n>\n> > Inner');
    await placeCaret(editor.locator('blockquote blockquote > p'));
    await page.keyboard.press('Enter');
    await expect(editor.locator('blockquote blockquote > p')).toHaveCount(2);
    await page.keyboard.press('Enter');
    await page.keyboard.insertText('Still quoted');
    await expect(editor.locator('blockquote blockquote > p')).toHaveText('Inner');
    await expect(editor.locator(':scope > blockquote > p')).toHaveText(['Outer', 'Still quoted']);
    await expect(editor.locator(':scope > p')).toHaveCount(0);
  });

  test('Enter inside a quoted ordered list creates the next item', async ({ page }) => {
    const { editor } = await openFixture(page, '> 4. First\n> 5. Second');
    await placeCaret(editor.getByText('Second', { exact: true }));
    await page.keyboard.press('Enter');
    await page.keyboard.insertText('Third');
    await expect(editor.locator('blockquote > ol > li')).toHaveCount(3);
    await expect(editor.locator('blockquote > ol')).toHaveAttribute('start', '4');
    expect(await source(page)).toBe('> 4. First\n> 5. Second\n> 6. Third');
  });

  test('a quote inside a list accepts Enter before exiting into the same item', async ({
    page,
  }) => {
    const { editor } = await openFixture(page, '- First\n\n  > Quote\n\n- Next');
    const list = editor.locator(':scope > ul');
    const item = list.locator(':scope > li').first();
    const quote = item.locator('blockquote > p');
    await placeCaret(quote);
    await page.keyboard.press('Enter');
    await expect(quote).toHaveText(['Quote', '']);
    await expect(editor).toBeFocused();
    await page.keyboard.press('Enter');
    await page.keyboard.insertText('Outside the quote');
    await expect(quote).toHaveText('Quote');
    await expect(item.locator(':scope > div > p')).toHaveText(['First', 'Outside the quote']);
    await expect(list.locator(':scope > li')).toHaveCount(2);
    await expect(list.locator(':scope > li').last()).toHaveText('Next');
  });

  test('quote splitting can be undone and redone after switching editor modes', async ({
    page,
  }) => {
    const { editor } = await openFixture(page, '> LeftRight');
    await placeCaret(editor.locator('blockquote > p'), 4);
    await page.keyboard.press('Enter');
    expect(await source(page)).toBe('> Left\n>\n> Right');
    const markdown = page.locator('.cm-content');
    await expect(markdown).toBeFocused();
    await page.keyboard.press('ControlOrMeta+z');
    await expect(markdown.locator('.cm-line')).toHaveText(['> LeftRight']);
    await expect(markdown).toBeFocused();
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect(markdown.locator('.cm-line')).toHaveText(['> Left', '>', '> Right']);
  });

  test('an empty quoted paragraph survives save and reopen', async ({ page }) => {
    const { editor, slug } = await openFixture(page, '> Quote');
    await placeCaret(editor.locator('blockquote > p'));
    await page.keyboard.press('Enter');
    await expect(editor.locator('blockquote > p')).toHaveCount(2);
    await page.getByTestId('save-page-button').click();
    await expect
      .poll(async () => {
        const saved = expectOk(
          await browserFetch<{ content: string }>(page, pageByPathUrl(slug)),
          'load the saved quote',
        );
        return saved.content;
      })
      .not.toBe('> Quote');
    await page.goto(toAppPath(`/e/${slug}`));
    await page.getByRole('tab', { name: visualName }).click();
    const lines = page.locator(`${visualContent} blockquote > p`);
    await expect(lines).toHaveCount(2);
    await expect(lines.last()).toHaveText('');
    await placeCaret(lines.last());
    await page.keyboard.insertText('New quoted text');
    expect(await source(page)).toBe('> Quote\n>\n> New quoted text');
  });

  test('Markdown Enter continues the quote prefix', async ({ page }) => {
    await openFixture(page, '> Quote');
    await source(page);
    await page.locator('.cm-content .cm-line').click();
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await page.keyboard.insertText('Continued');
    await expect(page.locator('.cm-content .cm-line')).toHaveText(['> Quote', '> Continued']);
  });

  test('ordinary body paragraphs still support Enter and Shift+Enter', async ({ page }) => {
    const { editor } = await openFixture(page, 'First');
    await placeCaret(editor.locator('p'));
    await page.keyboard.press('Enter');
    await page.keyboard.insertText('Second');
    await page.keyboard.press('Shift+Enter');
    await page.keyboard.insertText('Third');
    await expect(editor.locator(':scope > p')).toHaveCount(2);
    expect(await source(page)).toBe('First\n\nSecond\\\nThird');
  });

  test('Delete and Backspace merge body paragraphs without losing text', async ({ page }) => {
    const { editor } = await openFixture(page, 'First\n\nSecond\n\nThird');
    await placeCaret(editor.getByText('First', { exact: true }));
    await page.keyboard.press('Delete');
    await expect(editor.locator(':scope > p')).toHaveText(['FirstSecond', 'Third']);
    await placeCaret(editor.getByText('Third', { exact: true }), 0);
    await page.keyboard.press('Backspace');
    await expect(editor.locator(':scope > p')).toHaveText(['FirstSecondThird']);
    expect(await source(page)).toBe('FirstSecondThird');
  });

  test('E01 Enter in a heading creates a new body paragraph at its end', async ({ page }) => {
    const { editor } = await openFixture(page, '## Title\n\nNeighbor');
    await placeCaret(editor.locator('h2'));
    await page.keyboard.press('Enter');
    await page.keyboard.insertText('New body');
    await expect(editor.locator(':scope > h2')).toHaveText('Title');
    await expect(editor.locator(':scope > p')).toHaveText(['New body', 'Neighbor']);
    expect(await source(page)).toBe('## Title\n\nNew body\n\nNeighbor');
  });

  test('E01 Enter keys stay inside a fenced code block and preserve its info string', async ({
    page,
  }) => {
    const { editor } = await openFixture(page, '```js title\nconst first = 1\n```\n\nNeighbor');
    const code = editor.locator('pre code');
    await placeCaret(code);
    await page.keyboard.press('Enter');
    await page.keyboard.insertText('const second = 2');
    await page.keyboard.press('Shift+Enter');
    await page.keyboard.insertText('const third = 3');
    await expect(code).toHaveText('const first = 1\nconst second = 2\nconst third = 3', {
      useInnerText: true,
    });
    expect(await source(page)).toBe(
      '```js title\nconst first = 1\nconst second = 2\nconst third = 3\n```\n\nNeighbor',
    );
  });

  test('E01 replacing a cross-paragraph selection keeps the surrounding text', async ({ page }) => {
    const markdown = 'First start\n\nSecond end\n\nNeighbor';
    const { editor } = await openFixture(page, markdown);
    await editor.evaluate((root) => {
      const [first, second] = root.querySelectorAll(':scope > p');
      (root as HTMLElement).focus();
      window.getSelection()?.setBaseAndExtent(first.firstChild!, 6, second.firstChild!, 7);
    });
    await expect
      .poll(() => page.evaluate(() => window.getSelection()?.toString()))
      .toMatch(/start\s+Second /);
    await page.keyboard.insertText('replacement ');
    await expect(editor.locator(':scope > p')).toHaveText(['First replacement end', 'Neighbor']);
    await page.keyboard.press('ControlOrMeta+z');
    expect(await source(page)).toBe(markdown);
  });

  test('rapid toolbar format replacement preserves focus and can be undone', async ({ page }) => {
    const { editor } = await openFixture(page, 'Target\n\nKeep');
    await placeCaret(editor.getByText('Target', { exact: true }));
    const formats = page.getByRole('button', { name: /^(Block formats|段落格式)$/ });
    for (const format of [
      /^(Heading 2|二级标题)$/,
      /^(Paragraph|正文)$/,
      /^(Bulleted list|无序列表)$/,
      /^(Paragraph|正文)$/,
    ]) {
      await formats.click();
      await page.getByRole('menuitem', { name: format }).click();
    }
    await expect(editor.locator(':scope > p')).toHaveText(['Target', 'Keep']);
    await expect(editor).toBeFocused();
    await page.getByRole('button', { name: /^(Undo|撤销)$/ }).click();
    await expect(editor.locator(':scope > ul > li')).toHaveText('Target');
    await expect(editor.locator(':scope > p')).toHaveText('Keep');
    expect(await source(page)).toBe('- Target\n\nKeep');
  });

  for (const [label, markdown, target, format, restored] of [
    [
      'code',
      '```typescript title\none line\ntwo lines\n```',
      'pre code',
      /^(Paragraph|正文)$/,
      'pre code',
    ],
    [
      'task',
      '- [x] First\n- [x] Target\n- [ ] Next',
      'li:nth-child(2) p',
      /^(Numbered list|有序列表)$/,
      'li.visual-editor__task',
    ],
  ] as const) {
    test(`keyboard Undo applies immediately after changing ${label} format`, async ({ page }) => {
      const { editor } = await openFixture(page, markdown);
      await placeCaret(editor.locator(target), 2);
      await page.getByRole('button', { name: /^(Block formats|段落格式)$/ }).click();
      await page.getByRole('menuitem', { name: format }).click();
      await page.keyboard.press('ControlOrMeta+z');
      await expect(editor.locator(restored)).toHaveCount(label === 'code' ? 1 : 3);
      await expect(editor).toBeFocused();
      expect(await source(page)).toBe(markdown);
    });
  }

  test('removing and reapplying a numbered item retains its list, marks and link', async ({
    page,
  }) => {
    const markdown = '4. First\n5. Second **bold** [link](/sample)\n6. Third';
    const { editor } = await openFixture(page, markdown);
    const target = editor.locator('p').filter({ hasText: 'Second bold link' });
    await placeCaret(target, 0);
    await page.keyboard.press('Backspace');
    await expect(editor.locator(':scope > p')).toBeVisible();
    const menu = await openLineMenu(page, editor.locator(':scope > p'));
    await menu.getByTestId('visual-line-format-orderedList').click();
    await expect(editor.locator(':scope > ol')).toHaveCount(1);
    await expect(editor.locator(':scope > ol')).toHaveAttribute('start', '4');
    await expect(target.locator('strong')).toHaveText('bold');
    await expect(target.locator('a[data-visual-link]')).toHaveText('link');
    expect(await source(page)).toBe(markdown);
  });

  test('Tab and Shift+Tab move a task without changing its checked state', async ({ page }) => {
    const markdown = '- [ ] First\n- [x] Second\n- [ ] Third';
    const { editor } = await openFixture(page, markdown);
    await placeCaret(editor.getByText('Second', { exact: true }));
    await page.keyboard.press('Tab');
    await expect(editor.locator('ul ul').getByRole('checkbox', { name: 'Second' })).toBeChecked();
    await page.keyboard.press('Shift+Tab');
    await expect(editor.locator('ul ul')).toHaveCount(0);
    expect(await source(page)).toBe(markdown);
  });

  test('Tab and Shift+Tab navigate table cells without changing Markdown', async ({ page }) => {
    const markdown = '| First | Second |\n| --- | --- |\n| A | B |';
    const { editor } = await openFixture(page, markdown);
    await placeCaret(editor.getByText('A', { exact: true }));
    await page.keyboard.press('Tab');
    await expect
      .poll(() =>
        page.evaluate(
          () => window.getSelection()?.anchorNode?.parentElement?.closest('td')?.textContent,
        ),
      )
      .toBe('B');
    await page.keyboard.press('Shift+Tab');
    await expect
      .poll(() =>
        page.evaluate(
          () => window.getSelection()?.anchorNode?.parentElement?.closest('td')?.textContent,
        ),
      )
      .toBe('A');
    expect(await source(page)).toBe(markdown);
  });

  test('E05 adds and removes a table column and row while retaining alignment', async ({
    page,
  }) => {
    const markdown = '| First | Second |\n| :--- | ---: |\n| A | B |\n\nNeighbor';
    const { editor } = await openFixture(page, markdown);
    const table = editor.locator('table');
    const edgeHandles = page.locator('.visual-editor__table-handle');
    const columnActions = page
      .getByRole('button', { name: /^(Column actions|列操作)$/ })
      .and(edgeHandles);
    const rowActions = page
      .getByRole('button', { name: /^(Row actions|行操作)$/ })
      .and(edgeHandles);
    await placeCaret(table.getByText('B', { exact: true }));
    await columnActions.click();
    await page.getByRole('menuitem', { name: /^(Add column|添加列)$/ }).click();
    await expect(table.locator('th')).toHaveCount(3);
    await rowActions.click();
    await page.getByRole('menuitem', { name: /^(Add row|添加行)$/ }).click();
    await expect(table.locator('tr')).toHaveCount(3);
    await placeCaret(table.locator('tr').last().locator('td').last().locator('p'), 0);
    await rowActions.click();
    await page.getByRole('menuitem', { name: /^(Delete row|删除行)$/ }).click();
    await expect(table.locator('tr')).toHaveCount(2);
    await placeCaret(table.locator('tr').last().locator('td').last().locator('p'), 0);
    await columnActions.click();
    await page.getByRole('menuitem', { name: /^(Delete column|删除列)$/ }).click();
    await expect(table.locator('th')).toHaveCount(2);
    expect(await source(page)).toBe(markdown);
  });

  for (const [label, clipboard, expected] of [
    ['plain text', { 'text/plain': 'Clipboard text' }, 'Before Clipboard text\n\nNeighbor'],
    [
      'rich text',
      {
        'text/html': '<strong>Bold</strong> <a href="/sample">Link</a>',
        'text/plain': 'Bold Link',
      },
      'Before **Bold** [Link](/sample)\n\nNeighbor',
    ],
  ] as const) {
    test(`E05 paste handles ${label} and can be undone without touching the next block`, async ({
      page,
    }) => {
      const markdown = 'Before\n\nNeighbor';
      const { editor } = await openFixture(page, markdown);
      await placeCaret(editor.getByText('Before', { exact: true }));
      await page.keyboard.insertText(' ');
      await editor.evaluate((root, entries) => {
        const data = new DataTransfer();
        for (const [type, value] of Object.entries(entries)) data.setData(type, value);
        const event = new ClipboardEvent('paste', { bubbles: true, cancelable: true });
        // Firefox does not expose injected clipboard data on synthetic events.
        Object.defineProperty(event, 'clipboardData', { value: data });
        root.dispatchEvent(event);
      }, clipboard);
      await expect(editor.locator(':scope > p').first()).toHaveText(
        `Before ${clipboard['text/plain']}`,
      );
      expect(await source(page)).toBe(expected);
      await page.getByRole('tab', { name: visualName }).click();
      await expect(editor).toBeFocused();
      await page.keyboard.press('ControlOrMeta+z');
      await expect(editor.locator(':scope > p')).toHaveText(['Before', 'Neighbor']);
    });
  }

  test('wheel scrolls in both editors while the text caret is active', async ({ page }) => {
    const rows = Array.from({ length: 80 }, (_, index) => 'Scrolling row ' + (index + 1));
    const { editor } = await openFixture(page, rows.join('\n\n'));
    const first = editor.locator('p').first();
    await placeCaret(first);
    await first.hover();
    await page.mouse.wheel(0, 440);
    const visualScroller = page.locator('.visual-editor__scroll');
    await expect
      .poll(() => visualScroller.evaluate((element) => element.scrollTop))
      .toBeGreaterThan(0);
    await page.getByRole('tab', { name: markdownName, exact: true }).click();
    const sourceFirst = page.locator('.cm-content .cm-line').first();
    await sourceFirst.click();
    await sourceFirst.hover();
    await page.mouse.wheel(0, 440);
    const sourceScroller = page.locator('.cm-scroller');
    await expect
      .poll(() => sourceScroller.evaluate((element) => element.scrollTop))
      .toBeGreaterThan(0);
  });
});
