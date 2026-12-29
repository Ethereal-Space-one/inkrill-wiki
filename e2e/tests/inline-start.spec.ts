import { randomUUID } from 'node:crypto';
import { type Page, expect, test } from '@playwright/test';
import { browserFetch, createPage, expectOk, pageByPathUrl } from '../helpers/api';
import { loginEditor } from '../helpers/visualEditor';
import AddPageDialog from '../pages/AddPageDialog';
import CopyPageDialog from '../pages/CopyPageDialog';
import LoginPage from '../pages/LoginPage';
import TreeView from '../pages/TreeView';
import ViewPage from '../pages/ViewPage';
import { toAppPath } from '../pages/appPath';

test.skip(
  process.env.E2E_INLINE_EDITING !== '1' || process.env.E2E_COLLABORATION !== '1',
  'Needs direct editing',
);
test.beforeEach(async ({ page }) => {
  await loginEditor(page);
});
const body = (p: Page) => p.locator('article .live-editor');
const ready = async (p: Page, slug: string) => {
  await expect(p).toHaveURL((url) => url.pathname === toAppPath('/' + slug));
  await expect(p.getByTestId('live-status')).toHaveAttribute('data-status', 'saved', {
    timeout: 12000,
  });
  await expect(body(p)).toBeVisible();
};
async function read(p: Page, slug: string) {
  return expectOk(
    await browserFetch<{ title: string; content: string; version: string; id: string }>(
      p,
      pageByPathUrl(slug),
    ),
    'read',
  );
}
async function openNew(p: Page, slug: string) {
  await new TreeView(p).clickRootAddButton();
  const form = new AddPageDialog(p);
  await (await form.getTitleInput()).fill(slug);
  await form.submitWithEnter();
  await ready(p, slug);
  await expect(body(p)).toBeFocused();
  await expect(body(p).locator('h1')).toHaveText(slug);
  await expect(p.getByTestId('document-name')).toHaveCount(0);
}

