import { inlineCommand } from '../helpers/inlineCommand';
import { randomUUID } from 'node:crypto';
import { type Locator, type Page, expect, test } from '@playwright/test';
import { browserFetch, createPage, expectOk, pageByPathUrl } from '../helpers/api';
import { loginEditor, openLineMenu, placeCaret } from '../helpers/visualEditor';
import { toAppPath } from '../pages/appPath';

test.skip(
  process.env.E2E_INLINE_EDITING !== '1' || process.env.E2E_COLLABORATION !== '1',
  'Enable inline editing and collaboration',
);
test.beforeEach(async ({ page }) => {
  await loginEditor(page);
});

async function fixture(page: Page, content: string) {
  const slug = 'format-' + randomUUID();
  await createPage(page, { title: slug, slug, content });
  await page.goto(toAppPath('/' + slug));
  const body = page.locator('article .live-editor');
  await expect(body).toHaveAttribute('contenteditable', 'true');
  await expect(page.getByTestId('live-status')).toHaveAttribute('data-status', 'saved');
  const read = async () =>
    expectOk(
      await browserFetch<{ content: string }>(page, pageByPathUrl(slug)),
      'read',
    ).content.trim();
  return { slug, body, read };
}

async function selectLastTwo(page: Page, p: Locator) {
  await placeCaret(p);
  await page.keyboard.press('Shift+ArrowLeft');
  await page.keyboard.press('Shift+ArrowLeft');
  await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe('复核');
}

test('find starts on the selected repeated word and undo restores only that replacement', async ({
  page,
}) => {
  const original = '流程复核\n\n费用复核';
  const { body, read } = await fixture(page, original);
  await selectLastTwo(page, body.locator('p').last());
  await page.keyboard.press('ControlOrMeta+f');
  await expect(page.getByTestId('live-find')).toContainText('2/2');
  await page.getByTestId('live-find-expand').click();
  const replacement = page.getByTestId('live-replacement');
  await replacement.fill('归档');
  await replacement.dispatchEvent('keydown', { key: 'Enter', isComposing: true });
  await expect(body.locator('p').last()).toHaveText('费用复核');
  await replacement.press('Enter');
  await expect.poll(read).toBe('流程复核\n\n费用归档');
  await page.keyboard.press('Escape');
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(read).toBe(original);
});

test('selection link keeps the target and removes only text styles with one undo', async ({
  page,
}) => {
  const { body, read } = await fixture(page, '**复核**');
  await selectLastTwo(page, body.locator('p'));
  await inlineCommand(page, 'link');
  await page.locator('#link-url').fill('https://example.org/docs');
  await expect(page.getByTestId('link-destination-kind')).toHaveText('External link');
  await expect(page.locator('#link-page-options')).toHaveCount(0);
  await page.locator('#link-url').press('Enter');
  const link = body.locator('[data-inline-link]');
  await expect(link).toHaveText('复核');
  await expect.poll(read).toContain('https://example.org/docs');
  const formatted = await read();
  expect(formatted).toContain('**');
  await expect(page.getByTestId('live-selection-toolbar')).toBeVisible();
  await inlineCommand(page, 'clear');
  await expect(body.locator('strong')).toHaveCount(0);
  await expect.poll(read).toBe('[复核](https://example.org/docs)');
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(read).toBe(formatted);
});

