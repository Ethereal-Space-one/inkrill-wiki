import { randomUUID } from 'node:crypto';
import { type Locator, type Page, expect, test } from '@playwright/test';
import { browserFetch, createPage, expectOk, pageByPathUrl } from '../helpers/api';
import { loginEditor } from '../helpers/visualEditor';
import { toAppPath } from '../pages/appPath';

test.skip(
  process.env.E2E_INLINE_EDITING !== '1' || process.env.E2E_COLLABORATION !== '1',
  'Enable inline editing and collaboration',
);
test.use({
  hasTouch: true,
  isMobile: true,
  deviceScaleFactor: 2,
  viewport: { width: 320, height: 640 },
  locale: 'zh-CN',
});

async function openDocument(page: Page, content: string) {
  await loginEditor(page);
  const slug = 'mobile-' + randomUUID();
  await createPage(page, { title: '复核记录', slug, content });
  await page.goto(toAppPath('/' + slug));
  const editor = page.locator('article .live-editor');
  await expect(editor).toHaveAttribute('contenteditable', 'true');
  await expect(page.getByTestId('live-status')).toHaveAttribute('data-status', 'saved');
  const read = async () =>
    expectOk(
      await browserFetch<{ content: string }>(page, toAppPath(pageByPathUrl(slug))),
      'document',
    ).content;
  return { editor, read };
}

const short = { width: 320, height: 310 };

test('keeps the command menu and page actions usable on a short screen', async ({ page }) => {
  const { editor, read } = await openDocument(page, '复核事项');
  await editor.locator('p').tap();
  await page.setViewportSize(short);
  const trigger = page.getByTestId('live-commands');
  await expect(trigger).toBeInViewport({ ratio: 0.99 });
  expect(
    await trigger.evaluate((el) => parseFloat(getComputedStyle(el).width)),
  ).toBeGreaterThanOrEqual(38);
  await trigger.tap();
  await expect(page.getByTestId('live-command-menu')).toBeInViewport({ ratio: 0.99 });
  await page.getByTestId('live-command-heading2').tap();
  await expect.poll(read).toBe('## 复核事项');
  await page.getByTestId('toolbar-overflow-button').tap();
  await expect(page.getByRole('menu')).toBeInViewport({ ratio: 0.99 });
  await page.getByTestId('live-preview-menu-item').tap();
  await expect(page.getByTestId('live-preview')).toContainText('复核事项');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    short.width,
  );
});

test('focus mode keeps title, favorite and editor actions separate after following a peer', async ({
  page,
}) => {
  const { editor } = await openDocument(page, '甲区库存\n\n末段');
  const { language, autoSave } = expectOk(
    await browserFetch<{ language: string; autoSave: boolean }>(
      page,
      toAppPath('/api/user-settings'),
    ),
    'read preferences',
  );
  expectOk(
    await browserFetch(page, toAppPath('/api/user-settings'), {
      method: 'PUT',
      body: { autoSave: false, language: 'de' },
    }),
    'manual saving',
  );
  await page.reload();
  await expect(page.getByTestId('live-save')).toBeVisible();
  const peer = await page.context().newPage();
  try {
    await peer.goto(page.url());
    await peer.locator('article .live-editor p').last().tap();
    await page.setViewportSize(short);
    await expect(page.getByTestId('live-members')).toBeVisible();
    await expect
      .poll(async () => {
        const status = await page.getByTestId('live-status').boundingBox();
        const save = await page.getByTestId('live-save').boundingBox();
        return !!(status && save && status.width > 0 && status.x + status.width <= save.x);
      })
      .toBe(true);
    await page.getByTestId('document-info').tap();
    await page.locator('.document-info-panel').getByTestId('document-focus').tap();
    await expect(page.locator('.document-info-panel')).toBeHidden();
    await expect(page.getByTestId('document-focus')).toHaveAttribute('aria-pressed', 'true');
    await page.getByTestId('live-members').tap();
    await page.locator('[data-testid="live-person"]:not([data-disabled])').first().tap();
    await expect(page.getByTestId('live-back')).toBeVisible();
    const bar = page.locator('.page-viewer__subheader-inner');
    await expect
      .poll(() =>
        bar.evaluate((el) => {
          const buttons = Array.from(el.querySelectorAll('button'), (b) =>
            b.getBoundingClientRect(),
          ).filter((r) => r.width);
          return (
            el.scrollWidth <= el.clientWidth &&
            buttons.every(
              (b, i) =>
                b.left >= 0 &&
                b.right <= innerWidth &&
                buttons
                  .slice(0, i)
                  .every(
                    (a) =>
                      a.bottom <= b.top ||
                      b.bottom <= a.top ||
                      a.right <= b.left ||
                      b.right <= a.left,
                  ),
            )
          );
        }),
      )
      .toBe(true);
    await page.getByTestId('document-info').tap();
    const info = page.locator('.document-info-panel');
    await expect(info).toBeVisible();
    await info.getByRole('button', { name: /^(关闭|Close|Schließen)$/ }).tap();
    await expect(info).toBeHidden();
    const favorite = bar.locator('.favorite-toggle-button');
    await favorite.tap();
    await expect(favorite).toHaveAttribute('aria-pressed', 'true');
    await page.getByTestId('live-back').tap();
    await expect(editor).toBeVisible();
  } finally {
    await peer.close();
    expectOk(
      await browserFetch(page, toAppPath('/api/user-settings'), {
        method: 'PUT',
        body: { autoSave, language },
      }),
      'automatic saving',
    );
  }
});

