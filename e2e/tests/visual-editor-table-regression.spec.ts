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

const sampleTable =
  '| Name | Count | Notes |\n| :--- | ---: | --- |\n| Apple | 10 | A |\n| Pear | 20 | B |';
const tableLabel = /^(Table|表格)$/;
const tableSizeLabel = /^(Table size|表格尺寸)$/;
const rowActions = /^(Row actions|行操作)$/;
const columnActions = /^(Column actions|列操作)$/;

function tableSize(page: Page) {
  return page.getByRole('dialog', { name: tableSizeLabel });
}

function sizeButton(page: Page, size: number) {
  return tableSize(page).getByRole('button', {
    name: new RegExp(`^(${size} rows × ${size} columns|${size}\\s*行\\s*×\\s*${size}\\s*列)$`),
  });
}

async function expectTableSize(table: Locator, rows: number, columns: number) {
  await expect(table.locator('tr')).toHaveCount(rows);
  await expect(table.locator('th')).toHaveCount(columns);
  await expect(table.locator('td')).toHaveCount((rows - 1) * columns);
}

function edgeHandle(page: Page, actions: RegExp) {
  return page
    .getByRole('button', { name: actions })
    .and(page.locator('.visual-editor__table-handle'));
}

async function chooseTableAction(page: Page, actions: RegExp, item: RegExp) {
  await edgeHandle(page, actions).click();
  await page.getByRole('menuitem', { name: item }).click();
}

function activeCell(page: Page) {
  return page.evaluate(
    () => window.getSelection()?.anchorNode?.parentElement?.closest('td,th')?.textContent,
  );
}

async function selectRectangle(page: Page, start: Locator, end: Locator) {
  await end.scrollIntoViewIfNeeded();
  const [from, to] = await Promise.all([start.boundingBox(), end.boundingBox()]);
  if (!from || !to) throw new Error('Both table cells must be visible for drag selection');
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 });
  await page.mouse.up();
}

function columnWidths(table: Locator) {
  return table
    .locator('colgroup > col')
    .evaluateAll((columns) =>
      columns.map(
        (column) => Number.parseInt((column as HTMLTableColElement).style.width, 10) || 0,
      ),
    );
}

async function dragColumnBoundary(page: Page, header: Locator, distance: number) {
  await header.scrollIntoViewIfNeeded();
  const bounds = await header.boundingBox();
  if (!bounds) throw new Error('The column header must be visible before resizing');
  const x = bounds.x + bounds.width - 2;
  const y = bounds.y + bounds.height / 2;
  await page.mouse.move(x, y);
  await expect(header.locator('.column-resize-handle')).toBeVisible();
  await page.mouse.down();
  await page.mouse.move(x + distance, y, { steps: 10 });
  await page.mouse.up();
  return bounds.width;
}

function tableMarkdownCells(markdown: string) {
  return markdown
    .split('\n')
    .filter((line) => line.startsWith('|'))
    .map((line) =>
      line
        .split('|')
        .slice(1, -1)
        .map((cell) => cell.trim()),
    );
}

async function paste(editor: Locator, clipboard: Record<string, string>) {
  await editor.evaluate((root, entries) => {
    const data = new DataTransfer();
    for (const [type, value] of Object.entries(entries)) data.setData(type, value);
    const event = new ClipboardEvent('paste', { bubbles: true, cancelable: true });
    // Firefox takes synthetic clipboard data from the dispatched property.
    Object.defineProperty(event, 'clipboardData', { value: data });
    root.dispatchEvent(event);
  }, clipboard);
}

async function storedPage(page: Page, slug: string) {
  return expectOk(
    await browserFetch<{ id: string; content: string }>(page, pageByPathUrl(slug)),
    'read saved table',
  );
}

async function revisions(page: Page, id: string) {
  return expectOk(
    await browserFetch<{ revisions: { id: string }[] }>(page, `/api/pages/${id}/revisions`),
    'read table revisions',
  ).revisions;
}