test('same-title links at 320px show paths, cancel keeps the selection and only the chosen page gets the backlink', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 680 });
  const suffix = randomUUID().slice(0, 8);
  const same = 'Procedure ' + suffix;
  const names = ['warehouse-' + suffix, 'finance-' + suffix];
  for (const slug of names) await createPage(page, { title: same, slug, content: 'Review' });
  const { body, read, slug } = await fixture(page, '请复核');
  await selectLastTwo(page, body.locator('p'));
  await inlineCommand(page, 'link');
  await expect(page.locator('#link-url')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('#link-url')).toBeHidden();
  await expect(body).toBeFocused();
  await expect.poll(() => page.evaluate(() => getSelection()?.toString())).toBe('复核');
  expect(await read()).toBe('请复核');
  await inlineCommand(page, 'link');
  const url = page.locator('#link-url');
  await url.fill(same);
  const options = page.locator('#link-page-options').getByRole('option');
  await expect(options).toHaveCount(2);
  await expect(options.filter({ hasText: names[1] })).toBeVisible();
  await options.filter({ hasText: names[0] }).click();
  await expect(url).toHaveValue('/' + names[0]);
  await url.press('Enter');
  await expect(body).toBeFocused();
  await expect.poll(read).toBe('请[复核](/' + names[0] + ')');
  await page.goto(toAppPath('/' + names[0]));
  await expect(page.locator('.backlinks__item a', { hasText: slug })).toBeVisible();
  await page.goto(toAppPath('/' + names[1]));
  await expect(page.locator('article')).toContainText('Review');
  await expect(page.locator('.backlinks__item a', { hasText: slug })).toHaveCount(0);
});

test('in-document find reveals the off-screen last column without widening the page', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 660 });
  const cols = Array.from({ length: 14 }, (_, i) => 'Column' + i);
  const line = (values: string[]) => '| ' + values.join(' | ') + ' |';
  const { body } = await fixture(
    page,
    [
      line(cols),
      line(cols.map(() => '---')),
      line(cols.map((_, i) => (i === 13 ? 'Needle' : 'Sample'))),
    ].join('\n'),
  );
  const cell = body.locator('td').last();
  await expect(cell).not.toBeInViewport();
  await page.getByTestId('toolbar-overflow-button').click();
  await page.getByTestId('live-find-menu-item').click();
  await page.getByTestId('live-find-query').fill('Needle');
  await expect(cell).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

test('the block picker reflects the current format and keeps advanced headings reachable', async ({
  page,
}) => {
  const { body, read } = await fixture(page, '## Review');
  await placeCaret(body.locator('h2'));

  const menu = await openLineMenu(page, body.locator('h2'));
  await expect(menu.getByTestId('visual-line-format-heading2')).toHaveAttribute(
    'aria-current',
    'true',
  );
  await expect(page.getByTestId('live-selection-toolbar')).toBeHidden();
  await menu.getByTestId('visual-line-format-heading5').click();
  await expect(body.locator('h5')).toHaveText('Review');
  await expect.poll(read).toBe('##### Review');
  await page.keyboard.press('Shift+F10');
  await expect(menu.getByTestId('visual-line-format-heading5')).toHaveAttribute(
    'aria-current',
    'true',
  );
  await menu.getByTestId('visual-line-format-paragraph').click();
  await expect.poll(read).toBe('Review');
});

test('pending and cancelled commands never reach a peer, the file or the revision list', async ({
  page,
}) => {
  const { body, slug, read } = await fixture(page, '');
  const { id } = expectOk(
    await browserFetch<{ id: string }>(page, pageByPathUrl(slug)),
    'read page',
  );
  const revisions = async () =>
    expectOk(
      await browserFetch<{ revisions: { id: string }[] }>(
        page,
        toAppPath('/api/pages/' + id + '/revisions'),
      ),
      'read revisions',
    ).revisions.map((r) => r.id);
  const before = await revisions();
  const peer = await page.context().newPage();
  try {
    await peer.goto(page.url());
    await expect(peer.getByTestId('live-status')).toHaveAttribute('data-status', 'saved');
    const remote = peer.locator('article .live-editor');
    await expect(remote).toHaveAttribute('contenteditable', 'true');
    await body.locator('p').first().click();
    await page.keyboard.type('/h2');
    const query = page.getByTestId('live-slash-query');
    await expect(query).toHaveValue('h2');
    // Hold the query past the 650 ms autosave interval.
    await page.waitForTimeout(1000);
    await expect(query).toBeFocused();
    await expect(remote).not.toContainText('/');
    expect(await read()).toBe('');
    expect(await revisions()).toEqual(before);
    await page.keyboard.press('Escape');
    await expect(query).toBeHidden();
    await expect(body).toBeFocused();
    await page.keyboard.press('ControlOrMeta+s');
    await expect(page.getByTestId('live-status')).toHaveAttribute('data-status', 'saved');
    expect(await revisions()).toEqual(before);
    await page.keyboard.insertText('/h4');
    await page.getByRole('option', { name: 'Heading 4' }).click();
    await page.keyboard.insertText('Review');
    await expect.poll(read).toBe('#### Review');
    await expect(remote.locator('h4')).toHaveText('Review');
    await expect(remote).not.toContainText('/');
  } finally {
    await peer.close();
  }
});

