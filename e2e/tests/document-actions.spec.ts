import { randomUUID } from 'node:crypto';
import { type Page, expect, test } from '@playwright/test';
import { browserFetch, expectOk } from '../helpers/api';
import { loginEditor } from '../helpers/visualEditor';
import { toAppPath } from '../pages/appPath';

async function openDocument(page: Page) {
  await loginEditor(page);
  const slug = 'actions-' + randomUUID();
  const api = toAppPath('/api/pages');
  const { id, version } = expectOk(
    await browserFetch<{ id: string; version: string }>(page, api, {
      method: 'POST',
      body: { parentId: null, kind: 'page', title: slug, slug },
    }),
    'create',
  );
  expectOk(
    await browserFetch(page, api + '/' + id, {
      method: 'PUT',
      body: {
        version,
        title: slug,
        slug,
        content: 'Draft',
        tags: ['writing'],
        properties: { team: 'Research' },
      },
    }),
    'initialize',
  );
  await page.goto(toAppPath('/' + slug));
  await expect(page.getByTestId('live-status')).toHaveAttribute('data-status', 'saved', {
    timeout: 15000,
  });
  return { id, slug };
}

function notification(page: Page, type: 'success' | 'error' | 'info') {
  return page.locator(`[data-sonner-toast][data-type="${type}"]`).first();
}