for (const start of ['type', 'blank', 'paste']) {
  test('first edit below the page heading: ' + start, async ({ page }) => {
    const slug = 'note-' + randomUUID().slice(0, 8);
    await openNew(page, slug);
    const text = '第一段文字';
    const editor = body(page);
    if (start === 'blank') await editor.click();
    if (start === 'paste') {
      await editor.evaluate((root, text) => {
        const clipboardData = new DataTransfer();
        clipboardData.setData('text/plain', '## 议题\n\n**' + text + '**');
        root.dispatchEvent(
          new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }),
        );
      }, text);
      await expect(editor.locator('h2')).toHaveText('议题');
      await expect(editor.locator('strong')).toHaveText(text);
    } else {
      await page.keyboard.insertText(text);
      await expect(editor.locator('p').first()).toHaveText(text);
    }
    await expect.poll(async () => (await read(page, slug)).content).toContain(text);
    const saved = await read(page, slug);
    expect(saved.title).toBe(slug);
    expect(saved.content.split(/\r?\n/)[0]).toBe('# ' + slug);
    await page.reload();
    await ready(page, slug);
    await expect(editor).not.toBeFocused();
    await expect(editor.locator('h1')).toHaveText(slug);
    await expect(editor).toContainText(text);
  });
}
test('create only stays on the original page and opens the new body on demand', async ({
  page,
}) => {
  const slug = 'keep-' + randomUUID().slice(0, 8);
  await expect(body(page)).toBeVisible();
  const current = page.url();
  await new TreeView(page).clickRootAddButton();
  const form = new AddPageDialog(page);
  await form.fillTitle(slug);
  await form.submitWithoutRedirect();
  await expect(page).toHaveURL(current);
  await page
    .getByRole('button', { name: /Open new page|打开新页面|打开新页/ })
    .click({ timeout: 6000 });
  await ready(page, slug);
  await expect(body(page)).toBeFocused();
});
test('a title-only document stays clean and the first paragraph wins on a touch-sized screen', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 760 });
  const slug = 'touch-' + randomUUID();
  await createPage(page, { title: '工作纪要', slug, content: '# 工作纪要' });
  const before = await read(page, slug);
  await page.goto(toAppPath('/' + slug));
  await ready(page, slug);
  await body(page).click();
  await expect(body(page)).toBeFocused();
  await expect(page.getByTestId('live-status')).toHaveAttribute('data-status', 'saved');
  expect((await read(page, slug)).version).toBe(before.version);
  await page.keyboard.insertText('待办');
  await expect.poll(async () => (await read(page, slug)).content).toMatch(/^# 工作纪要\r?\n+待办/);
});
test('keyboard help describes direct editing and its focus shortcut starts below the title', async ({
  page,
}) => {
  const slug = 'focus-' + randomUUID().slice(0, 8);
  await createPage(page, { title: '例会', slug, content: '# 例会' });
  await page.goto(toAppPath('/' + slug));
  await ready(page, slug);
  await page.keyboard.press('ControlOrMeta+/');
  const help = page.getByTestId('shortcuts-help-dialog');
  await expect(help).toContainText(/Focus the document body|聚焦正文/);
  await expect(help).toContainText('Markdown');
  await page.keyboard.press('Escape');
  await expect(help).toBeHidden();
  await page.keyboard.press('ControlOrMeta+e');
  await expect(body(page)).toBeFocused();
  await page.keyboard.press('ControlOrMeta+/');
  await expect(help).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(help).toBeHidden();
  await expect(body(page)).toBeFocused();
  await page.keyboard.insertText('正文内容');
  await expect.poll(async () => (await read(page, slug)).content).toMatch(/^# 例会\r?\n+正文内容/);
});
test('the full page identity is separate from the first article heading', async ({ page }) => {
  const slug = 'separate-' + randomUUID();
  const title = '这是一份名称很长的设计规范与工作说明'.repeat(3);
  await createPage(page, { title, slug, content: '# 自定义标题\n\n正文' });
  await page.goto(toAppPath('/' + slug));
  await ready(page, slug);
  await expect(page.getByTestId('document-name')).toHaveText(title);
  await expect(body(page).locator('h1')).toHaveText('自定义标题');
  for (const width of [1365, 390, 320]) {
    await page.setViewportSize({ width, height: 680 });
    await expect(page.getByTestId('document-identity')).toHaveCount(0);
    const info = page.getByTestId('document-info');
    await expect(info).toBeInViewport({ ratio: 1 });
    await expect(info).toHaveAccessibleName(new RegExp(title));
    await expect(body(page).locator('h1')).toBeInViewport({ ratio: 1 });
    await info.click();
    const panel = page.locator('.document-info-panel');
    await expect(panel.getByRole('heading')).toHaveText(title);
    await expect(panel.getByTestId('document-name-hint')).toBeVisible();
    await expect(panel.getByTestId('document-rename')).toBeVisible();
    expect(await panel.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
  }
  expect((await read(page, slug)).content).toContain('# 自定义标题');
});
for (const sync of [false, true]) {
  test(
    'copy only synchronizes an explicitly selected matching heading: ' + sync,
    async ({ page }) => {
      const slug = 'src-' + randomUUID().slice(0, 8),
        target = slug + '-copy';
      await createPage(page, {
        title: '会议纪要',
        slug,
        content: '# 会议纪要\n\n正文\n\n## 会议纪要',
      });
      await page.goto(toAppPath('/' + slug));
      await ready(page, slug);
      const before = await read(page, slug);
      await new ViewPage(page).clickCopyPageButton();
      const dialog = new CopyPageDialog(page);
      await dialog.fillTitle(target);
      const check = page.getByTestId('copy-page-sync-heading');
      await expect(check).toBeVisible();
      await expect(check).not.toBeChecked();
      if (sync) await check.click();
      await (await dialog.getCreateButton()).click();
      await ready(page, target);
      await expect(body(page).locator('h1')).toHaveText(sync ? target : '会议纪要');
      await expect(body(page).locator('h2')).toHaveText('会议纪要');
      if (sync) await expect(page.getByTestId('document-name')).toHaveCount(0);
      else {
        await expect(page.getByTestId('document-name')).toHaveText(target);
        await expect(check).toHaveCount(0);
        await page.getByTestId('toolbar-overflow-button').focus();
        await page.keyboard.press('ControlOrMeta+/');
        await expect(page.getByTestId('shortcuts-help-dialog')).toBeVisible();
      }
      expect((await read(page, slug)).content).toBe(before.content);
      expect((await read(page, target)).content).toBe(
        sync ? before.content.replace('# 会议纪要', '# ' + target) : before.content,
      );
    },
  );
}
test('readers can still set language without being prompted to submit edits', async ({
  page,
  browser,
}) => {
  const username = 'reader' + randomUUID().slice(0, 8);
  const password = 'Test-user-' + randomUUID();
  expectOk(
    await browserFetch(page, toAppPath('/api/users'), {
      method: 'POST',
      body: { username, email: username + '@example.org', role: 'viewer', password },
    }),
    'create reader',
  );
  const reader = await browser.newPage({ viewport: { width: 390, height: 844 } });
  try {
    await new LoginPage(reader).loginViaApi(username, password);
    await expect(reader.getByTestId('live-status')).toHaveAttribute('data-status', 'viewer', {
      timeout: 12000,
    });
    await expect(reader.locator('.inline-read-only')).toBeVisible();
    await expect(reader.locator('article [contenteditable=true]')).toHaveCount(0);
    await reader.keyboard.press('ControlOrMeta+/');
    const help = reader.getByTestId('shortcuts-help-dialog');
    await expect(help).toContainText(/Ask an administrator|申请编辑权限/);
    await expect(help).not.toContainText(
      /Focus the document body|聚焦正文|Edit page|Copy page|Delete page|复制页面|删除页面/,
    );
    await reader.goto(toAppPath('/settings/account'));
    await expect(reader.getByTestId('preferences-language-select')).toBeVisible();
    await expect(reader.getByTestId('preferences-autosave-checkbox')).toHaveCount(0);
    await expect(reader.getByTestId('preferences-panel')).not.toContainText('Ctrl');
  } finally {
    await reader.close();
  }
});