test('ordinary paths, code and division signs remain text', async ({ page }) => {
  const { body, read } = await fixture(page, '8\n\n```\npath\n```');
  await placeCaret(body.locator('pre code'));
  await page.keyboard.press('Enter');
  await page.keyboard.type('/h2');
  await expect(body.locator('pre')).toContainText('/h2');
  await placeCaret(body.locator('p').first());
  await page.keyboard.type('/2');
  await page.keyboard.press('Enter');
  await page.keyboard.type('/tmp/file.md');
  await expect(page.getByTestId('live-slash-query')).toBeHidden();
  await expect.poll(read).toContain('8/2\n\n/tmp/file.md');
  expect(await read()).toContain('path\n/h2');
});

for (const width of [320, 1280]) {
  test(
    'selection tools leave nearby tasks and table text visible at ' + width,
    async ({ page }) => {
      await page.setViewportSize({ width, height: 660 });
      const { body } = await fixture(
        page,
        '- [x] 整理反馈\n- [ ] 时间复核\n- [ ] 安排交接\n\n|名称|状态|\n|---|---|\n|甲|待复核|',
      );
      const tools = page.getByTestId('live-selection-toolbar');
      await expect(tools).toBeHidden();
      for (const line of [body.locator('li p').nth(1), body.locator('td p').last()]) {
        await selectLastTwo(page, line);
        await expect(tools).toBeInViewport({ ratio: 0.99 });
        await expect
          .poll(() =>
            tools.evaluate((panel) => {
              const controls = panel.getBoundingClientRect();
              const range = document.createRange();
              return Array.from(
                document.querySelectorAll('article .live-editor :is(li, td, th) p'),
              ).every((el) => {
                range.selectNodeContents(el);
                const text = range.getBoundingClientRect();
                return (
                  controls.top >= text.bottom ||
                  controls.bottom <= text.top ||
                  controls.left >= text.right ||
                  controls.right <= text.left
                );
              });
            }),
          )
          .toBe(true);
      }
    },
  );
}

test.describe('touch command query', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 320, height: 640 } });
  test('a slash typed immediately below a lone title uses the tapped paragraph', async ({
    page,
  }) => {
    const { body, read } = await fixture(page, '# Weekly');
    await body.locator('p').first().tap();
    // Do not wait for selectionchange. The native caret already moved.
    await page.keyboard.insertText('/');
    await expect(page.getByTestId('live-slash-query')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(body.locator('p')).toHaveText('');
    await expect.poll(read).toBe('# Weekly');
    await page.keyboard.insertText('Feedback');
    await expect.poll(read).toBe('# Weekly\n\nFeedback');
  });

  test('the visible query accepts taps above a short keyboard and keeps literal text on request', async ({
    page,
  }) => {
    const { body, read } = await fixture(page, '');
    await body.locator('p').first().tap();
    await page.setViewportSize({ width: 320, height: 310 });
    await expect(page.getByTestId('visual-line-handle')).toBeInViewport();
    await page.keyboard.insertText('/h2');
    const option = page.getByRole('option', { name: 'Heading 2' });
    await expect(option).toBeInViewport({ ratio: 0.99 });
    await option.tap();
    await page.keyboard.insertText('Notes');
    await expect(body.locator('h2')).toHaveText('Notes');
    await page.keyboard.press('Enter');
    await page.keyboard.insertText('/');
    const literal = page.getByTestId('live-slash-literal');
    await expect(literal).toBeInViewport({ ratio: 0.99 });
    await literal.tap();
    await expect.poll(read).toBe('## Notes\n\n/');
  });
});

