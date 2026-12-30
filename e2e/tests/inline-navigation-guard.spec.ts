import { randomUUID } from 'node:crypto';
import { type Page, expect, test } from '@playwright/test';
import { browserFetch, expectOk } from '../helpers/api';
import { loginEditor, placeCaret } from '../helpers/visualEditor';
import MovePageDialog from '../pages/MovePageDialog';
import TreeView from '../pages/TreeView';
import { toAppPath } from '../pages/appPath';

async function createDocument(page: Page, content: string, parent?: { id: string; slug: string }) {
  const slug = 'switch-' + randomUUID();
  const api = toAppPath('/api/pages');
  const { id, version } = expectOk(
    await browserFetch<{ id: string; version: string }>(page, api, {
      method: 'POST',
      body: { parentId: parent?.id ?? null, kind: 'page', title: slug, slug },
    }),
    'create document',
  );
  const url = api + '/' + id;
  expectOk(
    await browserFetch(page, url, {
      method: 'PUT',
      body: { version, title: slug, slug, content, tags: [], properties: {} },
    }),
    'initialize document',
  );
  return {
    content,
    slug,
    link: page.getByTestId('tree-node-link-' + id),
    path: toAppPath('/' + (parent ? parent.slug + '/' : '') + slug),
    // Read by ID so the delayed by-path request never blocks verification.
    read: async () => expectOk(await browserFetch<{ content: string }>(page, url), 'read').content,
  };
}

async function ready(page: Page, content: string) {
  await expect(page.getByTestId('live-status')).toHaveAttribute('data-status', 'saved', {
    timeout: 15000,
  });
  const editor = page.locator('article .live-editor');
  await expect(editor).toHaveAttribute('contenteditable', 'true');
  await expect(editor).toHaveText(content);
  return editor.locator('p').first();
}

test.describe('inline navigation while the destination is loading', () => {
  test.skip(
    process.env.E2E_INLINE_EDITING !== '1' || process.env.E2E_COLLABORATION !== '1',
    'Enable inline editing and collaboration',
  );

  test('moving the open document waits for unsent typing, then keeps saving to its ID', async ({
    page,
  }) => {
    await loginEditor(page);
    const slug = 'parent-' + randomUUID();
    const { id } = expectOk(
      await browserFetch<{ id: string }>(page, toAppPath('/api/pages'), {
        method: 'POST',
        body: { parentId: null, kind: 'section', title: slug, slug },
      }),
      'create parent',
    );
    const child = await createDocument(page, 'Original', { id, slug });
    await page.goto(child.path);
    const line = await ready(page, child.content);
    await placeCaret(line);
    const collaboration = '**/collaboration';
    await page.route(collaboration, (route) => route.abort());
    await page.keyboard.insertText(' draft');
    await expect(page.getByTestId('live-status')).toHaveAttribute('data-status', 'offline');
    await new TreeView(page).openMoveDialogForPage(slug, child.slug);
    const move = new MovePageDialog(page);
    await move.selectNewParentAsTopLevel();
    await move.clickMoveButton();
    await expect(
      page.getByText('Wait for saving or resolve the conflict first.', { exact: true }),
    ).toBeVisible();
    await expect(page.getByTestId('move-page-dialog-button-confirm')).toBeEnabled();
    await expect(page).toHaveURL((url) => url.pathname === child.path);
    expect(await child.read()).toBe('Original');

    await page.unroute(collaboration);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect.poll(child.read).toBe('Original draft');
    await move.clickMoveButton();
    await expect(page).toHaveURL((url) => url.pathname === toAppPath('/' + child.slug));
    await placeCaret(await ready(page, 'Original draft'));
    await page.keyboard.insertText(' saved');
    await expect.poll(child.read).toBe('Original draft saved');
  });

  for (const skipAhead of [false, true]) {
    test(
      skipAhead
        ? 'navigating from A through a pending B to C saves only to C'
        : 'a pending navigation to B cannot accept typing into A',
      async ({ page }) => {
        await loginEditor(page);
        const a = await createDocument(page, 'First document');
        const b = await createDocument(page, 'Second document');
        const destination = skipAhead ? await createDocument(page, 'Third document') : b;
        await page.goto(a.path);
        const firstLine = await ready(page, a.content);
        await placeCaret(firstLine);
        await page.keyboard.press('Shift+ArrowLeft');
        await expect(page.getByTestId('live-selection-toolbar')).toBeVisible();
        const box = await firstLine.boundingBox();
        if (!box) throw new Error('Missing first paragraph');

        let release!: () => void;
        const gate = new Promise<void>((resolve) => {
          release = resolve;
        });
        const isB = (url: URL) =>
          url.pathname === toAppPath('/api/pages/by-path') &&
          url.searchParams.get('path') === b.slug;
        await page.route(isB, async (route) => {
          await gate;
          await route.continue();
        });

        try {
          // Wait for the real navigation request and keep B pending without a timer.
          const started = page.waitForRequest((req) => isB(new URL(req.url())));
          await b.link.click();
          await started;
          await expect(page).toHaveURL((url) => url.pathname === b.path);
          await expect(b.link).toHaveAttribute('aria-current', 'page');
          await expect(page.locator('article .live-editor')).toBeHidden();
          await expect(page.getByTestId('live-selection-toolbar')).toBeHidden();
          await expect(page.getByTestId('visual-line-handle')).toBeHidden();
          await expect(page.getByTestId('live-find-button')).toBeHidden();

          // Try to type exactly where A used to be. Even a local A draft is a regression.
          await page.mouse.click(box.x + 10, box.y + box.height / 2);
          await page.keyboard.insertText('Must not be saved');
          if (skipAhead) {
            await destination.link.click();
            await ready(page, destination.content);
          }
        } finally {
          release();
        }

        await expect(page).toHaveURL((url) => url.pathname === destination.path);
        const line = await ready(page, destination.content);
        await placeCaret(line);
        await page.keyboard.insertText(' edited');
        await expect
          .poll(destination.read, { timeout: 12000 })
          .toBe(destination.content + ' edited');
        await ready(page, destination.content + ' edited');
        expect(await a.read()).toBe(a.content);
        if (skipAhead) expect(await b.read()).toBe(b.content);
        await a.link.click();
        await ready(page, a.content);
        await expect(page.getByTestId('live-resume')).toHaveCount(0);
      },
    );
  }
});
