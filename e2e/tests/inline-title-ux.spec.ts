import { randomUUID } from 'node:crypto';
import { type Page, expect, test } from '@playwright/test';
import { browserFetch, createPage, expectOk, pageByPathUrl } from '../helpers/api';
import { loginEditor } from '../helpers/visualEditor';
import { toAppPath } from '../pages/appPath';
import AddPageDialog from '../pages/AddPageDialog';
import TreeView from '../pages/TreeView';

test.skip(
  process.env.E2E_INLINE_EDITING !== '1' || process.env.E2E_COLLABORATION !== '1',
  'Needs direct editing',
);
test.beforeEach(async ({ page }) => {
  await loginEditor(page);
});

const body = (page: Page) => page.locator('article .live-editor');
async function read(page: Page, slug: string) {
  return expectOk(
    await browserFetch<{ id: string; title: string; content: string; version: string }>(
      page,
      pageByPathUrl(slug),
    ),
    'read page',
  );
}

test('renaming and page details both confirm dismissal and preserve the original body', async ({
  page,
}) => {
  const slug = 'title-' + randomUUID();
  const content = '# 原始标题\r\n\r\n一段 **旧文档**';
  await createPage(page, { slug, title: '工作笔记', content });
  await page.goto(toAppPath('/' + slug));
  await expect(body(page)).toHaveAttribute('contenteditable', 'true');
  const initial = await read(page, slug);
  const input = page.getByTestId('edit-page-metadata-dialog-title-input');
  const prompts: string[] = [];
  for (const action of ['rename-page-menu-item', 'live-details-menu-item']) {
    await page.getByTestId('toolbar-overflow-button').click();
    await page.getByTestId(action).click();
    await expect(input).toHaveValue(initial.title);
    await input.fill('改名草稿');
    page.once('dialog', async (dialog) => {
      prompts.push(dialog.message());
      await dialog.dismiss();
    });
    await page.keyboard.press('Escape');
    await expect(input).toHaveValue('改名草稿');
    page.once('dialog', (dialog) => dialog.accept());
    await page.keyboard.press('Escape');
    await expect(input).toBeHidden();
    expect((await read(page, slug)).version).toBe(initial.version);
  }
  expect(prompts).toHaveLength(2);
  expect(prompts[0]).toEqual(prompts[1]);
  await page.getByTestId('document-info').click();
  await page.getByTestId('document-rename').click();
  await input.fill('改名留正文');
  await page.getByTestId('edit-page-metadata-dialog-button-confirm').click();
  await expect(page.getByTestId('document-info')).toContainText('改名留正文');
  const raw = expectOk(
    await browserFetch<{ page: { content: string } }>(
      page,
      toAppPath('/api/pages/' + initial.id + '/collaboration'),
    ),
    'read exact body',
  );
  expect(raw.page.content).toBe(content);
});

test('creating at a missing URL opens that document in place and leaves no editor at another missing URL', async ({
  page,
}) => {
  const slug = 'absent-' + randomUUID();
  await page.goto(toAppPath('/' + slug));
  await page.getByTestId('page404-create-page-button').click();
  await page.getByTestId('create-page-by-path-title-input').fill('回访记录');
  await page.getByTestId('create-page-by-path-dialog-button-confirm').click();
  await expect(body(page)).toBeFocused();
  await expect(page).toHaveURL((url) => url.pathname === toAppPath('/' + slug));
  await page.keyboard.type('# ');
  await page.keyboard.insertText('首个标题');
  await expect(body(page).locator('h1')).toHaveText(['首个标题']);
  await expect.poll(async () => (await read(page, slug)).content.trim()).toBe('# 首个标题');
  const saved = await read(page, slug);
  await page.goto(toAppPath('/' + slug + '-other'));
  await expect(page.getByTestId('page404')).toBeVisible();
  await expect(body(page)).toHaveCount(0);
  expect((await read(page, slug)).version).toBe(saved.version);
});

for (const method of ['typing', 'pasting']) {
  test(
    'first H1 replaces only the untouched generated heading when ' + method,
    async ({ page }) => {
      const slug = 'h1-' + randomUUID().slice(0, 8);
      await new TreeView(page).clickRootAddButton();
      const form = new AddPageDialog(page);
      await form.fillTitle(slug);
      await form.submitWithEnter();
      const editor = body(page);
      const headings = editor.locator('h1');
      await expect(editor).toBeFocused();
      await expect(headings).toHaveText([slug]);
      if (method === 'typing') {
        await page.keyboard.type('# ');
        await page.keyboard.insertText('访谈纪要');
        await page.keyboard.press('Enter');
        await page.keyboard.insertText('第一段');
      } else {
        await editor.evaluate((el) => {
          const clipboardData = new DataTransfer();
          clipboardData.setData('text/plain', '# 访谈纪要\n\n第一段\n\n# 附录');
          el.dispatchEvent(
            new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }),
          );
        });
        await expect(headings).toHaveText(['访谈纪要', '附录']);
        await page.keyboard.press('ControlOrMeta+z');
        await expect(headings).toHaveText([slug]);
        await page.keyboard.press('ControlOrMeta+Shift+z');
      }
      const expected = method === 'typing' ? ['访谈纪要'] : ['访谈纪要', '附录'];
      await expect(headings).toHaveText(expected);
      await expect
        .poll(async () => (await read(page, slug)).content)
        .toMatch(/^# 访谈纪要\r?\n+第一段/);
      expect((await read(page, slug)).title).toBe(slug);
      await page.reload();
      await expect(headings).toHaveText(expected);
      await expect(editor).toContainText('第一段');
    },
  );
}