test('color presets fit a narrow screen and do not write before confirmation', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 656 });
  const original = '请**复核**';
  const { body, read } = await fixture(page, original);
  await selectLastTwo(page, body.locator('p'));
  const dialog = page.getByRole('dialog', { name: 'Text color' });
  const open = async () => {
    await inlineCommand(page, 'color');
    await expect(dialog).toBeVisible();
  };
  const blue = dialog.getByRole('radio', { name: 'Blue' });
  const selected = () => page.evaluate(() => getSelection()?.toString());
  await open();
  await expect(dialog.getByRole('radio').first()).toBeFocused();
  await expect(dialog.getByRole('button', { name: 'Default color' })).toBeInViewport();
  await blue.check();
  await expect(dialog.getByRole('textbox', { name: 'Hex color' })).toHaveValue('#245acc');
  await expect(dialog.getByRole('button', { name: 'Apply' })).toBeInViewport();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(body).toBeFocused();
  await expect.poll(selected).toBe('复核');
  expect(await read()).toBe(original);
  await open();
  await blue.check();
  await dialog.getByRole('button', { name: 'Apply' }).click();
  await expect(body).toBeFocused();
  await expect.poll(selected).toBe('复核');
  await expect(body.locator('[data-visual-text-color="#245acc"]')).toHaveText('复核');
  await expect.poll(read).toContain('#245acc');
  await open();
  await expect(blue).toBeFocused();
  await dialog.getByRole('button', { name: 'Default color' }).click();
  await expect(body).toBeFocused();
  await expect.poll(selected).toBe('复核');
  await expect.poll(read).toBe(original);
});

test('the desktop selection stays usable through autosave and never duplicates the block menu', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1716, height: 1156 });
  const original = '# Weekly\n\n请复核';
  const { body, read } = await fixture(page, original);
  const strip = page.getByTestId('live-selection-toolbar');
  const button = (action: string) => strip.getByTestId('live-command-' + action);
  await expect(page.getByTestId('live-toolbar')).toHaveCount(0);
  await expect(strip).toBeHidden();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await read()).toBe(original);
  await selectLastTwo(page, body.locator('p'));
  await expect(strip).toBeVisible();
  await expect(page.getByTestId('visual-line-handle')).toBeHidden();
  for (const key of [
    'bold',
    'italic',
    'strikethrough',
    'inlineCode',
    'applyColor',
    'color',
    'clear',
    'link',
  ]) {
    await expect(button(key)).toBeInViewport({ ratio: 0.99 });
  }
  const rows = () =>
    strip
      .locator('button:visible')
      .evaluateAll(
        (els) => new Set(els.map((el) => Math.round(el.getBoundingClientRect().y))).size,
      );
  await expect.poll(rows).toBe(1);
  await button('bold').click();
  await expect(button('bold')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(read).toContain('**复核**');
  await expect.poll(() => page.evaluate(() => getSelection()?.toString())).toBe('复核');
  await button('color').click();
  const dialog = page.getByRole('dialog', { name: 'Text color' });
  await dialog.getByRole('radio', { name: 'Blue' }).check();
  await dialog.getByRole('button', { name: 'Apply' }).click();
  await expect.poll(read).toContain('#245acc');
  await button('clear').click();
  await expect.poll(read).toBe(original);
  await button('applyColor').click();
  await expect(body.locator('[data-visual-text-color="#245acc"]')).toHaveText('复核');
  await expect.poll(read).toContain('#245acc');
  await inlineCommand(page, 'undo');
  await expect.poll(read).toBe(original);
  await placeCaret(body.locator('p'));
  await expect(strip).toBeHidden();
});

