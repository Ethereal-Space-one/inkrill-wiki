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
  const trigger = page.getByTestId('visual-line-handle');
  await expect(trigger).toBeInViewport({ ratio: 0.99 });
  // The small visible cross has a larger hit area without shifting the paragraph.
  expect(
    await trigger.evaluate((el) => {
      const { height } = el.getBoundingClientRect();
      const hit = getComputedStyle(el, '::before');
      return height - Math.min(0, parseFloat(hit.top)) - Math.min(0, parseFloat(hit.bottom));
    }),
  ).toBeGreaterThanOrEqual(40);
  await trigger.tap();
  await expect(page.getByTestId('visual-line-menu')).toBeInViewport({ ratio: 0.99 });
  await page.getByTestId('visual-line-format-heading2').tap();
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

test('double-tapping a word shows a single selection toolbar and saves the selected word in bold', async ({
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
  await expect(page.getByTestId('visual-line-handle')).toBeHidden();
  const panel = page.getByTestId('live-selection-toolbar');
  await expect(panel).toBeVisible();
  await page.setViewportSize(short);
  await expect(panel).toBeInViewport({ ratio: 0.99 });
  await expect(panel).toHaveAttribute('data-docked', '');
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
        const buttons = [...el.querySelectorAll('button')]
          .map((b) => b.getBoundingClientRect())
          .filter((b) => b.width);
        return (
          r.top >= bounds.top &&
          r.bottom >= innerHeight - 8 &&
          r.bottom <= innerHeight &&
          buttons.length > 0 &&
          buttons.every(
            (b) =>
              b.width >= 24 &&
              b.height >= 24 &&
              b.left >= 0 &&
              b.right <= innerWidth &&
              Math.abs(b.top - buttons[0].top) < 2,
          )
        );
      }),
    )
    .toBe(true);
  const bold = page.getByTestId('live-command-bold');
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
      await last.evaluate((el) =>
        el.addEventListener(
          'pointerup',
          (event) => {
            const tap = event as PointerEvent;
            document.documentElement.setAttribute('data-tap-x', String(tap.clientX));
            document.documentElement.setAttribute('data-tap-y', String(tap.clientY));
          },
          { once: true },
        ),
      );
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
      await expect(page.getByTestId('live-selection-toolbar')).toBeHidden();
      const toolbar = page.getByTestId('visual-line-handle');
      await expect(toolbar).toBeVisible();
      // WebKit can replay a mouse move at the tap coordinates after the
      // keyboard scrolls that line away. It must not replace the touch target.
      await expect.poll(() => caretClearance(last)).toBeGreaterThanOrEqual(8);
      await last.evaluate((el) => {
        const x = document.documentElement.getAttribute('data-tap-x');
        const y = document.documentElement.getAttribute('data-tap-y');
        if (x === null || y === null) throw new Error('Missing tap coordinates');
        el.dispatchEvent(
          new PointerEvent('pointermove', {
            bubbles: true,
            pointerType: 'mouse',
            clientX: Number(x),
            clientY: Number(y),
          }),
        );
      });
      // Check the settled touch handle, not just its first visible frame.
      await page
        .locator('article .inline-document')
        .dispatchEvent('pointerleave', { pointerType: 'mouse', bubbles: false });
      await expect
        .poll(() =>
          toolbar.evaluate((el) => {
            const box = el.getBoundingClientRect();
            const scroller = document.getElementById('scroll-container')!.getBoundingClientRect();
            return (
              box.top >= scroller.top &&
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

test('find keeps its input and a final match visible when the keyboard opens and pans', async ({
  page,
}) => {
  const content = [...Array.from({ length: 32 }, (_, i) => '今日复核 ' + i), '最后一行'].join(
    '\n\n',
  );
  const { editor, read } = await openDocument(page, content);
  await page.getByTestId('toolbar-overflow-button').tap();
  await page.getByTestId('live-find-menu-item').tap();
  const query = page.getByTestId('live-find-query');
  await query.fill('最后');
  const find = page.getByTestId('live-find');
  await expect(find).toContainText('1/1');
  const visible = () =>
    find.evaluate((el) => {
      const bounds = el.getBoundingClientRect();
      const match = document
        .querySelector('article .live-editor p:last-child')!
        .getBoundingClientRect();
      const v = window.visualViewport!;
      return (
        bounds.top >= v.offsetTop &&
        match.top >= bounds.bottom &&
        match.bottom <= v.height + v.offsetTop
      );
    });
  await expect.poll(visible).toBe(true);
  await page.evaluate((height) => {
    const v = window.visualViewport!;
    Object.defineProperty(v, 'height', { configurable: true, value: height });
    v.dispatchEvent(new Event('resize'));
  }, short.height);
  await expect.poll(visible).toBe(true);
  await expect(query).toBeFocused();
  await page.getByTestId('live-find-expand').tap();
  const replacement = page.getByTestId('live-replacement');
  await replacement.fill('确定');
  await page.evaluate(() => {
    const v = window.visualViewport!;
    Object.defineProperty(v, 'offsetTop', { configurable: true, value: 94 });
    v.dispatchEvent(new Event('scroll'));
  });
  await expect.poll(visible).toBe(true);
  await expect(replacement).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(editor).toBeFocused();
  await expect(find).toBeHidden();
  expect(
    await page
      .locator('.app-layout__main-column')
      .evaluate((column) => (column as HTMLElement).style.paddingBlock),
  ).toBe('');
  expect(await read()).toBe(content);
});

test('a long upload name cannot cover the file actions or delete confirmation', async ({
  page,
}) => {
  const { editor, read } = await openDocument(page, '复核事项');
  await page.setViewportSize(short);
  await editor.locator('p').tap();
  await page.getByTestId('visual-line-handle').tap();
  await page.getByTestId('live-command-files').tap();
  const manager = page.getByRole('dialog');
  const name = 'notes-'.repeat(15) + 'review.txt';
  await manager.locator('input[type=file]').setInputFiles({
    name,
    mimeType: 'text/plain',
    buffer: Buffer.from('notes'),
  });
  await expect(manager.getByRole('status')).toContainText(name);
  await expect(page.locator('[data-sonner-toast][data-type="success"]')).toHaveCount(0);
  const row = page.getByTestId('asset-item');
  const remove = row.getByTestId('asset-delete-button');
  await expect(remove).toBeInViewport({ ratio: 0.99 });
  await remove.tap();
  const dialog = page.getByTestId('asset-delete-confirmation');
  await expect(dialog).toContainText(name);
  const cancel = dialog.getByRole('button', { name: /^(Cancel|取消)$/ });
  await expect(cancel).toBeFocused();
  await expect(cancel).toBeInViewport({ ratio: 0.99 });
  await expect(page.getByTestId('asset-delete-confirm')).toBeInViewport({ ratio: 0.99 });
  await cancel.tap();
  await expect(dialog).toHaveCount(0);
  await expect(remove).toBeFocused();
  await expect(row).toContainText(name);
  expect(await read()).toBe('复核事项');
});

test('real mouse movement after a tap changes the line target', async ({ page }) => {
  const { editor, read } = await openDocument(page, '上方文字\n\n下方文字');
  const lines = editor.locator('p');
  const handle = page.getByTestId('visual-line-handle');
  await lines.last().tap();
  await expect(handle).toBeVisible();
  const first = await lines.first().boundingBox();
  if (!first) throw new Error('Missing first line');
  await page.mouse.move(first.x + 4, first.y + 8);
  await expect
    .poll(async () => {
      const box = await handle.boundingBox();
      return box && box.y + box.height / 2 < first.y + first.height;
    })
    .toBe(true);
  await handle.click();
  await page.getByTestId('visual-line-format-heading2').click();
  await expect.poll(read).toBe('## 上方文字\n\n下方文字');
});

test('keeps a tap that happens before the line controls mount on the next frame', async ({
  page,
}) => {
  // Simulate a busy first paint. A touch can arrive when the document is
  // already editable but its controls have not finished mounting.
  await page.addInitScript(() => {
    const raf = window.requestAnimationFrame.bind(window);
    const pending = new Map<number, FrameRequestCallback>();
    const cancel = window.cancelAnimationFrame.bind(window);
    let seq = 0;
    window.requestAnimationFrame = (callback) => {
      if (!document.querySelector('article .live-editor[contenteditable=true]'))
        return raf(callback);
      pending.set(--seq, callback);
      return seq;
    };
    window.cancelAnimationFrame = (id) => {
      if (!pending.delete(id)) cancel(id);
    };
    window.addEventListener(
      'resume-paint',
      () => {
        window.requestAnimationFrame = raf;
        window.cancelAnimationFrame = cancel;
        for (const callback of pending.values()) raf(callback);
        pending.clear();
      },
      { once: true },
    );
  });
  const text = '早到的点击\n\n末段核对';
  const { editor, read } = await openDocument(page, text);
  const last = editor.locator('p').last();
  const box = await last.boundingBox();
  expect(box).not.toBeNull();
  await page.touchscreen.tap(box!.x + 24, box!.y + box!.height / 2);
  await page.evaluate(() => window.dispatchEvent(new Event('resume-paint')));
  await expect(editor).toBeFocused();
  await expect.poll(() => caretClearance(last)).toBeGreaterThanOrEqual(0);
  await page.evaluate((height) => {
    const viewport = window.visualViewport!;
    Object.defineProperty(viewport, 'height', { configurable: true, value: height });
    viewport.dispatchEvent(new Event('resize'));
  }, short.height);
  const handle = page.getByTestId('visual-line-handle');
  await expect(handle).toBeVisible();
  await handle.tap();
  await page.getByTestId('visual-line-format-heading2').tap();
  await expect.poll(read).toBe('早到的点击\n\n## 末段核对');
});
