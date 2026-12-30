import { randomUUID } from 'node:crypto';
import { type Page, expect, test } from '@playwright/test';
import { browserFetch, createPage, expectOk, pageByPathUrl } from '../helpers/api';
import { loginEditor, openLineMenu, placeCaret } from '../helpers/visualEditor';
import { toAppPath } from '../pages/appPath';

test.skip(
  process.env.E2E_INLINE_EDITING !== '1' || process.env.E2E_COLLABORATION !== '1',
  'Enable inline editing and collaboration',
);

async function fixture(page: Page, content: string) {
  await loginEditor(page);
  const slug = 'block-actions-' + randomUUID();
  await createPage(page, { title: '一起写作', slug, content });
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
  return { doc, ready, read, url };
}

test('slash search and cancellation are local for all new commands, including translated names', async ({
  page,
}) => {
  const { doc, read } = await fixture(page, '# 写作');
  const before = await read();
  const line = doc.locator('p').first();
  const query = page.getByTestId('live-slash-query');
  for (const name of ['callout', 'toggle', 'status', 'date', 'emoji']) {
    await placeCaret(line);
    await page.keyboard.insertText('/');
    await expect(query).toBeFocused();
    await query.fill(name);
    const option = page.getByRole('option').first();
    await expect(option).toHaveAttribute('id', new RegExp('-' + name + '$'));
    // A localized label must be searchable as well as its short command.
    const localized = (await option.innerText()).split('/')[0].trim();
    expect(localized).toBeTruthy();
    await query.fill(localized);
    await expect(option).toHaveAttribute('id', new RegExp('-' + name + '$'));
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(doc).toBeFocused();
    expect((await read()).version).toBe(before.version);
    await expect(doc).toHaveText('写作');
  }
  await placeCaret(line);
  await page.keyboard.insertText('/divider');
  await expect(query).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(doc.locator('hr')).toHaveCount(1);
  await expect.poll(async () => (await read()).content).toMatch(/^# 写作\s+---/);
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(async () => (await read()).content).toBe(before.content);
});

test('all eight additions coexist with legacy content, converge on a second tab and reopen', async ({
  page,
}) => {
  test.setTimeout(65000);
  const original = [
    '# 一起写作',
    '本周重点',
    '时间',
    '进展',
    '心情',
    '说明',
    '细节',
    '结尾',
    '~~~mermaid\nflowchart TD\nA --> B\n~~~',
  ].join('\n\n');
  const { doc, read, ready, url } = await fixture(page, original);
  const peer = await page.context().newPage();
  const other = peer.locator('article .live-editor');
  const textEditors = (root: typeof doc) =>
    root.locator('[data-protected-kind=special]').getByTestId('live-edit-structured');
  const row = (text: string) => doc.locator(':scope > p').filter({ hasText: text }).first();
  const start = async (text: string, kind: string) => {
    const menu = await openLineMenu(page, row(text));
    await menu.getByTestId('live-insert-' + kind).click();
  };
  try {
    await peer.goto(url);
    await expect(other).toHaveAttribute('contenteditable', 'true');
    await placeCaret(row('本周'));
    await page.keyboard.press('Shift+ArrowLeft');
    await page.keyboard.press('Shift+ArrowLeft');
    await page.getByTestId('live-command-underline').click();
    await expect(row('本周').locator('u')).toHaveText('重点');
    await page.getByTestId('live-command-align').click();
    await page.getByTestId('live-align-center').click();
    await expect(row('本周')).toHaveCSS('text-align', 'center');
    await page.keyboard.press('Escape');
    await row('时间').click();
    await start('时间', 'date');
    await page.getByTestId('live-token-date').fill('2027-01-02');
    await page.getByTestId('live-token-apply').click();
    await expect(row('时间')).toContainText('2027-01-02');
    await start('进展', 'status');
    await page.getByTestId('live-token-label').fill('待讨论');
    await page.getByTestId('live-token-apply').click();
    await expect(row('进展')).toContainText('待讨论');
    await start('心情', 'emoji');
    await page.getByTestId('live-token-emoji-0').click();
    await expect(row('心情')).toContainText('😀');
    for (const [line, kind, title, text] of [
      ['说明', 'callout', '提示', '请先阅读'],
      ['细节', 'toggle', '展开查看', '本周书单'],
    ]) {
      await start(line, kind);
      await page.getByTestId('structured-title').fill(title);
      await page.getByTestId('structured-body').fill(text);
      await page.getByTestId('structured-apply').click();
      await expect(page.getByTestId('structured-dialog')).toBeHidden();
      await expect(textEditors(doc)).toHaveCount(kind === 'callout' ? 1 : 2);
      await ready();
      await expect(textEditors(other)).toHaveCount(kind === 'callout' ? 1 : 2);
    }
    await start('结尾', 'divider');
    await expect(doc.locator('hr')).toHaveCount(1);
    await page.keyboard.press('ControlOrMeta+s');
    await ready();
    const saved = (await read()).content;
    for (const part of [
      '<u>重点</u>',
      'inkrill:align=center',
      '待讨论',
      '2027-01-02',
      '😀',
      '请先阅读',
      '本周书单',
      '---',
      '~~~mermaid\nflowchart TD\nA --> B\n~~~',
    ])
      expect(saved).toContain(part);
    const verify = async (view: typeof doc) => {
      await expect(view.locator(':scope > p u')).toHaveText('重点');
      await expect(view.locator(':scope > p').first()).toHaveCSS('text-align', 'center');
      await expect(view.locator('[data-inkrill-token]')).toHaveCount(2);
      await expect(view).toContainText('😀');
      await expect(textEditors(view)).toHaveCount(2);
      await expect(view.locator('hr')).toHaveCount(1);
      const legacy = view.locator('[data-protected-kind=mermaid]');
      await expect(legacy).toHaveCount(1);
      await expect(legacy.getByTestId('live-edit-structured')).toHaveCount(1);
      await expect(legacy.getByTestId('live-block-source')).toHaveCount(1);
    };
    await verify(other);
    await page.reload();
    await ready();
    await verify(doc);
    expect((await read()).content).toBe(saved);
  } finally {
    await peer.close();
  }
});

test('underline shortcut toggles a link without changing its destination', async ({ page }) => {
  const original = '请[阅读](https://example.org/docs)';
  const { doc, read, ready } = await fixture(page, original);
  const line = doc.locator('p').first();
  const toggle = async () => {
    await placeCaret(line);
    await page.keyboard.press('Shift+ArrowLeft');
    await page.keyboard.press('Shift+ArrowLeft');
    await page.keyboard.press('ControlOrMeta+u');
  };
  await toggle();
  await expect(line.locator('u')).toHaveText('阅读');
  await expect.poll(async () => (await read()).content).toContain('<u>阅读</u>');
  await page.reload();
  await ready();
  await expect(line.locator('[data-inline-link]')).toHaveText('阅读');
  await toggle();
  await expect.poll(async () => (await read()).content).toBe(original);
});

test('a formula in a callout stays available as source but cannot be overwritten from a simplified form', async ({
  page,
}) => {
  const original = '第一段\n\n:::info\n$$\nx^2\n$$\n:::\n\n结尾';
  const { doc, read } = await fixture(page, original);
  const before = await read();
  const old = doc.locator('[data-protected-kind="special"]');
  await expect(old).toHaveCount(1);
  await expect(old.getByTestId('live-edit-structured')).toHaveCount(0);
  await old.hover();
  await expect(old.getByTestId('live-block-source')).toBeVisible();
  const preview = old.getByTestId('live-toggle-block');
  if ((await preview.getAttribute('aria-expanded')) === 'false') await preview.click();
  await expect(old.locator('.katex').first()).toBeVisible();
  const menu = await openLineMenu(page, doc.locator('p').first());
  await menu.getByTestId('live-insert-callout').click();
  await page.getByTestId('structured-body').fill('$$\ny^2\n$$');
  const apply = page.getByTestId('structured-apply');
  if (await apply.isEnabled()) await apply.click();
  await expect(page.getByTestId('structured-dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('structured-dialog')).toBeHidden();
  expect((await read()).version).toBe(before.version);
  expect((await read()).content).toBe(original);
});

test.describe('small touch screens', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 320, height: 610 } });
  test('the plus and selection controls fit at 320 and 390 without losing their target', async ({
    page,
  }) => {
    const { doc, read } = await fixture(page, '准备讨论\n\n第二段');
    const first = doc.locator('p').first();
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 610 });
      await first.tap();
      await page.getByTestId('visual-line-handle').tap();
      const menu = page.getByTestId('visual-line-menu');
      await expect(menu).toBeInViewport({ ratio: 0.98 });
      await menu.getByTestId('live-insert-date').tap();
      await expect(page.getByTestId('live-token-dialog')).toBeInViewport({ ratio: 0.98 });
      await page.getByTestId('live-token-cancel').tap();
      await expect(doc).toBeFocused();
      await placeCaret(first);
      await page.keyboard.press('Shift+ArrowLeft');
      await page.keyboard.press('Shift+ArrowLeft');
      const tools = page.getByTestId('live-selection-toolbar');
      await expect(tools).toBeInViewport({ ratio: 0.98 });
      const controls = tools.locator('button:visible');
      await expect
        .poll(() =>
          controls.evaluateAll((buttons) =>
            buttons.every((b) => {
              const box = b.getBoundingClientRect();
              return (
                box.left >= 0 && box.right <= innerWidth && box.width >= 24 && box.height >= 24
              );
            }),
          ),
        )
        .toBe(true);
      await tools.getByTestId('live-command-underline').tap();
      await expect
        .poll(async () => (await read()).content)
        .toBe(width === 320 ? '准备<u>讨论</u>\n\n第二段' : '准备讨论\n\n第二段');
      await page.keyboard.press('Escape');
      await placeCaret(first);
    }
  });
});