test('the line plus targets its own paragraph and preserves a pending style at the caret', async ({
  page,
}) => {
  const { body, read } = await fixture(page, '上文\n\n下文');
  const first = body.locator('p').first();
  const second = body.locator('p').last();
  await placeCaret(first, 1);
  const rect = await second.boundingBox();
  const menu = await openLineMenu(page, second);
  await expect(menu).toBeVisible();
  expect(await second.boundingBox()).toEqual(rect);
  await expect(page.getByTestId('live-selection-toolbar')).toBeHidden();
  for (const action of [
    'paragraph',
    'heading1',
    'heading2',
    'heading3',
    'heading4',
    'heading5',
    'heading6',
    'bulletList',
    'orderedList',
    'taskList',
    'quote',
    'codeBlock',
  ]) {
    await expect(menu.getByTestId('visual-line-format-' + action)).toBeVisible();
  }
  for (const action of ['image', 'attachment', 'link', 'table', 'below']) {
    await expect(menu.getByTestId('visual-line-insert-' + action)).toBeEnabled();
  }
  for (const action of [
    'undo',
    'redo',
    'files',
    'pastePlain',
    'bold',
    'italic',
    'strikethrough',
    'inlineCode',
    'color',
    'applyColor',
  ]) {
    await expect(menu.getByTestId('live-command-' + action)).toBeVisible();
  }
  await menu.getByTestId('live-command-bold').click();
  await expect(body).toBeFocused();
  await page.keyboard.insertText('新字');
  await expect(second.locator('strong')).toHaveText('新字');
  await expect.poll(read).toBe('上文\n\n下文**新字**');
  await openLineMenu(page, first);
  await menu.getByTestId('live-command-undo').click();
  await expect.poll(read).toBe('上文\n\n下文');
  await openLineMenu(page, first);
  await menu.getByTestId('live-command-redo').click();
  await expect.poll(read).toBe('上文\n\n下文**新字**');
});

test('mouse selection only exposes text controls, toggles every inline mark and removes a link', async ({
  page,
}) => {
  const { body, read } = await fixture(page, '今日复核\n\n[文档](https://example.org/)');
  const line = body.locator('p').first();
  const r = await line.evaluate((el) => {
    const range = document.createRange();
    range.setStart(el.firstChild!, 2);
    range.setEnd(el.firstChild!, 4);
    return range.getBoundingClientRect().toJSON();
  });
  await page.mouse.move(r.left + 1, r.top + r.height / 2);
  await page.mouse.down();
  await page.mouse.move(r.right - 1, r.top + r.height / 2, { steps: 6 });
  const toolbar = page.getByTestId('live-selection-toolbar');
  await expect(toolbar).toBeHidden();
  await page.mouse.up();
  await expect(toolbar).toBeVisible();
  await expect.poll(() => page.evaluate(() => getSelection()?.toString())).toBe('复核');
  await page.mouse.move(r.left - 33, r.top + r.height / 2);
  await expect(page.getByTestId('visual-line-handle')).toBeHidden();
  for (const [action, tag] of [
    ['bold', 'strong'],
    ['italic', 'em'],
    ['strikethrough', 's,del'],
    ['inlineCode', 'code'],
  ]) {
    const button = toolbar.getByTestId('live-command-' + action);
    await button.click();
    await expect(line.locator(tag)).toHaveText('复核');
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    await button.click();
    await expect(line.locator(tag)).toHaveCount(0);
  }
  await placeCaret(body.locator('p').last());
  await page.keyboard.press('Shift+ArrowLeft');
  await page.keyboard.press('Shift+ArrowLeft');
  await inlineCommand(page, 'unlink');
  await expect.poll(read).toBe('今日复核\n\n文档');
});