test('the paste undo action stays above an overlay keyboard', async ({ page }) => {
  const { editor, read } = await openDocument(page, '保留');
  await editor.locator('p').tap();
  await editor.evaluate((root, height) => {
    const v = window.visualViewport!;
    Object.defineProperty(v, 'height', { configurable: true, value: height });
    v.dispatchEvent(new Event('resize'));
    const clipboard = new DataTransfer();
    clipboard.setData('text/plain', '## 采购记录\n\n**今日完成**');
    const paste = new ClipboardEvent('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(paste, 'clipboardData', { value: clipboard });
    root.dispatchEvent(paste);
  }, short.height);
  await expect(editor.locator('strong')).toHaveText('今日完成');
  const undo = page.locator('[data-sonner-toast] [data-action]');
  await expect(undo).toBeVisible();
  await expect
    .poll(() =>
      undo.evaluate((el) => {
        const r = el.getBoundingClientRect();
        return r.top >= 0 && r.bottom <= window.visualViewport!.height;
      }),
    )
    .toBe(true);
  await undo.tap();
  await expect(editor).toHaveText('保留');
  await expect.poll(read).toBe('保留');
});

test('double-tapping a word exposes its formatting controls and saves the selected word in bold', async ({
  page,
  browserName,
}) => {
  test.skip(
    browserName !== 'chromium',
    'Native double-tap selection requires Chromium touch emulation',
  );
  const { editor, read } = await openDocument(page, '复核 review 文件\n\n周一完成');
  const first = editor.locator('p').first();
  const box = (await first.boundingBox())!;
  const tap = () => page.touchscreen.tap(box.x + 15, box.y + 11);
  await tap();
  // The interval is part of the double-tap gesture, not an editor delay.
  await page.waitForTimeout(85);
  await tap();
  await expect.poll(() => page.evaluate(() => getSelection()?.toString())).toBe('复核');
  const panel = page.getByTestId('live-selection-tools');
  await expect(panel).toBeVisible();
  await page.setViewportSize(short);
  await expect(panel).toBeInViewport({ ratio: 0.99 });
  await expect
    .poll(() =>
      panel.evaluate((el) => {
        const s = getSelection();
        if (!s?.rangeCount || s.toString() !== '复核') return false;
        const text = s.getRangeAt(0).getBoundingClientRect();
        const tools = el.getBoundingClientRect();
        return (
          text.top >= 0 &&
          text.bottom <= innerHeight &&
          (tools.top >= text.bottom || tools.bottom <= text.top)
        );
      }),
    )
    .toBe(true);
  await expect
    .poll(() =>
      panel.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const bounds = document.getElementById('scroll-container')!.getBoundingClientRect();
        const trigger = document.querySelector('.inline-command-trigger')!.getBoundingClientRect();
        return (
          r.top >= bounds.bottom && r.right <= trigger.left && Math.abs(r.top - trigger.top) < 2
        );
      }),
    )
    .toBe(true);
  const bold = page.getByTestId('live-format-bold');
  await expect(bold).toBeInViewport({ ratio: 0.99 });
  await bold.tap();
  await expect.poll(read).toBe('**复核** review 文件\n\n周一完成');
  await page.reload();
  await expect(first.locator('strong')).toHaveText('复核');
});

// Read the actual collapsed selection, not the paragraph's bounding box.
async function caretClearance(line: Locator) {
  return line.evaluate((el) => {
    const s = getSelection();
    if (!s?.rangeCount || !s.isCollapsed || !el.contains(s.focusNode)) return -1;
    const rect = s.getRangeAt(0).getBoundingClientRect();
    const scroll = document.getElementById('scroll-container')!.getBoundingClientRect();
    const viewport = window.visualViewport!;
    if (!rect.height || rect.top < Math.max(scroll.top, viewport.offsetTop)) return -1;
    return Math.min(scroll.bottom, viewport.offsetTop + viewport.height) - rect.bottom;
  });
}

for (const mode of ['layout', 'visual only']) {
  test(
    'keeps the last caret above the keyboard before typing and after saving: ' + mode,
    async ({ page }) => {
      const original = [
        ...Array.from({ length: 30 }, (_, i) => '第' + (i + 1) + '批货品到货。'),
        '今日工作结束',
      ].join('\n\n');
      const { editor, read } = await openDocument(page, original);
      const last = editor.locator('p').last();
      await last.evaluate((el) => el.scrollIntoView({ block: 'end', behavior: 'instant' }));
      await last.tap();
      await expect(editor).toBeFocused();
      await expect.poll(() => caretClearance(last)).toBeGreaterThanOrEqual(0);
      if (mode === 'layout') await page.setViewportSize(short);
      else {
        // Model keyboards that cover part of the layout without resizing the window.
        await page.evaluate((height) => {
          const viewport = window.visualViewport!;
          Object.defineProperty(viewport, 'height', { configurable: true, value: height });
          viewport.dispatchEvent(new Event('resize'));
        }, short.height);
      }
      const insert = page.getByTestId('live-insert');
      await expect(insert).toBeVisible();
      await expect
        .poll(() =>
          insert.evaluate((el) => {
            const box = el.getBoundingClientRect();
            const scroller = document.getElementById('scroll-container')!.getBoundingClientRect();
            return (
              box.top >= scroller.bottom &&
              box.bottom <= visualViewport!.offsetTop + visualViewport!.height
            );
          }),
        )
        .toBe(true);
      await expect.poll(() => caretClearance(last)).toBeGreaterThanOrEqual(8);
      await expect(editor).toBeFocused();
      await page.keyboard.insertText('补充');
      await expect.poll(read).toBe(original + '补充');
      await expect.poll(() => caretClearance(last)).toBeGreaterThanOrEqual(8);
      await page.reload();
      await expect(last).toHaveText('今日工作结束补充');
    },
  );
}
