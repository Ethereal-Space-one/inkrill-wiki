import test, { type Locator, type Page, expect } from '@playwright/test';
import { browserFetch, expectOk, pageByPathUrl } from '../helpers/api';
import {
  loginEditor,
  openFixture,
  openLineMenu,
  placeCaret,
  source,
  visualName,
} from '../helpers/visualEditor';
import { toAppPath } from '../pages/appPath';

const numbered = '4. Alpha\n5. Bravo\n6. Charlie';

async function formatLine(page: Page, target: Locator, action: string) {
  const menu = await openLineMenu(page, target);
  await menu.getByTestId(`visual-line-format-${action}`).click();
  await expect(menu).toBeHidden();
}

async function blockFormat(page: Page, name: RegExp) {
  await page.getByRole('button', { name: /^(Block formats|段落格式)$/ }).click();
  await page.getByRole('menuitem', { name }).click();
}

async function expectOrdinals(editor: Locator, labels: string[]) {
  await expect
    .poll(() =>
      editor
        .locator('li[data-ordered-number]')
        .evaluateAll((items) => items.map((item) => item.getAttribute('data-ordered-number'))),
    )
    .toEqual(labels);
}

async function expectBulletMarkers(content: Locator, markers: string[]) {
  await expect
    .poll(() =>
      content.locator('ul > li').evaluateAll((items) =>
        items.map((item) =>
          getComputedStyle(item)
            .listStyleType.replace(/^["']|["']$/g, '')
            .trimEnd(),
        ),
      ),
    )
    .toEqual(markers);
}

function listItem(editor: Locator, text: string) {
  return editor.getByText(text, { exact: true }).locator('xpath=ancestor::li[1]');
}

async function selectListRange(editor: Locator, from: string, to: string, toStart = false) {
  await editor.evaluate(
    (host, selection) => {
      const rows = [...host.querySelectorAll('p')];
      const start = rows.find((row) => row.textContent === selection.from);
      const end = rows.find((row) => row.textContent === selection.to);
      if (!start?.firstChild || !end?.firstChild)
        throw new Error('Missing list rows for selection');
      (host as HTMLElement).focus({ preventScroll: true });
      window
        .getSelection()
        ?.setBaseAndExtent(
          start.firstChild,
          0,
          end.firstChild,
          selection.toStart ? 0 : end.textContent.length,
        );
      return new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      });
    },
    { from, to, toStart },
  );
}