for (const [kind, block] of [
  ['standalone', '~~~\nplain\n~~~'],
  ['quoted', '> ~~~\n> quoted\n> ~~~'],
  ['multiple lines', '~~~\none\ntwo\n~~~'],
]) {
  test('Shift+F10 and the line plus open equivalent tools for code: ' + kind, async ({ page }) => {
    const original = 'Before\n\n' + block + '\n\nAfter';
    const { body, read } = await fixture(page, original);
    const code = body.locator('pre code');
    await placeCaret(code);
    await page.keyboard.press('ArrowLeft');
    const caret = () =>
      code.evaluate((el) => {
        const s = getSelection();
        if (!s?.isCollapsed || !el.contains(s.focusNode)) return '';
        const r = s.getRangeAt(0).cloneRange();
        r.setStart(el, 0);
        return r.toString();
      });
    const before = await caret();
    expect(before).toBeTruthy();
    const menu = page.getByTestId('visual-line-menu');
    const states = () =>
      menu
        .locator('[data-testid^=visual-line-format-]')
        .evaluateAll((items) =>
          items.map((el) => [
            el.getAttribute('data-testid'),
            el.getAttribute('aria-disabled'),
            el.getAttribute('aria-current'),
          ]),
        );
    await page.keyboard.press('Shift+F10');
    await expect(menu.getByTestId('visual-line-format-codeBlock')).toHaveAttribute(
      'aria-current',
      'true',
    );
    const keys = await states();
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(body).toBeFocused();
    await expect.poll(caret).toBe(before);
    await openLineMenu(page, body.locator('pre'));
    await expect(menu).toBeVisible();
    expect(await states()).toEqual(keys);
    await page.keyboard.press('Escape');
    await expect(body).toBeFocused();
    await expect.poll(caret).toBe(before);
    expect(await read()).toBe(original);
  });
}

test('table context keeps cell selection, movement, alignment and guarded deletion available', async ({
  page,
}) => {
  test.setTimeout(60000);
  const { body, read } = await fixture(
    page,
    '| A | B |\n| --- | --- |\n| 甲 | 乙 |\n| 丙 | 丁 |\n\n正文',
  );
  const table = body.locator('table');
  const row = table.locator('tr');
  const command = async (action: string) => {
    const target = table.locator('td p').filter({ hasText: '甲' });
    await placeCaret(target);
    await page.getByTestId('live-command-table').click();
    const menu = page.getByTestId('live-table-menu');
    await expect(menu).toBeVisible();
    await menu.getByTestId('live-command-' + action).click();
    await expect(menu).toBeHidden();
  };
  await command('selectTableRow');
  await expect(table.locator('.selectedCell')).toHaveCount(2);
  await command('selectTableColumn');
  await expect(table.locator('.selectedCell')).toHaveCount(3);
  await command('moveRowDown');
  await expect(row.last()).toContainText('甲');
  await command('moveRowUp');
  await expect(row.nth(1)).toContainText('甲');
  await command('moveColumnRight');
  await expect(table.locator('th').last()).toHaveText('A');
  await command('moveColumnLeft');
  await expect(table.locator('th').first()).toHaveText('A');
  for (const direction of ['Left', 'Center', 'Right']) {
    await command('alignColumn' + direction);
    await expect(table.locator('th').first()).toHaveAttribute(
      'data-align',
      direction.toLowerCase(),
    );
  }
  await command('addRowBefore');
  await expect(row).toHaveCount(4);
  await command('addColumnBefore');
  await expect(table.locator('th')).toHaveCount(3);
  await command('deleteRow');
  await expect(row).toHaveCount(3);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(row).toHaveCount(4);
  await command('deleteColumn');
  await expect(table.locator('th')).toHaveCount(2);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(table.locator('th')).toHaveCount(3);
  await command('deleteTable');
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(table).toBeVisible();
  await command('deleteTable');
  await dialog.getByRole('button', { name: 'Delete table' }).click();
  await expect(table).toHaveCount(0);
  await expect.poll(read).toBe('正文');
});
