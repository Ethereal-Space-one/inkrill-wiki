import { randomUUID } from 'node:crypto';
import { type Page, expect, test } from '@playwright/test';
import { browserFetch, createPage, expectOk, pageByPathUrl } from '../helpers/api';
import { loginEditor, openLineMenu, placeCaret } from '../helpers/visualEditor';
import { toAppPath } from '../pages/appPath';

test.skip(
  process.env.E2E_INLINE_EDITING !== '1' || process.env.E2E_COLLABORATION !== '1',
  'Enable direct editing and collaboration',
);

async function fixture(page: Page, content: string) {
  await loginEditor(page);
  const slug = 'equation-' + randomUUID();
  await createPage(page, { title: '数学', slug, content });
  const url = toAppPath('/' + slug);
  await page.goto(url);
  const doc = page.locator('article .live-editor');
  const ready = async () => {
    await expect(doc).toHaveAttribute('contenteditable', 'true');
    await expect(page.getByTestId('live-status')).toHaveAttribute('data-status', 'saved');
  };
  const read = async () =>
    expectOk(
      await browserFetch<{ content: string; version: string }>(page, pageByPathUrl(slug)),
      'read',
    );
  await ready();
  const body = async () => (await read()).content;
  const dialog = page.getByTestId('equation-dialog');
  const source = dialog.getByTestId('equation-source');
  const apply = dialog.getByTestId('equation-apply');
  const equations = doc.locator('[data-protected-kind="math"]');
  const edit = async (index = 0) => {
    const block = equations.nth(index);
    await block.hover();
    await block.getByTestId('live-edit-equation').click();
    await expect(source).toBeFocused();
  };
  const undo = async () => {
    await placeCaret(doc.locator(':scope > p, :scope > h1').last());
    await page.keyboard.press('ControlOrMeta+z');
  };
  return { doc, dialog, source, apply, equations, ready, read, body, edit, undo, url };
}

test('the line menu inserts at the caret, preserves other formulas, and lets the paragraph return to prose', async ({
  page,
}) => {
  test.setTimeout(55000);
  const original = '代入结果\n\n下文';
  const { doc, dialog, source, apply, equations, body, edit, undo, ready } = await fixture(
    page,
    original,
  );
  const row = doc.locator(':scope > p').first();
  await placeCaret(row, 2);
  const menu = await openLineMenu(page, row);
  await menu.getByTestId('live-insert-equation').click();
  await expect(dialog.getByTestId('equation-before')).toHaveValue('代入');
  await expect(dialog.getByTestId('equation-after')).toHaveValue('结果');
  await source.fill('x^2');
  await dialog.getByTestId('equation-add').click();
  await dialog.getByTestId('equation-before').fill(' 和 ');
  await expect(dialog.getByTestId('equation-after')).toHaveValue('结果');
  await source.fill('\\frac{1}{2}');
  await expect(dialog.locator('.katex')).toHaveCount(2);
  await apply.click();
  const two = '代入$$x^2$$ 和 $$\\frac{1}{2}$$结果\n\n下文';
  await expect.poll(body).toBe(two);
  await page.reload();
  await ready();
  await expect(equations.locator('.katex')).toHaveCount(2);
  await edit();
  await dialog.getByTestId('equation-select').last().click();
  await source.fill('y');
  await apply.click();
  await expect.poll(body).toBe('代入$$x^2$$ 和 $$y$$结果\n\n下文');
  await undo();
  await expect.poll(body).toBe(two);
  await edit();
  await dialog.getByTestId('equation-delete').click();
  await apply.click();
  await expect.poll(body).toBe('代入 和 $$\\frac{1}{2}$$结果\n\n下文');
  await edit();
  await dialog.getByTestId('equation-delete').click();
  await dialog.getByTestId('equation-confirm-delete').click();
  await expect.poll(body).toBe('代入 和 结果\n\n下文');
  await expect(equations).toHaveCount(0);
  await placeCaret(row);
  await page.keyboard.insertText('。');
  await expect.poll(body).toBe('代入 和 结果。\n\n下文');
});

test('removing the last equation keeps reference links and pictures after undo and reload', async ({
  page,
}) => {
  const original =
    '参见 [说明][ref] $$x$$![图][pic] 后文\n\n下文\n\n[ref]: /guide "说明"\n[pic]: /favicon.svg';
  const { doc, dialog, body, edit, undo, ready } = await fixture(page, original);
  const remove = async () => {
    await edit();
    await dialog.getByTestId('equation-delete').click();
    await dialog.getByTestId('equation-confirm-delete').click();
    await expect.poll(body).toBe(original.replace('$$x$$', ''));
  };
  await remove();
  await undo();
  await expect.poll(body).toBe(original);
  await remove();
  await page.reload();
  await ready();
  const first = doc.locator(':scope > p').first();
  await expect(first.locator('a')).toHaveText('说明');
  await expect(first.locator('img')).toHaveAttribute('src', /\/favicon\.svg$/);
  expect(await body()).toBe(original.replace('$$x$$', ''));
});

test('slash equation reports invalid TeX without writing, recovers and displays at 320px', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const { doc, dialog, source, apply, equations, body, read, edit, ready, undo } = await fixture(
    page,
    '# 公式',
  );
  const before = await read();
  const open = async () => {
    await placeCaret(doc.locator(':scope > p').first());
    await page.keyboard.insertText('/equation');
    const query = page.getByTestId('live-slash-query');
    await expect(query).toBeFocused();
    const option = page.getByRole('option').first();
    await expect(option).toHaveAttribute('id', /-equation$/);
    const localized = (await option.innerText()).split('/')[0].trim();
    await query.fill(localized);
    await expect(option).toHaveAttribute('id', /-equation$/);
    await page.keyboard.press('Enter');
    await expect(source).toBeFocused();
  };
  await open();
  await dialog.getByTestId('equation-inline').click();
  await source.fill('x');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  expect((await read()).version).toBe(before.version);
  await open();
  await dialog.getByTestId('equation-display').click();
  await source.fill('\\frac{');
  await expect(dialog.getByRole('alert')).toBeVisible();
  await expect(apply).toBeDisabled();
  expect((await read()).version).toBe(before.version);
  await source.fill('E=mc^2');
  await expect(dialog.locator('.katex-display')).toBeVisible();
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await apply.click();
  const saved = '# 公式\n\n$$\nE=mc^2\n$$';
  await expect.poll(body).toBe(saved);
  await page.reload();
  await ready();
  await expect(equations.locator('.katex-display')).toBeVisible();
  await edit();
  await source.fill('x+y');
  await apply.click();
  await expect.poll(body).toBe('# 公式\n\n$$\nx+y\n$$');
  await undo();
  await expect.poll(body).toBe(saved);
});

test('an older equation dialog cannot overwrite a change from a second window', async ({
  page,
}) => {
  const { doc, edit, body, apply, source, url } = await fixture(page, '前文\n\n$$\nx\n$$\n\n后文');
  const peer = await page.context().newPage();
  try {
    await peer.goto(url);
    const remote = peer.locator('article .live-editor');
    await expect(remote).toHaveAttribute('contenteditable', 'true');
    await edit();
    await source.fill('old');
    await placeCaret(remote.locator(':scope > p').first());
    await peer.keyboard.insertText('修改');
    await expect(doc.locator(':scope > p').first()).toHaveText('前文修改');
    await apply.click();
    await expect(page.getByTestId('equation-dialog').getByRole('alert')).toBeVisible();
    await expect.poll(body).toBe('前文修改\n\n$$\nx\n$$\n\n后文');
  } finally {
    await peer.close();
  }
});