test.describe('Visual list and format regression', () => {
  test.skip(process.env.E2E_VISUAL_EDITOR !== '1', 'Start the server with visual editing enabled');
  test.beforeEach(async ({ page }) => loginEditor(page));

  test('E03 unordered floral markers distinguish levels in the editor, preview and reader', async ({
    page,
  }) => {
    const markdown = [
      '- First level',
      '  - Second level',
      '    - Third level',
      '      - Fourth level',
      '  - [x] Checked task',
      '  1. Ordered item',
      '     - Bullet beneath an ordered item',
      '- Independent first-level item',
    ].join('\n');
    const markers = ['✿', '❀', '❁', '✿', 'none', '❁', '✿'];
    const { editor, slug } = await openFixture(page, markdown);
    await expectBulletMarkers(editor, markers);
    await expect(editor.getByRole('checkbox')).toBeChecked();
    await expectOrdinals(editor, ['1']);

    expect(await source(page)).toBe(markdown);
    const preview = page.locator('.markdown-editor__preview');
    await expect(preview).toBeVisible();
    await expectBulletMarkers(preview, markers);
    await expect(preview.getByRole('checkbox')).toBeChecked();
    await expectOrdinals(preview, ['1']);

    await page.goto(toAppPath(`/${slug}`));
    const reader = page.locator('.page-viewer__content');
    await expectBulletMarkers(reader, markers);
    await expect(reader.getByRole('checkbox')).toBeChecked();
    await expectOrdinals(reader, ['1']);
  });

  test('E03 unordered floral markers follow Tab indentation and Shift+Tab outdent', async ({
    page,
  }) => {
    const markdown = '- First\n- Second\n- Third';
    const { editor } = await openFixture(page, markdown);
    const second = editor.getByText('Second', { exact: true });
    await expectBulletMarkers(editor, ['✿', '✿', '✿']);
    await placeCaret(second);
    await page.keyboard.press('Tab');
    await expectBulletMarkers(editor, ['✿', '❀', '✿']);
    await placeCaret(second);
    await page.keyboard.press('Shift+Tab');
    await expectBulletMarkers(editor, ['✿', '✿', '✿']);
    expect(await source(page)).toBe(markdown);
  });

  for (const [kind, markdown, expected, presses] of [
    ['bullet', '- Alpha\n- B\n- Charlie', '- Alpha\n- Charlie', 3],
    ['nested bullet', '- Alpha\n  - B\n- Charlie', '- Alpha\n- Charlie', 4],
    ['task', '- [ ] Alpha\n- [x] B\n- [x] Charlie', '- [ ] Alpha\n- [x] Charlie', 3],
    ['nested task', '- [x] Alpha\n  - [x] B\n- [ ] Charlie', '- [x] Alpha\n- [ ] Charlie', 4],
  ] as const) {
    test(
      'E03 deleting a ' + kind + ' row keeps its siblings in one list on save',
      async ({ page }) => {
        const { editor, slug } = await openFixture(page, markdown);
        await placeCaret(editor.getByText('B', { exact: true }));
        for (let i = 0; i < presses; i++) await page.keyboard.press('Backspace');
        await expect(editor.locator('ul')).toHaveCount(1);
        await expect(editor.locator('li p')).toHaveText(['Alpha', 'Charlie']);
        const save = page.getByTestId('save-page-button');
        await save.click();
        await expect(save).toBeDisabled();

        await page.goto(toAppPath('/' + slug));
        await expect(page.locator('.page-viewer__content ul')).toHaveCount(1);
        await page.goto(toAppPath('/e/' + slug));
        expect(await source(page)).toBe(expected);
      },
    );
  }

  for (const row of ['Alpha', 'Bravo', 'Charlie']) {
    test(`E03 restores a custom-start numbered list after removing and reapplying ${row}`, async ({
      page,
    }) => {
      const { editor } = await openFixture(page, numbered);
      await placeCaret(editor.getByText(row, { exact: true }), 0);
      await page.keyboard.press('Backspace');
      const plain = editor.locator(':scope > p');
      await expect(plain).toHaveText(row);
      await expectOrdinals(editor, ['4', '5']);
      await formatLine(page, plain, 'orderedList');
      await expect(editor.locator(':scope > ol')).toHaveCount(1);
      await expectOrdinals(editor, ['4', '5', '6']);
      expect(await source(page)).toBe(numbered);
    });
  }

  test('E03 restores a sole custom ordinal through a heading', async ({ page }) => {
    const { editor } = await openFixture(page, '14. Alone');
    await formatLine(page, editor.getByText('Alone', { exact: true }), 'heading3');
    const heading = editor.getByRole('heading', { name: 'Alone', level: 3 });
    await expect(heading).toBeVisible();
    await formatLine(page, heading, 'orderedList');
    await expectOrdinals(editor, ['14']);
    expect(await source(page)).toBe('14. Alone');
  });

  for (const [original, row, groups] of [
    ['4. Alpha\n\n5) Independent\n6) Other row', 'Independent', ['4', '5']],
    [`${numbered}\n\n20) Independent\n21) Other row`, 'Charlie', ['4', '20']],
  ] as const) {
    test(`E03 preserves the independently authored ${groups[1]}. list when reapplying a nearby row`, async ({
      page,
    }) => {
      const { editor } = await openFixture(page, original);
      await placeCaret(editor.getByText(row, { exact: true }), 0);
      await page.keyboard.press('Backspace');
      await formatLine(page, editor.locator(':scope > p'), 'orderedList');
      const lists = editor.locator(':scope > ol');
      await expect(lists).toHaveCount(2);
      await expect(lists.first()).toHaveAttribute('start', groups[0]);
      await expect(lists.last()).toHaveAttribute('start', groups[1]);
      await expect(lists.last().locator('li')).toHaveText(['Independent', 'Other row']);
      expect(await source(page)).toBe(original);
    });
  }

  for (const [replacement, selector] of [
    ['bulletList', ':scope > ul > li'],
    ['taskList', ':scope > ul > li.visual-editor__task'],
    ['heading3', ':scope > h3'],
    ['quote', ':scope > blockquote > p'],
  ] as const) {
    test(`E04 round-trips only the middle numbered item through ${replacement}`, async ({
      page,
    }) => {
      const { editor } = await openFixture(page, numbered);
      const target = editor.getByText('Bravo', { exact: true });
      await formatLine(page, target, replacement);
      await expect(editor.locator(selector)).toHaveText('Bravo');
      await expectOrdinals(editor, ['4', '5']);
      await formatLine(page, target, 'orderedList');
      await expectOrdinals(editor, ['4', '5', '6']);
      expect(await source(page)).toBe(numbered);
    });
  }

  for (const [key, blankRemains] of [
    ['Enter', true],
    ['Backspace', false],
  ] as const) {
    test(`E03 ${key} on an empty numbered item renumbers the remaining rows`, async ({ page }) => {
      const { editor } = await openFixture(page, '4. Alpha\n5.\n6. Charlie');
      await placeCaret(editor.locator('ol li p').nth(1), 0);
      await page.keyboard.press(key);
      const paragraph = editor.locator(':scope > p');
      await expect(paragraph).toHaveCount(1);
      if (!blankRemains) await page.keyboard.press('Backspace');
      await expect(paragraph).toHaveCount(blankRemains ? 1 : 0);
      await expectOrdinals(editor, ['4', '5']);
      expect(await source(page)).toBe(
        blankRemains ? '4. Alpha\n\n5) Charlie' : '4. Alpha\n5. Charlie',
      );
    });
  }

  test('E04 Slash restores an empty numbered row without saving command text', async ({ page }) => {
    const { editor } = await openFixture(page, '4. Alpha\n5.\n6. Charlie');
    await placeCaret(editor.locator('ol li p').nth(1), 0);
    await page.keyboard.press('Backspace');
    const blank = editor.locator(':scope > p');
    await expect(blank).toBeVisible();
    await placeCaret(blank, 0);
    await page.keyboard.type('/');
    await page.getByRole('option', { name: /^(Numbered list|有序列表)$/ }).click();
    await expectOrdinals(editor, ['4', '5', '6']);
    await expect(editor).toBeFocused();
    await page.keyboard.insertText('Bravo');
    expect(await source(page)).toBe(numbered);
  });

  test('E03 edits and restores a cleared numbered row with its original child list', async ({
    page,
  }) => {
    const original = '4. Alpha\n5. Bravo\n\n   - Child detail\n6. Charlie';
    const { editor } = await openFixture(page, original);
    await placeCaret(editor.getByText('Bravo', { exact: true }), 0);
    await page.keyboard.press('Backspace');
    const plain = editor.locator(':scope > p');
    await expect(plain).toHaveText('Bravo');
    await placeCaret(plain);
    await page.keyboard.insertText(' edited');
    await formatLine(page, plain, 'orderedList');
    await expectOrdinals(editor, ['4', '5', '6']);
    await expect(listItem(editor, 'Bravo edited').locator('ul > li')).toHaveText('Child detail');
    const markdown = await source(page);
    expect(markdown.replace(/\n{2,}/g, '\n')).toBe(
      original.replace('Bravo', 'Bravo edited').replace(/\n{2,}/g, '\n'),
    );
  });

  test('E03 preserves a custom nested list when moving a numbered child out and back', async ({
    page,
  }) => {
    const original = '4. Alpha\n\n   3. Bravo\n   4. Charlie\n\n5. Delta';
    const { editor } = await openFixture(page, original);
    await expectOrdinals(editor, ['4', '4.3', '4.4', '5']);
    const child = editor.getByText('Charlie', { exact: true });
    await placeCaret(child, 0);
    await page.keyboard.press('Backspace');
    await expectOrdinals(editor, ['4', '4.3', '5', '6']);
    await placeCaret(child, 0);
    await page.keyboard.press('Tab');
    await expectOrdinals(editor, ['4', '4.3', '4.4', '5']);
    expect(await source(page)).toBe(original);
  });

  test('E03 Tab excludes the following item at a selection boundary', async ({ page }) => {
    const { editor } = await openFixture(page, `${numbered}\n7. Delta`);
    await selectListRange(editor, 'Bravo', 'Charlie', true);
    await page.keyboard.press('Tab');
    await expectOrdinals(editor, ['4', '4.1', '5', '6']);
    await expect(listItem(editor, 'Alpha').locator('ol > li')).toHaveText('Bravo');
    await expect(editor.locator(':scope > ol > li').nth(1)).toHaveText('Charlie');
  });

  test('E03 restores all selected rows as one numbered list via the toolbar', async ({ page }) => {
    const original = `${numbered}\n7. Delta`;
    const { editor } = await openFixture(page, original);
    await selectListRange(editor, 'Bravo', 'Charlie');
    await blockFormat(page, /^(Paragraph|正文)$/);
    await expect(editor.locator(':scope > p')).toHaveText(['Bravo', 'Charlie']);
    await selectListRange(editor, 'Bravo', 'Charlie');
    await blockFormat(page, /^(Numbered list|有序列表)$/);
    await expect(editor.locator(':scope > ol')).toHaveCount(1);
    await expectOrdinals(editor, ['4', '5', '6', '7']);
    expect(await source(page)).toBe(original);
  });

  test('E03 nests consecutive numbered rows, lifts one with Shift+Tab and preserves the result on save', async ({
    page,
  }) => {
    const { editor, slug } = await openFixture(page, '1. Alpha\n2. Bravo\n3. Charlie\n4. Delta');
    for (const row of ['Bravo', 'Charlie']) {
      await placeCaret(editor.getByText(row, { exact: true }));
      await page.keyboard.press('Tab');
    }
    await expectOrdinals(editor, ['1', '1.1', '1.2', '2']);
    await placeCaret(editor.getByText('Charlie', { exact: true }));
    await page.keyboard.press('Shift+Tab');
    await expectOrdinals(editor, ['1', '1.1', '2', '3']);
    const markdown = await source(page);
    expect(markdown).toMatch(/^1\. Alpha\n +1\. Bravo\n2\. Charlie\n3\. Delta$/);
    await page
      .getByRole('button', { name: /^(Save|保存)(?:\s|$)/ })
      .first()
      .click();
    await expect
      .poll(async () => {
        const pageData = expectOk(
          await browserFetch<{ content: string }>(page, pageByPathUrl(slug)),
          'load the saved numbered list',
        );
        return pageData.content;
      })
      .toBe(markdown);
    await page.goto(toAppPath(`/${slug}`));
    const reader = page.locator('.page-viewer__content');
    await expectOrdinals(reader, ['1', '1.1', '2', '3']);
    // Computed content may expose adjacent strings separately or retain attr().
    await expect
      .poll(() =>
        reader
          .locator('li[data-ordered-number="1.1"]')
          .evaluate((item) => getComputedStyle(item, '::marker').content.replace(/"\s+"/g, '')),
      )
      .toMatch(/^"1\.1\.\s*"$|^attr\(data-ordered-number\b/);
    await page.goto(toAppPath(`/e/${slug}`));
    await page.getByRole('tab', { name: visualName }).click();
    await expectOrdinals(editor, ['1', '1.1', '2', '3']);
    expect(await source(page)).toBe(markdown);
  });

  test('E03 Markdown Backspace and typing restore one list after clearing an empty marker', async ({
    page,
  }) => {
    const { editor } = await openFixture(page, '9. Alpha\n10.\n11. Charlie');
    await source(page);
    const row = page.locator('.cm-content .cm-line').nth(1);
    await placeCaret(row);
    await page.keyboard.press('Backspace');
    expect(await source(page)).toBe('9. Alpha\n\n10. Charlie');
    await placeCaret(row, 0);
    await page.keyboard.insertText('10. Bravo');
    await page.getByRole('tab', { name: visualName }).click();
    await expect(editor.locator(':scope > ol')).toHaveCount(1);
    await expectOrdinals(editor, ['9', '10', '11']);
    // Source mode preserves literal markers. A contiguous ordered list renders
    // ordinals from the first marker even when later numbers repeat.
    expect(await source(page)).toBe('9. Alpha\n10. Bravo\n10. Charlie');
  });

  test('E03 Markdown Tab continues custom child numbering', async ({ page }) => {
    const { editor } = await openFixture(page, '4. Parent\n\n   8. Child\n5. Next');
    await source(page);
    await placeCaret(page.locator('.cm-content .cm-line').filter({ hasText: 'Next' }));
    await page.keyboard.press('Tab');
    expect(await source(page)).toMatch(/\n[ \t]+9\. Next$/);
    await page.getByRole('tab', { name: visualName }).click();
    await expectOrdinals(editor, ['4', '4.8', '4.9']);
  });

  test('E04 row format acts on the hovered row instead of the current caret', async ({ page }) => {
    const { editor } = await openFixture(page, 'Keep before\n\nChange this\n\nKeep after');
    await placeCaret(editor.getByText('Keep before', { exact: true }));
    const handle = page.getByTestId('visual-line-handle');
    const target = editor.getByText('Change this', { exact: true });
    await target.hover();
    await expect(handle).toBeHidden();
    await formatLine(page, target, 'heading4');
    await expect(editor.locator('h4')).toHaveText('Change this');
    await expect(editor.locator(':scope > p')).toHaveText(['Keep before', 'Keep after']);
    expect(await source(page)).toBe('Keep before\n\n#### Change this\n\nKeep after');
  });

  test('E04 the row menu adds an unchecked sibling without moving the nested children', async ({
    page,
  }) => {
    const { editor } = await openFixture(
      page,
      '- [x] Parent\n  - [x] Target\n    - Child\n  - [x] Last',
    );
    const menu = await openLineMenu(page, editor.getByText('Target', { exact: true }));
    await menu.getByTestId('visual-line-insert-below').click();
    await expect(editor).toBeFocused();
    await page.keyboard.insertText('New sibling');
    const target = listItem(editor, 'Target');
    const added = listItem(editor, 'New sibling');
    await expect(target.locator(':scope > input')).toBeChecked();
    await expect(target.locator('ul > li')).toHaveText('Child');
    await expect(added.locator(':scope > input')).not.toBeChecked();
    await expect(listItem(editor, 'Last').locator(':scope > input')).toBeChecked();
    expect(await source(page)).toBe(
      '- [x] Parent\n  - [x] Target\n    - Child\n  - [ ] New sibling\n  - [x] Last',
    );
  });

  test('E04 keyboard opens the current row menu and Escape leaves the document clean', async ({
    page,
  }) => {
    const original = 'Keep before\n\nKeyboard target';
    const { editor } = await openFixture(page, original);
    await placeCaret(editor.getByText('Keyboard target', { exact: true }));
    await page.keyboard.press('Shift+F10');
    const menu = page.getByTestId('visual-line-menu');
    await expect(menu).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(editor).toBeFocused();
    await expect(page.getByRole('button', { name: /^(Undo|撤销)$/ })).toBeDisabled();
    expect(await source(page)).toBe(original);
  });

  test('E06 edit order survives two mode switches, and a new edit clears redo', async ({
    page,
  }) => {
    const initial = '## Title\n\nKeep this';
    const { editor } = await openFixture(page, initial);
    await source(page);
    const markdown = page.locator('.cm-content');
    await placeCaret(markdown.locator('.cm-line').first());
    await page.keyboard.insertText(' updated');
    expect(await source(page)).toBe('## Title updated\n\nKeep this');
    await page.getByRole('tab', { name: visualName }).click();
    await formatLine(page, editor.getByRole('heading', { name: 'Title updated' }), 'heading1');
    expect(await source(page)).toBe('# Title updated\n\nKeep this');

    await expect(markdown).toBeFocused();
    await page.keyboard.press('ControlOrMeta+z');
    await expect(markdown.locator('.cm-line').first()).toHaveText('## Title updated');
    await expect(markdown).toBeFocused();
    await page.keyboard.press('ControlOrMeta+z');
    await expect(markdown.locator('.cm-line').first()).toHaveText('## Title');
    await page.getByRole('tab', { name: visualName }).click();
    await expect(editor).toBeFocused();
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect(editor.locator('h2')).toHaveText('Title updated');
    await formatLine(page, editor.locator('h2'), 'heading3');
    await expect(page.getByRole('button', { name: /^(Redo|重做)$/ })).toBeDisabled();
    expect(await source(page)).toBe('### Title updated\n\nKeep this');
  });
});