test.describe('Visual editor table regression', () => {
  test.skip(process.env.E2E_VISUAL_EDITOR !== '1', 'Start the server with visual editing enabled');

  test.beforeEach(async ({ page }) => {
    await loginEditor(page);
    expectOk(
      await browserFetch(page, '/api/user-settings', { method: 'PUT', body: { autoSave: false } }),
      'disable autosave',
    );
  });

  test('E05 slash table picker inserts three rows including the header between paragraphs', async ({
    page,
  }) => {
    const { editor } = await openFixture(page, 'Before\n\nAfter');
    await placeCaret(editor.getByText('Before', { exact: true }));
    await page.keyboard.press('Enter');
    await page.keyboard.insertText('/table');
    await page.getByRole('option', { name: tableLabel }).click();
    await expect(tableSize(page)).toBeVisible();
    await sizeButton(page, 3).click();
    await expect(tableSize(page)).toBeHidden();

    const table = editor.getByRole('table');
    await expectTableSize(table, 3, 3);
    await expect(editor).toBeFocused();
    await page.keyboard.insertText('First header');
    await expect(table.locator('th').first()).toHaveText('First header');
    await expect(editor.locator(':scope > p')).toHaveText(['Before', 'After']);

    const markdown = await source(page);
    expect(markdown).toMatch(/^Before\n\n\| First header\s*\|/);
    expect(markdown).toMatch(/\n\nAfter$/);
    expect(markdown).not.toContain('/table');
  });

  test('E05 line menu opens the size picker and confirms dimensions by keyboard', async ({
    page,
  }) => {
    const { editor } = await openFixture(page, 'Neighbor');
    const line = editor.getByText('Neighbor', { exact: true });
    const toolbar = page.getByRole('toolbar');
    await expect(
      toolbar.getByRole('button', { name: /^(Link|Image|Attachment|Table|链接|图片|附件|表格)$/ }),
    ).toHaveCount(0);
    await toolbar.getByRole('button', { name: /^(Block formats|段落格式)$/ }).click();
    await expect(page.getByRole('menuitem', { name: /^(Paragraph|正文)$/ })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: tableLabel })).toHaveCount(0);
    await page.keyboard.press('Escape');

    const menu = await openLineMenu(page, line);
    await menu.getByRole('menuitem', { name: tableLabel }).click();
    await expect(tableSize(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(tableSize(page)).toBeHidden();
    await expect(editor.getByRole('table')).toHaveCount(0);

    await (await openLineMenu(page, line)).getByRole('menuitem', { name: tableLabel }).click();
    await expect(
      tableSize(page).getByRole('button', { name: /^(2 rows × 3 columns|2 行 × 3 列)$/ }),
    ).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    await expect(sizeButton(page, 2)).toBeFocused();
    await page.keyboard.press('Enter');
    await expectTableSize(editor.getByRole('table'), 2, 2);
    // A table inserted after the last paragraph leaves an empty typing line at the end.
    await expect(editor.locator(':scope > p')).toHaveText(['Neighbor', '']);
    await expect(editor.locator(':scope > p:first-child')).toHaveText('Neighbor');
    await expect(editor.locator(':scope > p:last-child')).toHaveText('');
  });

  test('E05 row and column handles select a band; the commands move data and align a column', async ({
    page,
  }) => {
    const otherMarkdown = '| Untouched | Control |\n| --- | --- |\n| Other | Keep |';
    const { editor } = await openFixture(page, `${otherMarkdown}\n\nNeighbor\n\n${sampleTable}`);
    const otherTable = editor.getByRole('table').first();
    const table = editor.getByRole('table').last();
    const target = table.getByText('10', { exact: true });
    await placeCaret(editor.getByText('Neighbor', { exact: true }));
    await expect(page.getByRole('button', { name: rowActions })).toHaveCount(0);
    await expect(page.getByRole('button', { name: columnActions })).toHaveCount(0);
    await placeCaret(target);
    const toolbar = page.getByRole('toolbar');
    await expect(
      toolbar.getByRole('button', {
        name: /^(Row actions|Column actions|Delete table|行操作|列操作|删除表格)$/,
      }),
    ).toHaveCount(0);
    const [tableBox, rowBox, columnBox] = await Promise.all([
      table.boundingBox(),
      edgeHandle(page, rowActions).boundingBox(),
      edgeHandle(page, columnActions).boundingBox(),
    ]);
    if (!tableBox || !rowBox || !columnBox)
      throw new Error('The current table and both edge handles must be visible');
    expect(rowBox.x).toBeLessThan(tableBox.x);
    expect(columnBox.y).toBeLessThan(tableBox.y);

    await placeCaret(target, 0);
    await page.keyboard.press('Shift+ArrowRight');
    await page.keyboard.press('Shift+ArrowRight');
    await chooseTableAction(page, rowActions, /^(Link|链接)$/);
    const linkDialog = page.getByRole('dialog', { name: /^(Insert Link|插入链接)$/i });
    await expect(linkDialog.getByLabel(/^(Display text|显示文本)$/i)).toHaveValue('10');
    await page.keyboard.press('Escape');
    await expect(linkDialog).toBeHidden();
    await placeCaret(target);

    await page.keyboard.press('Shift+F10');
    const selectRow = /^(Select row|选择整行)$/;
    const selectColumn = /^(Select column|选择整列)$/;
    await expect(page.getByRole('menuitem', { name: selectRow })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menuitem', { name: selectRow })).toBeHidden();
    await expect(editor).toBeFocused();

    await chooseTableAction(page, rowActions, selectRow);
    await expect(table.locator('.selectedCell')).toHaveText(['Apple', '10', 'A']);
    await expect(otherTable.locator('.selectedCell')).toHaveCount(0);
    await chooseTableAction(page, rowActions, /^(Move row down|下移行)$/);
    await expect(table.locator('tr > :first-child')).toHaveText(['Name', 'Pear', 'Apple']);
    await chooseTableAction(page, columnActions, selectColumn);
    await expect(table.locator('.selectedCell')).toHaveCount(3);

    await placeCaret(target);
    await chooseTableAction(page, columnActions, selectColumn);
    await expect(table.locator('.selectedCell')).toHaveText(['Count', '20', '10']);
    await expect(otherTable.locator('.selectedCell')).toHaveCount(0);
    await chooseTableAction(page, columnActions, /^(Move column left|左移列)$/);
    await expect(table.locator('th')).toHaveText(['Count', 'Name', 'Notes']);
    await expect(table.locator('tr > :first-child')).toHaveText(['Count', '20', '10']);
    await expect(table.locator('th').first()).toHaveAttribute('data-align', 'right');

    await placeCaret(target);
    await chooseTableAction(page, columnActions, /^(Center column|整列居中)$/);
    await expect(table.locator('th').first()).toHaveAttribute('data-align', 'center');
    await expect(table.locator('th').nth(1)).toHaveAttribute('data-align', 'left');
    await expect(editor.locator(':scope > p')).toHaveText('Neighbor');
    await expect(otherTable.locator('th')).toHaveText(['Untouched', 'Control']);
    await expect(otherTable.locator('td')).toHaveText(['Other', 'Keep']);

    await selectRectangle(page, table.locator('th').first(), table.locator('td').last());
    await expect(table.locator('.selectedCell')).toHaveCount(9);
    await edgeHandle(page, rowActions).click();
    await expect(page.getByRole('menuitem', { name: /^(Delete row|删除行)$/ })).toBeDisabled();
    await page.keyboard.press('Escape');
    await edgeHandle(page, columnActions).click();
    await expect(page.getByRole('menuitem', { name: /^(Delete column|删除列)$/ })).toBeDisabled();
    await page.keyboard.press('Escape');

    const markdown = await source(page);
    expect(markdown.startsWith(`${otherMarkdown}\n\nNeighbor\n\n`)).toBe(true);
    expect(markdown).toMatch(/\n\n\| Count\s*\| Name\s*\| Notes\s*\|\n\| :[-]+: /);
  });

  test('E05 Backspace clears a rectangle without dropping rows, and Tab traverses the table', async ({
    page,
  }) => {
    const { editor } = await openFixture(page, sampleTable);
    const table = editor.getByRole('table');
    await selectRectangle(
      page,
      table.getByRole('cell', { name: 'Apple', exact: true }),
      table.getByRole('cell', { name: '20', exact: true }),
    );
    await expect(table.locator('.selectedCell')).toHaveText(['Apple', '10', 'Pear', '20']);
    await page.keyboard.press('Backspace');
    await expectTableSize(table, 3, 3);
    await expect(table.locator('td')).toHaveText(['', '', 'A', '', '', 'B']);
    await expect(table.locator('th')).toHaveText(['Name', 'Count', 'Notes']);

    await page.keyboard.press('ControlOrMeta+z');
    await expect(table.locator('td')).toHaveText(['Apple', '10', 'A', 'Pear', '20', 'B']);
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect(table.locator('td')).toHaveText(['', '', 'A', '', '', 'B']);
    await page.keyboard.press('ControlOrMeta+z');
    await expect(table.locator('td')).toHaveText(['Apple', '10', 'A', 'Pear', '20', 'B']);

    await placeCaret(table.getByText('10', { exact: true }));
    await page.keyboard.press('Tab');
    await expect.poll(() => activeCell(page)).toBe('A');
    await page.keyboard.press('Shift+Tab');
    await expect.poll(() => activeCell(page)).toBe('10');
    expect(await source(page)).toBe(sampleTable);
  });

  test('E05 column resize survives undo, Markdown, reopen and history, with an automatic reset', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1920, height: 1000 });
    const initial = `Before\n\n${sampleTable}\n\nAfter`;
    const { editor, slug } = await openFixture(page, initial);
    const table = editor.getByRole('table');
    const { id } = await storedPage(page, slug);
    const initialRevisionIds = new Set((await revisions(page, id)).map((revision) => revision.id));
    const headers = table.locator('th');
    await expect.poll(() => columnWidths(table)).toEqual([0, 0, 0]);
    await placeCaret(headers.first().locator('p'));
    const initialLayout = await headers.evaluateAll((cells) =>
      cells.map((cell) => cell.getBoundingClientRect().width),
    );

    const firstBefore = await dragColumnBoundary(page, headers.first(), 100);
    await expect.poll(async () => (await columnWidths(table))[0]).toBeGreaterThan(firstBefore + 80);
    const firstDragWidths = await columnWidths(table);
    const firstDragLayout = await headers.evaluateAll((cells) =>
      cells.map((cell) => cell.getBoundingClientRect().width),
    );
    for (const column of [1, 2]) {
      expect(Math.abs(firstDragWidths[column] - initialLayout[column])).toBeLessThanOrEqual(3);
      expect(Math.abs(firstDragLayout[column] - initialLayout[column])).toBeLessThanOrEqual(3);
    }

    const measureTable = () => table.evaluate((element) => element.getBoundingClientRect().width);
    const tableWidthBeforeShrink = await measureTable();
    const rightBeforeShrink = await dragColumnBoundary(page, headers.last(), -60);
    await expect
      .poll(async () => (await columnWidths(table))[2])
      .toBeLessThan(rightBeforeShrink - 50);
    expect((await columnWidths(table)).slice(0, 2)).toEqual(firstDragWidths.slice(0, 2));
    await expect.poll(measureTable).toBeLessThan(tableWidthBeforeShrink - 50);
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(() => columnWidths(table)).toEqual(firstDragWidths);

    const rightBefore = await dragColumnBoundary(page, headers.last(), 300);
    await expect
      .poll(async () => (await columnWidths(table))[2])
      .toBeGreaterThan(rightBefore + 280);
    const widths = await columnWidths(table);
    expect(widths.slice(0, 2)).toEqual(firstDragWidths.slice(0, 2));

    const wrapper = table.locator('xpath=..');
    await expect
      .poll(() => wrapper.evaluate((element) => element.scrollWidth - element.clientWidth))
      .toBeGreaterThan(0);
    await expect
      .poll(() =>
        wrapper.evaluate((element) => {
          element.scrollLeft = element.scrollWidth;
          return element.scrollLeft;
        }),
      )
      .toBeGreaterThan(0);
    await expect(editor).toBeFocused();
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(() => columnWidths(table)).toEqual(firstDragWidths);
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(() => columnWidths(table)).toEqual([0, 0, 0]);
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect.poll(() => columnWidths(table)).toEqual(firstDragWidths);
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect.poll(() => columnWidths(table)).toEqual(widths);

    const markdown = await source(page);
    const marker = `<!-- leafwiki:table-widths=${widths.join(',')} -->`;
    expect(markdown).toMatch(new RegExp(`\\|\\n${marker}\\n\\nAfter$`));
    expect(markdown).toMatch(/^Before\n\n\|/);
    const cells = tableMarkdownCells(markdown);
    expect([cells[0], cells[2], cells[3]]).toEqual([
      ['Name', 'Count', 'Notes'],
      ['Apple', '10', 'A'],
      ['Pear', '20', 'B'],
    ]);
    expect(cells[1]).toEqual([
      expect.stringMatching(/^:-{3,}$/),
      expect.stringMatching(/^-{3,}:$/),
      expect.stringMatching(/^-{3,}$/),
    ]);
    await page.getByRole('tab', { name: visualName }).click();
    await expect.poll(() => columnWidths(table)).toEqual(widths);

    const save = page.getByTestId('save-page-button');
    await save.click();
    await expect.poll(async () => (await storedPage(page, slug)).content).toBe(markdown);
    await expect(save).toBeDisabled();
    const newRevisions = async () =>
      (await revisions(page, id)).filter((revision) => !initialRevisionIds.has(revision.id));
    await expect.poll(newRevisions).toHaveLength(1);
    const [withWidths] = await newRevisions();
    await page.goto(toAppPath(`/${slug}`));
    const reader = page.locator('.page-viewer__content');
    const readTable = reader.getByRole('table');
    await expect(readTable).toBeVisible();
    await expect.poll(() => columnWidths(readTable)).toEqual(widths);
    await expect(reader).not.toContainText('leafwiki:table-widths');

    await page.goto(toAppPath(`/e/${slug}`));
    await page.getByRole('tab', { name: visualName }).click();
    await expect.poll(() => columnWidths(table)).toEqual(widths);
    await placeCaret(headers.first().locator('p'));
    await chooseTableAction(page, columnActions, /^(Reset column widths|恢复自动列宽)$/);
    await expect.poll(() => columnWidths(table)).toEqual([0, 0, 0]);
    const resetMarkdown = await source(page);
    expect(resetMarkdown).not.toContain('leafwiki:table-widths');
    expect(tableMarkdownCells(resetMarkdown)).toEqual(cells);
    await save.click();
    await expect.poll(async () => (await storedPage(page, slug)).content).toBe(resetMarkdown);
    await expect(save).toBeDisabled();

    const prior = expectOk(
      await browserFetch<{ content: string }>(page, `/api/pages/${id}/revisions/${withWidths.id}`),
      'read table width revision',
    );
    expect(prior.content).toBe(markdown);
  });

  test('E05 an Excel-style HTML table pastes as an editable table and survives save and history', async ({
    page,
  }) => {
    const initial = 'Before\n\nAfter';
    const { editor, slug } = await openFixture(page, initial);
    const { id } = await storedPage(page, slug);
    const previous = (await revisions(page, id))[0];
    const link = `/${slug}`;
    await placeCaret(editor.getByText('Before', { exact: true }));
    await page.keyboard.press('Enter');
    await paste(editor, {
      'text/html': `<html><body><!--StartFragment--><table class="xl65">
        <tr><td>Item</td><td>Price</td></tr>
        <tr><td><a href="${link}"><strong>Rose</strong></a></td><td>12</td></tr>
        <tr><td>Tulip</td><td>10</td></tr>
      </table><!--EndFragment--></body></html>`,
      'text/plain': 'Item\tPrice\nRose\t12\nTulip\t10',
    });

    const table = editor.getByRole('table');
    await expectTableSize(table, 3, 2);
    await expect(table.locator('th')).toHaveText(['Item', 'Price']);
    await expect(table.locator('td')).toHaveText(['Rose', '12', 'Tulip', '10']);
    await expect(table.locator('a[data-visual-link] strong')).toHaveText('Rose');
    const markdown = await source(page);
    expect(markdown).toContain(`(${link})`);
    expect(markdown).toMatch(/^Before\n\n\| Item/);
    expect(markdown).toMatch(/\n\nAfter$/);

    const save = page.getByTestId('save-page-button');
    await expect(save).toBeEnabled();
    await save.click();
    await expect.poll(async () => (await storedPage(page, slug)).content).toBe(markdown);
    await expect(save).toBeDisabled();
    const timeline = await revisions(page, id);
    expect(timeline[0].id).not.toBe(previous.id);
    expect(timeline[1].id).toBe(previous.id);

    await page.goto(toAppPath(`/${slug}`));
    const reading = page.locator('.page-viewer__content');
    await expect(reading.getByRole('table').locator('td')).toHaveText([
      'Rose',
      '12',
      'Tulip',
      '10',
    ]);
    await expect(reading.getByRole('link', { name: 'Rose' })).toHaveAttribute(
      'href',
      toAppPath(link),
    );
    await page
      .getByTestId(/^toc-(dropdown-)?version-history$/)
      .filter({ visible: true })
      .click();
    const drawer = page.getByTestId('page-history-drawer');
    await expect(
      drawer.getByTestId(`history-sidebar-revision-current-badge-${timeline[0].id}`),
    ).toBeVisible();
    await drawer.getByTestId(`history-sidebar-revision-${previous.id}`).click();
    await drawer.getByRole('tab', { name: /^(Raw Text|原始文本)$/ }).click();
    await expect(drawer.locator('.page-history__snapshot-content')).toHaveText(initial);

    await page.goto(toAppPath(`/e/${slug}`));
    await page.getByRole('tab', { name: visualName }).click();
    await expectTableSize(table, 3, 2);
    await expect(table.locator('a strong')).toHaveText('Rose');
    expect(await source(page)).toBe(markdown);
  });

  test('E13 preserves Word emphasis and a multiline table inside a web fragment', async ({
    page,
  }) => {
    const { editor, slug } = await openFixture(page, '前段\n\n替换\n\n尾段');
    await placeCaret(editor.getByText('替换'));
    await editor.getByText('替换').selectText();
    // A synthetic paste can otherwise precede the browser's selectionchange.
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
    await expect.poll(() => page.evaluate(() => getSelection()?.toString())).toBe('替换');
    await paste(editor, {
      'text/html':
        '<p class="MsoNormal">申请<b>报</b><span style="font-weight:700">销，</span>后继续</p>' +
        '<table><tr><td>单号</td><td style="text-align:right">金额</td></tr>' +
        '<tr><td><b>甲|乙<br style="mso-data-placement:same-cell">二行</b></td><td>18</td></tr></table>' +
        '<p>询问<strong>联络<b>方式</b></strong>后继续</p>',
    });
    const check = async () => {
      await expect(editor.locator(':scope > p')).toHaveText([
        '前段',
        '申请报销，后继续',
        '询问联络方式后继续',
        '尾段',
      ]);
      await expect(editor.locator('strong')).toHaveText(['报销，', '甲|乙', '二行', '联络方式']);
      await expect(editor.locator('td')).toHaveText(['甲|乙二行', '18']);
      await expect(editor.locator('td br')).toHaveCount(1);
      await expect(editor.locator('td').last()).toHaveAttribute('data-align', 'right');
    };
    await check();
    await page.keyboard.press('ControlOrMeta+z');
    await expect(editor.locator(':scope > p')).toHaveText(['前段', '替换', '尾段']);
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await check();
    const save = page.getByTestId('save-page-button');
    await save.click();
    await expect(save).toBeDisabled();
    const markdown = (await storedPage(page, slug)).content;
    expect(markdown).toContain('**甲\\|乙**<br>**二行**');
    await page.reload();
    await page.getByRole('tab', { name: visualName }).click();
    await check();
    expect(await source(page)).toBe(markdown);
  });

  test('E13 keeps a normal-weight span inside a bold italic spreadsheet cell', async ({ page }) => {
    const { editor, slug } = await openFixture(page, sampleTable);
    const cell = editor.locator('td').first();
    await placeCaret(cell.locator('p'));
    await paste(editor, {
      'text/html':
        '<table><tr><td style="font-weight:700;font-style:italic">甲' +
        '<span style="font-weight:normal;font-style:normal">乙</span>丙</td></tr></table>',
    });
    const check = async () => {
      await expect(editor.locator('td')).toHaveText(['甲乙丙', '10', 'A', 'Pear', '20', 'B']);
      await expect(cell.locator('em')).toHaveText(['甲', '丙']);
      await expect(cell.locator('strong')).toHaveText(['甲', '丙']);
    };
    await check();
    const save = page.getByTestId('save-page-button');
    await save.click();
    await expect(save).toBeDisabled();
    const markdown = (await storedPage(page, slug)).content;
    await page.reload();
    await page.getByRole('tab', { name: visualName }).click();
    await check();
    expect(await source(page)).toBe(markdown);
  });

  test('E13 preserves colored highlights in HTML-only cross-document table copies', async ({
    page,
  }) => {
    const from = await openFixture(
      page,
      '| 重点 | 状态 |\n| --- | --- |\n| =r=待核== | ==完成== |',
    );
    const cells = from.editor.locator('td');
    await selectRectangle(page, cells.first(), cells.last());
    await expect(from.editor.locator('.selectedCell')).toHaveCount(2);
    const html = await from.editor.evaluate((node) => {
      const clipboardData = new DataTransfer();
      const event = new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData });
      node.dispatchEvent(event);
      return clipboardData.getData('text/html');
    });
    const { editor, slug } = await openFixture(page, sampleTable);
    await placeCaret(editor.locator('td p').first());
    await paste(editor, { 'text/html': html });
    await expect(editor.locator('td')).toHaveText(['待核', '完成', 'A', 'Pear', '20', 'B']);
    const save = page.getByTestId('save-page-button');
    await save.click();
    await expect(save).toBeDisabled();
    const markdown = (await storedPage(page, slug)).content;
    expect(markdown).toContain('=r=待核==');
    await page.reload();
    await page.getByRole('tab', { name: visualName }).click();
    await expect(editor.locator('mark.flexible-marker-red')).toHaveText('待核');
    expect(await source(page)).toBe(markdown);
  });

  for (const kind of ['HTML', 'TSV']) {
    test(
      'E05 pastes multiline spreadsheet ' + kind + ' into a rectangle without flattening it',
      async ({ page }) => {
        const { editor, slug } = await openFixture(page, '前文\n\n' + sampleTable + '\n\n尾文');
        const table = editor.getByRole('table');
        const cells = table.locator('td');
        await selectRectangle(page, cells.first(), cells.nth(4));
        await expect(table.locator('.selectedCell')).toHaveCount(4);
        const values = '001\t"甲|乙\r\n二行"\r\n002\t"交接""单"""\r\n';
        const clipboard: Record<string, string> = { 'text/plain': values };
        if (kind === 'HTML')
          clipboard['text/html'] =
            '<html><body><!--StartFragment--><table class="xl65"><tr><td>001</td><td>甲|乙<br style="mso-data-placement:same-cell"><b>二行</b></td></tr><tr><td>002</td><td>交接"单"</td></tr></table><!--EndFragment--></body></html>';
        await paste(editor, clipboard);
        const expected = ['001', '甲|乙二行', 'A', '002', '交接"单"', 'B'];
        await expect(cells).toHaveText(expected);
        await expect(cells.nth(1).locator('br')).toHaveCount(1);
        await expect(table.locator('th').nth(1)).toHaveAttribute('data-align', 'right');
        if (kind === 'HTML') await expect(cells.nth(1).locator('strong')).toHaveText('二行');
        await page.keyboard.press('ControlOrMeta+z');
        await expect(cells).toHaveText(['Apple', '10', 'A', 'Pear', '20', 'B']);
        await page.keyboard.press('ControlOrMeta+Shift+z');
        await expect(cells).toHaveText(expected);
        const save = page.getByTestId('save-page-button');
        await save.click();
        await expect(save).toBeDisabled();
        const markdown = (await storedPage(page, slug)).content;
        expect(markdown).toContain('甲\\|乙<br>' + (kind === 'HTML' ? '**二行**' : '二行'));
        expect(markdown).toMatch(/^前文\n\n[\s\S]*\n\n尾文$/);
        await page.goto(toAppPath('/' + slug));
        const reading = page.locator('.page-viewer__content');
        await expect(reading.locator('td')).toHaveText(expected);
        await expect(reading.locator('td br')).toHaveCount(1);
        await page.goto(toAppPath('/e/' + slug));
        await page.getByRole('tab', { name: visualName }).click();
        await expect(cells).toHaveText(expected);
        await expect(cells.nth(1).locator('br')).toHaveCount(1);
        expect(await source(page)).toBe(markdown);
      },
    );
  }

  test('E05 copying a rectangle as plain text preserves rows and internal line breaks', async ({
    page,
  }) => {
    const first =
      '| 编号 | 记录 | 审批人 |\n| :--- | --- | ---: |\n| 001 | **中文**<br>第二行 | 甲 |\n| 002 | A\\|B | 乙 |';
    const { editor, slug } = await openFixture(page, first + '\n\n正文\n\n' + sampleTable);
    const tables = editor.getByRole('table');
    const from = tables.first().locator('td');
    const to = tables.last().locator('td');
    await selectRectangle(page, from.nth(0), from.nth(4));
    await expect(editor.locator('.selectedCell')).toHaveCount(4);
    const plain = await editor.evaluate((node) => {
      const clipboardData = new DataTransfer();
      const event = new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData });
      node.dispatchEvent(event);
      return clipboardData.getData('text/plain');
    });
    expect(plain).toBe('001\t"中文\n第二行"\n002\tA|B');
    await placeCaret(to.first().locator('p'), 0);
    await paste(editor, { 'text/plain': plain });
    const expected = ['001', '中文第二行', 'A', '002', 'A|B', 'B'];
    await expect(to).toHaveText(expected);
    await expect(to.nth(1).locator('br')).toHaveCount(1);
    const save = page.getByTestId('save-page-button');
    await save.click();
    await expect(save).toBeDisabled();
    const markdown = (await storedPage(page, slug)).content;
    expect(markdown).toContain(first + '\n\n正文\n\n');
    expect(markdown).toContain('中文<br>第二行');
    await page.goto(toAppPath('/e/' + slug));
    await page.getByRole('tab', { name: visualName }).click();
    await expect(to).toHaveText(expected);
    await expect(to.nth(1).locator('br')).toHaveCount(1);
  });

  test('E05 WPS-style tab-delimited clipboard fills existing cells while preserving neighbors', async ({
    page,
  }) => {
    const { editor } = await openFixture(page, `${sampleTable}\n\nNeighbor`);
    const table = editor.getByRole('table');
    await placeCaret(table.getByText('Apple', { exact: true }), 0);
    await paste(editor, { 'text/plain': 'Rose\t12\r\nTulip\t15' });
    await expectTableSize(table, 3, 3);
    await expect(table.locator('th')).toHaveText(['Name', 'Count', 'Notes']);
    await expect(table.locator('td')).toHaveText(['Rose', '12', 'A', 'Tulip', '15', 'B']);
    await expect(editor.locator(':scope > p')).toHaveText('Neighbor');

    await page.keyboard.press('ControlOrMeta+z');
    await expect(table.locator('td')).toHaveText(['Apple', '10', 'A', 'Pear', '20', 'B']);
    expect(await source(page)).toBe(`${sampleTable}\n\nNeighbor`);
  });

  test('E05 merged spreadsheet cells convert to values only after confirmation', async ({
    page,
  }) => {
    const { editor } = await openFixture(page, 'Before\n\nAfter');
    const table = editor.getByRole('table');
    const dialog = page.getByRole('alertdialog', {
      name: /^(Convert spreadsheet cells\?|转换表格后粘贴？)$/,
    });
    const clipboard = {
      'text/html':
        '<table><tr><td colspan="2">Merged title</td></tr><tr><td>Left</td><td>Right</td></tr></table>',
      'text/plain': 'Merged title\t\nLeft\tRight',
    };

    await placeCaret(editor.getByText('Before', { exact: true }));
    await page.keyboard.press('Enter');
    await paste(editor, clipboard);
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: /^(Cancel|取消)$/ }).click();
    await expect(dialog).toBeHidden();
    await expect(table).toHaveCount(0);
    await expect(editor.locator(':scope > p')).toHaveText(['Before', '', 'After']);

    await placeCaret(editor.locator(':scope > p').nth(1), 0);
    await paste(editor, clipboard);
    await dialog.getByRole('button', { name: /^(Paste as table|转为普通表格)$/ }).click();
    await expectTableSize(table, 2, 2);
    await expect(table.locator('th')).toHaveText(['Merged title', '']);
    await expect(table.locator('td')).toHaveText(['Left', 'Right']);
    await expect(table.locator('[colspan], [rowspan]')).toHaveCount(0);
    await expect(editor.locator(':scope > p')).toHaveText(['Before', 'After']);
  });

  test('E05 the original text option for a merged clipboard keeps literal text and allows undo', async ({
    page,
  }) => {
    const { editor } = await openFixture(page, 'Before');
    await placeCaret(editor.locator('p'));
    await paste(editor, {
      'text/html':
        '<table><tr><td colspan="2">Header</td></tr><tr><td>Batch</td><td>0042</td></tr></table>',
      'text/plain': '**Header**\nBatch\t0042',
    });
    const dialog = page.getByRole('alertdialog');
    await dialog.getByRole('button', { name: /^(Paste original text|粘贴原文)$/ }).click();
    await expect(dialog).toBeHidden();
    await expect(editor.locator('table,strong')).toHaveCount(0);
    await expect(editor).toContainText('**Header**');
    await expect(editor).toContainText('0042');
    await page.keyboard.press('ControlOrMeta+z');
    await expect(editor).toHaveText('Before');
  });

  test('E05 deleting a table requires confirmation and preserves both adjacent paragraphs', async ({
    page,
  }) => {
    const { editor } = await openFixture(page, `Before\n\n${sampleTable}\n\nAfter`);
    const table = editor.getByRole('table');
    const deleteLabel = /^(Delete table|删除表格)$/;
    const dialog = page.getByRole('alertdialog', { name: deleteLabel });
    await placeCaret(table.getByText('Apple', { exact: true }));
    await chooseTableAction(page, rowActions, deleteLabel);
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: /^(Cancel|取消)$/ }).click();
    await expect(dialog).toBeHidden();
    await expect(table).toBeVisible();

    await placeCaret(table.getByText('Apple', { exact: true }));
    await chooseTableAction(page, columnActions, deleteLabel);
    await dialog.getByRole('button', { name: /^(Delete table|Delete|删除表格|删除)$/ }).click();
    await expect(table).toHaveCount(0);
    await expect(editor.locator(':scope > p')).toHaveText(['Before', 'After']);
    expect(await source(page)).toBe('Before\n\nAfter');
  });
});