test.describe('inline document actions', () => {
  test.skip(
    process.env.E2E_INLINE_EDITING !== '1' || process.env.E2E_COLLABORATION !== '1',
    'Enable inline editing and collaboration',
  );

  test('keeps a single bar, stable text and reachable actions across breakpoints', async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const { id } = await openDocument(page);
    const readVersion = async () =>
      expectOk(
        await browserFetch<{ version: string }>(page, toAppPath('/api/pages/' + id)),
        'read document',
      ).version;
    const version = await readVersion();
    const more = page.getByTestId('toolbar-overflow-button');
    const header = page.locator('header.app-layout__header');
    const text = page.locator('article .live-editor > p').first();
    const title = header.getByTestId('document-info');
    const format = header.getByTestId('live-commands');
    await expect(header.getByRole('toolbar')).toHaveCount(2);
    await expect(header.getByTestId('live-toolbar')).toHaveCount(1);
    await page.evaluate(() => document.fonts.ready);
    for (const width of [1440, 1280, 820, 768, 767, 390, 320]) {
      await page.setViewportSize({ width, height: 800 });
      await page.evaluate(
        () =>
          new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          ),
      );
      const share = page.getByTestId('page-permalink-button');
      if (width === 1280) {
        await share.focus();
        await page.keyboard.press('ArrowRight');
        await expect(page.getByTestId('live-find-button')).toBeFocused();
        await page.setViewportSize({ width: 390, height: 800 });
        await expect(more).toBeFocused();
        await page.setViewportSize({ width, height: 800 });
        await expect(share).toBeVisible();
      }
      for (const target of [title, format, more]) await expect(target).toBeInViewport({ ratio: 1 });
      const start = await text.boundingBox();
      expect(start).not.toBeNull();
      expect(
        await page.locator('#scroll-container').evaluate((el) => el.getBoundingClientRect().top),
      ).toBeLessThanOrEqual(width < 768 ? 52 : 56);
      expect(await header.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      await format.click();
      await expect(page.getByTestId('live-command-menu')).toBeVisible();
      expect(await text.boundingBox()).toEqual(start);
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('live-command-menu')).toBeHidden();
      await more.click();
      await expect(page.getByTestId('live-preview-menu-item')).toBeVisible();
      for (const action of ['page-permalink', 'live-find']) {
        await expect(
          page.getByTestId(action + '-button').or(page.getByTestId(action + '-menu-item')),
        ).toHaveCount(1);
      }
      expect(await text.boundingBox()).toEqual(start);
      await page.keyboard.press('Escape');
      await expect(more).toBeFocused();
      expect(await text.boundingBox()).toEqual(start);
    }
    expect(await readVersion()).toBe(version);
  });

  test('returns to More between preview, source and organization dialogs', async ({ page }) => {
    const { id } = await openDocument(page);
    expectOk(
      await browserFetch(page, toAppPath('/api/pages'), {
        method: 'POST',
        body: { parentId: id, kind: 'page', title: 'Child', slug: 'child' },
      }),
      'create child to enable sorting',
    );
    await page.reload();
    await expect(page.getByTestId('live-status')).toHaveAttribute('data-status', 'saved');
    const trigger = page.getByTestId('toolbar-overflow-button');
    for (const action of [
      'live-preview',
      'live-source',
      'rename-page',
      'move-page',
      'sort-children',
    ]) {
      await trigger.press('Enter');
      await page.getByTestId(action + '-menu-item').press('Enter');
      await expect(page.getByRole('dialog')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect(trigger).toBeFocused();
    }
  });

  test('keeps the title and folded controls when the tree is unavailable', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 720 });
    const { id, slug } = await openDocument(page);
    await page.route('**/api/tree', (route) =>
      route.fulfill({ status: 503, json: { error: 'offline' } }),
    );
    await page.reload();
    await expect(page.getByTestId('live-status')).toHaveAttribute('data-status', 'saved');
    const title = page.getByTestId('document-info');
    await expect(title).toContainText(slug);
    await title.click();
    await expect(page.getByTestId('favorite-toggle-' + id)).toBeVisible();
    await expect(page.getByTestId('document-focus')).toBeVisible();
    await expect(page.locator('.document-info-panel nav')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(title).toBeFocused();
  });

  test('returns focus to the title when controls fold into document info', async ({ page }) => {
    const { id } = await openDocument(page);
    const info = page.getByTestId('document-info');
    const focus = page.getByTestId('document-focus');
    await page
      .locator('header')
      .getByTestId('favorite-toggle-' + id)
      .focus();
    await page.setViewportSize({ width: 320, height: 720 });
    await expect(info).toBeFocused();
    await expect(focus).toBeHidden();
    await info.press('Enter');
    await focus.press('Enter');
    await expect(focus).toHaveAttribute('aria-pressed', 'true');
    // The header renders before the closing dialog releases its focus trap.
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(focus).not.toHaveAttribute('aria-hidden', 'true');
    await focus.press('Enter');
    await expect(focus).toBeHidden();
    await expect(info).toBeFocused();
  });

  test('returns keyboard focus to the menu trigger and previews the current draft', async ({
    page,
  }) => {
    await openDocument(page);
    const body = page.locator('article .live-editor');
    await body.locator('p').first().click();
    await page.keyboard.press('End');
    await page.keyboard.insertText(' in progress');
    const trigger = page.getByTestId('toolbar-overflow-button');
    await trigger.press('Enter');
    await expect(trigger).toHaveAttribute('aria-expanded', 'true');
    await page.keyboard.press('Escape');
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');
    await expect(trigger).toBeFocused();

    await page.keyboard.press('Enter');
    await page.getByTestId('live-preview-menu-item').press('Enter');
    const preview = page.getByTestId('live-preview');
    await expect(preview).toContainText('Draft in progress');
    await expect(preview.locator('[contenteditable=true]')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(preview).toBeHidden();
    await expect(trigger).toBeFocused();
    await expect(body).toContainText('Draft in progress');
    await expect(body).toHaveAttribute('contenteditable', 'true');
  });

  test('rolls back a failed favorite, then persists a successful retry', async ({ page }) => {
    const { id } = await openDocument(page);
    const star = page.locator('.page-viewer__subheader').getByTestId('favorite-toggle-' + id);
    await expect(star).toHaveAttribute('aria-pressed', 'false');
    await page.route(
      '**/api/pages/' + id + '/favorite',
      (route) => route.fulfill({ status: 503, json: { error: 'Temporary failure' } }),
      { times: 1 },
    );
    await star.press('Space');
    await expect(notification(page, 'error')).toBeVisible();
    await expect(star).toHaveAttribute('aria-pressed', 'false');
    await star.click();
    await expect(notification(page, 'success')).toBeVisible();
    await expect(star).toHaveAttribute('aria-pressed', 'true');
    await page.reload();
    await expect(star).toHaveAttribute('aria-pressed', 'true');
  });

  for (const denied of [true, false]) {
    test('reports ' + (denied ? 'denied' : 'successful') + ' permalink copy', async ({ page }) => {
      const { id, slug } = await openDocument(page);
      // Block both the Clipboard API and the legacy fallback from touching the system clipboard.
      await page.evaluate((deny) => {
        Object.defineProperty(navigator, 'clipboard', {
          value: {
            async writeText(value: string) {
              document.documentElement.dataset.copyRequest = value;
              if (deny) throw new DOMException('Denied', 'NotAllowedError');
            },
          },
        });
        Object.defineProperty(document, 'execCommand', { value: () => false });
      }, denied);
      const expected = new URL(toAppPath('/p/' + id + '/' + slug), page.url()).href;
      await page.getByTestId('page-permalink-button').click();
      const url = page.getByTestId('permalink-dialog-url-input');
      await expect(url).toHaveValue(expected);
      await expect(url).not.toBeEditable();
      const link = page.getByTestId('permalink-dialog-open-button');
      await expect(link).toHaveAttribute('href', expected);
      await expect(link).toHaveAttribute('target', '_blank');
      const copy = page.getByTestId('permalink-dialog-copy-button');
      await copy.click();
      await expect(page.locator('html')).toHaveAttribute('data-copy-request', expected);
      await expect(copy).toHaveAttribute('data-copied', String(!denied));
      await expect(notification(page, denied ? 'error' : 'success')).toBeVisible();
      if (denied) {
        await expect(notification(page, 'success')).toHaveCount(0);
        await expect(url).toBeVisible();
      }
      await page.keyboard.press('Escape');
      await expect(url).toBeHidden();
      await expect(page.getByTestId('page-permalink-button')).toBeFocused();
    });
  }
  test('keeps focus view local, preserves the editor and handles Escape one level at a time', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1365, height: 800 });
    await openDocument(page);
    const doc = page.locator('article .live-editor');
    const original = await doc.elementHandle();
    const focus = page.getByTestId('document-focus');
    const sidebar = page.getByTestId('sidebar-toggle-button');
    const expanded = await sidebar.getAttribute('aria-expanded');
    await doc.locator('p').click();
    await page.keyboard.press('End');
    await page.keyboard.insertText(' under review');
    await focus.click();
    await expect(sidebar).toBeHidden();
    await expect(focus).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('toolbar-overflow-button')).toBeVisible();
    await expect.poll(() => doc.evaluate((el) => el.clientWidth)).toBeGreaterThan(680);
    await page.getByTestId('live-commands').click();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('live-command-menu')).toBeHidden();
    await expect(focus).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Escape');
    await expect(focus).toHaveAttribute('aria-pressed', 'false');
    await expect(sidebar).toBeVisible();
    expect(await sidebar.getAttribute('aria-expanded')).toBe(expanded);
    expect(await original?.evaluate((el) => el.isConnected)).toBe(true);
    await expect(page.getByTestId('live-status')).toHaveAttribute('data-status', 'saved');
    await page.reload();
    await expect(doc).toContainText('under review');
  });

  test('honors reduced motion and keeps the title, properties, tags and menus usable at 320px', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 665 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const { slug } = await openDocument(page);
    const toolbar = page.locator('.page-viewer__subheader');
    expect(await toolbar.evaluate((el) => el.clientHeight)).toBeLessThan(56);
    const saved = page.getByTestId('live-status').locator('span');
    await expect(saved).toHaveText('Saved');
    await expect(saved).toBeInViewport({ ratio: 1 });
    expect(
      await saved.evaluate((el) => el.clientWidth >= el.scrollWidth && el.clientHeight > 1),
    ).toBe(true);
    for (const id of [
      'document-info',
      'live-commands',
      'toolbar-overflow-button',
      'toc-dropdown-version-history',
    ])
      await expect(page.getByTestId(id)).toBeInViewport({ ratio: 1 });
    await page.getByTestId('live-commands').click();
    const menu = page.getByTestId('live-command-menu');
    await expect(menu).toBeInViewport({ ratio: 1 });
    await expect(menu).toHaveCSS('animation-name', 'none');
    await page.keyboard.press('Escape');
    await page.getByTestId('document-info').click();
    const info = page.locator('.document-info-panel');
    await expect(info.getByRole('heading')).toHaveText(slug);
    await expect(info.getByTestId('document-focus')).toBeInViewport();
    await expect(info.locator('.favorite-toggle-button')).toBeInViewport();
    await info.locator('.page-metadata__props-toggle').click();
    await expect(info.locator('dd')).toHaveText('Research');
    expect(await info.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await info.locator('.page-metadata__tag-chip').click();
    await expect(info).toBeHidden();
    await expect(page.getByTestId('sidebar-toggle-button')).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    await expect.poll(() => new URL(page.url()).searchParams.get('tags')).toBe('writing');
  });

  test('supports keyboard selection, line formatting and history without leaving the document', async ({
    page,
  }) => {
    // Resize dismisses open block menus. Start with a narrow viewport.
    await page.setViewportSize({ width: 320, height: 680 });
    await openDocument(page);
    const start = page.url();
    const doc = page.locator('article .live-editor');
    await doc.locator('p').click();
    await page.keyboard.press('End');
    await page.keyboard.press('Shift+ArrowLeft');
    await expect(page.getByTestId('live-selection-tools')).toHaveCount(0);
    await page.keyboard.press('Alt+F10');
    await expect(page.getByTestId('live-command-bold')).toBeFocused();
    await page.keyboard.press('ArrowRight');
    const italic = page.getByTestId('live-command-italic');
    await expect(
      (await italic.isVisible()) ? italic : page.getByTestId('live-commands'),
    ).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(doc).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('Shift+F10');
    await expect(page.getByTestId('visual-line-menu')).toBeInViewport({ ratio: 1 });
    await page.keyboard.press('Escape');
    await expect(doc).toBeFocused();
    await page.keyboard.press('Control+h');
    await expect(page.getByTestId('page-history-drawer')).toBeVisible();
    expect(page.url()).toBe(start);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('toc-dropdown-version-history')).toBeFocused();
  });

  test('shows up-to-date Markdown, properties and downloads in the compact menu', async ({
    page,
  }) => {
    const { slug } = await openDocument(page);
    await page.getByTestId('document-focus').click();
    const trigger = page.getByTestId('toolbar-overflow-button');
    for (const [action, dialog] of [
      ['details', 'page-details'],
      ['source', 'live-source'],
    ]) {
      await trigger.click();
      await page.getByTestId('live-' + action + '-menu-item').click();
      await expect(page.getByTestId(dialog)).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(trigger).toBeFocused();
      await expect(page.getByTestId('document-focus')).toHaveAttribute('aria-pressed', 'true');
    }
    await trigger.click();
    await page.getByTestId('live-find-menu-item').click();
    const query = page.getByTestId('live-find-query');
    await expect(page.getByRole('menu')).toHaveCount(0);
    await expect(query).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(query).toBeHidden();
    await expect(page.getByTestId('document-focus')).toHaveAttribute('aria-pressed', 'true');
    await trigger.click();
    const download = page.waitForEvent('download');
    await page.getByTestId('live-download-menu-item').click();
    const file = await download;
    expect(file.suggestedFilename()).toBe(slug + '.md');
    expect(await file.failure()).toBeNull();
    await expect(notification(page, 'info')).toBeVisible();
  });
  test('keeps actions reachable and animates only when requested', async ({ page }) => {
    await openDocument(page);
    const focus = page.getByTestId('document-focus');
    for (const mode of ['no-preference', 'reduce'] as const) {
      await page.emulateMedia({ reducedMotion: mode });
      await focus.hover();
      await page.mouse.down();
      try {
        await expect(focus).toHaveCSS('scale', mode === 'no-preference' ? '0.94' : 'none');
      } finally {
        await page.mouse.move(2, 2);
        await page.mouse.up();
      }
      await page.getByTestId('live-commands').click();
      const menu = page.getByTestId('live-command-menu');
      await expect(menu).toHaveCSS(
        'animation-name',
        mode === 'no-preference' ? 'document-menu-in' : 'none',
      );
      await page.keyboard.press('Escape');
      await expect(menu).toBeHidden();
    }
  });

  test.describe('touch', () => {
    test.use({ viewport: { width: 320, height: 400 }, hasTouch: true, isMobile: true });
    test('reaches the final format item in a short viewport without moving the article', async ({
      page,
    }) => {
      await openDocument(page);
      const trigger = page.getByTestId('live-commands');
      const p = page.locator('article .live-editor p').first();
      await p.tap();
      const before = await p.boundingBox();
      await trigger.tap();
      await expect(page.getByTestId('live-panel-insert')).toHaveCount(0);
      const last = page.getByTestId('live-command-pastePlain');
      await last.scrollIntoViewIfNeeded();
      // Fractional device pixels may clip a fraction of the bottom border.
      await expect(last).toBeInViewport({ ratio: 0.99 });
      await expect(page.getByTestId('live-command-menu')).toBeInViewport({ ratio: 0.99 });
      expect(await p.boundingBox()).toEqual(before);
      await last.tap();
      await expect(page.getByTestId('live-command-menu')).toHaveCount(0);
      await page.keyboard.press('Escape');
      await page.getByTestId('toolbar-overflow-button').tap();
      await page.getByTestId('live-find-menu-item').tap();
      await page.getByTestId('live-find-expand').tap();
      const panel = await page.getByTestId('live-find').boundingBox();
      expect(panel && panel.y + panel.height).toBeLessThan((await p.boundingBox())!.y);
    });
  });
});
