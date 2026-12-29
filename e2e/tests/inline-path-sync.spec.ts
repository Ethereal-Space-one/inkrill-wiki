import { randomUUID } from 'node:crypto';
import { type Page, expect, test } from '@playwright/test';
import { browserFetch, createPage, expectOk, pageByPathUrl } from '../helpers/api';
import { loginEditor, placeCaret } from '../helpers/visualEditor';
import EditPageMetadataDialog from '../pages/EditPageMetadataDialog';
import LoginPage from '../pages/LoginPage';
import MovePageDialog from '../pages/MovePageDialog';
import { toAppPath } from '../pages/appPath';

const inline = process.env.E2E_INLINE_EDITING === '1' && process.env.E2E_COLLABORATION === '1';
const initial = 'Original text';
const editor = (page: Page) => page.locator('.live-editor');
const link = (page: Page, id: string) => page.getByTestId('tree-node-link-' + id);
const status = (page: Page, state: string) =>
  expect(page.getByTestId('live-status')).toHaveAttribute('data-status', state, { timeout: 15000 });

async function api<T = unknown>(page: Page, url: string, method = 'GET', body?: unknown) {
  return expectOk(
    await browserFetch<T>(page, toAppPath(url), { method, body }),
    method + ' ' + url,
  );
}

async function create(
  page: Page,
  kind: 'page' | 'section',
  slug: string,
  parentId: string | null = null,
) {
  const { id, version } = await api<{ id: string; version: string }>(page, '/api/pages', 'POST', {
    kind,
    slug,
    title: slug,
    parentId,
  });
  if (kind === 'page') {
    await api(page, '/api/pages/' + id, 'PUT', { version, slug, title: slug, content: initial });
  }
  return id;
}

async function current(page: Page, id: string, path: string, content = initial, pending = false) {
  const route = toAppPath('/' + path);
  await expect(page).toHaveURL((url) => url.pathname === route, { timeout: 15000 });
  await expect(link(page, id)).toHaveAttribute('href', route);
  await expect(link(page, id)).toHaveAttribute('aria-current', 'page');
  await expect(link(page, id)).toBeVisible();
  if (inline) {
    await status(page, pending ? 'pending' : 'saved');
    await expect(editor(page)).toBeEditable();
    await expect(editor(page)).toHaveText(content);
  } else {
    await expect(page.locator('article.page-viewer__content')).toContainText(content);
  }
  expect(await api(page, pageByPathUrl(path))).toMatchObject({
    id,
    content: pending ? initial : content,
  });
}

async function append(page: Page, text: string) {
  await placeCaret(editor(page).locator('p').last());
  await page.keyboard.insertText(text);
}

test.describe('path changes while editing the same document', () => {
  for (const rewrite of [true, false]) {
    test(`a move with two referring pages ${rewrite ? 'rewrites links and permits immediate trash' : 'keeps the old addresses when unchecked'}`, async ({
      page,
    }) => {
      test.skip(!inline, 'Enable inline editing and collaboration');
      await loginEditor(page);
      const suffix = randomUUID().slice(0, 8);
      const slug = 'review-' + suffix;
      const target = 'archive-' + suffix;
      const root = await create(page, 'section', 'team-' + suffix);
      const id = await create(page, 'page', slug, root);
      const targetId = await create(page, 'section', target);
      const from = '/team-' + suffix + '/' + slug;
      const to = '/' + target + '/' + slug;
      const endpoint = '/api/pages/' + id;
      const sources = ['guide-' + suffix, 'training-' + suffix];
      // Two uses of one address on a single page share an index entry.
      const reference = (path: string) => '[Read](' + path + ') and [review](' + path + ')';
      for (const name of sources) {
        await createPage(page, { title: name, slug: name, content: reference(from) });
      }
      await expect
        .poll(
          async () =>
            (
              await api<{ counts: { affectedPages: number } }>(
                page,
                endpoint + '/refactor/preview',
                'POST',
                { kind: 'move', parentId: targetId },
              )
            ).counts.affectedPages,
        )
        .toBe(2);
      await page.goto(toAppPath(from));
      await status(page, 'saved');
      const dialog = new MovePageDialog(page);
      const openPreview = async () => {
        await page.getByTestId('toolbar-overflow-button').click();
        await page.getByTestId('move-page-menu-item').click();
        await dialog.selectNewParent(target);
        await dialog.clickMoveButton();
        await dialog.expectAffectedPagesCount(2);
      };
      const toggle = page.getByTestId('page-refactor-dialog-checkbox-rewrite-links');
      const impact = page.getByTestId('page-refactor-dialog-impact');
      await openPreview();
      await expect(
        page.getByTestId('page-refactor-dialog-button-save-without-rewrite'),
      ).toHaveCount(0);
      await expect(toggle).toBeChecked();
      await expect(impact).toContainText('2');
      if (!rewrite) {
        await toggle.click();
        await expect(impact).toContainText('old address');
        await page.keyboard.press('Escape');
        await dialog.expectRefactorDialogHidden();
        expect(await api(page, endpoint)).toMatchObject({ path: from.slice(1) });
        await openPreview();
        await expect(toggle).toBeChecked();
        await toggle.click();
      }
      await dialog.confirmRefactorDialog();
      await page.waitForURL((url) => url.pathname === toAppPath(to));
      if (rewrite) {
        // Deliberately do not wait for the editor's next live snapshot.
        await page.getByTestId('toolbar-overflow-button').click();
        await page.getByTestId('delete-page-menu-item').click();
        const confirm = page.getByTestId('delete-page-dialog-button-confirm');
        await expect(confirm).toBeEnabled();
        await expect(page.getByTestId('delete-page-path')).toHaveText(to);
        const { version } = await api<{ version: string }>(page, endpoint);
        const deleted = page.waitForResponse(
          (r) =>
            r.request().method() === 'DELETE' && new URL(r.url()).pathname === toAppPath(endpoint),
        );
        await confirm.click();
        const response = await deleted;
        expect(new URL(response.url()).searchParams.get('version')).toBe(version);
        expect(response.status()).toBe(200);
      } else {
        expect(await api(page, endpoint)).toMatchObject({ path: to.slice(1), content: initial });
      }
      for (const name of sources) {
        expect(await api(page, pageByPathUrl(name))).toMatchObject({
          content: reference(rewrite ? to : from),
        });
      }
    });
  }

  test('a remote rename updates the active link and URL without publishing or remounting the other editor', async ({
    page,
    browser,
  }) => {
    test.skip(!inline, 'Enable inline editing and collaboration');
    await loginEditor(page);
    const slug = 'handbook-' + randomUUID().slice(0, 8);
    const id = await create(page, 'page', slug);
    const username = 'writer' + randomUUID().slice(0, 8);
    const password = 'Writer-1-' + randomUUID();
    const user = await api<{ id: string }>(page, '/api/users', 'POST', {
      username,
      password,
      email: username + '@example.org',
      role: 'editor',
    });
    const peer = await browser.newPage();
    try {
      await new LoginPage(peer).loginViaApi(username, password);
      await api(peer, '/api/user-settings', 'PUT', { autoSave: false });
      for (const tab of [page, peer]) {
        await tab.goto(toAppPath('/' + slug));
        await current(tab, id, slug);
      }
      const save = peer.getByTestId('live-save');
      await expect(save).toBeVisible();
      const original = await editor(peer).elementHandle();
      await append(peer, ' private');
      await status(peer, 'pending');

      const renamed = slug + '-new';
      await page.getByTestId('toolbar-overflow-button').click();
      await page.getByTestId('live-details-menu-item').click();
      const details = new EditPageMetadataDialog(page);
      await details.fillSlug(renamed);
      await details.fillTitle('Updated handbook');
      await page.getByTestId('page-details-save').click();
      await current(page, id, renamed);
      await current(peer, id, renamed, initial + ' private', true);
      await expect(link(peer, id)).toHaveText('Updated handbook');
      expect(await original.evaluate((node) => node.isConnected)).toBe(true);

      await append(peer, ' continued');
      await save.click();
      const saved = initial + ' private continued';
      await current(peer, id, renamed, saved);
      await expect(editor(page)).toHaveText(saved);
      await peer.reload();
      await current(peer, id, renamed, saved);
    } finally {
      await peer.close();
      await api(page, '/api/users/' + user.id, 'DELETE');
    }
  });

  test('a delayed rename response cannot revert a newer address received over the live connection', async ({
    page,
  }) => {
    test.skip(!inline, 'Enable inline editing and collaboration');
    await loginEditor(page);
    const slug = 'rename-' + randomUUID().slice(0, 8);
    const id = await create(page, 'page', slug);
    await page.goto(toAppPath('/' + slug));
    await current(page, id, slug);
    const first = slug + '-first';
    const last = slug + '-last';
    const endpoint = '/api/pages/' + id;
    await page.getByTestId('toolbar-overflow-button').click();
    await page.getByTestId('live-details-menu-item').click();
    const details = new EditPageMetadataDialog(page);
    await details.fillSlug(first);
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route('**' + endpoint + '**', async (route) => {
      const request = route.request();
      if (
        (request.method() === 'PUT' || request.url().endsWith('/refactor/apply')) &&
        request.postDataJSON().slug === first
      ) {
        const response = await route.fetch();
        await held;
        await route.fulfill({ response });
      } else {
        await route.continue();
      }
    });
    const save = page.getByTestId('page-details-save');
    try {
      await save.click();
      await expect(page).toHaveURL((url) => url.pathname === toAppPath('/' + first), {
        timeout: 15000,
      });
      const { version } = await api<{ version: string }>(page, pageByPathUrl(first));
      await api(page, endpoint, 'PUT', { version, title: last, slug: last });
      await expect(page).toHaveURL((url) => url.pathname === toAppPath('/' + last), {
        timeout: 15000,
      });
      await expect(save).toBeVisible();
    } finally {
      release();
    }
    await expect(save).toBeHidden();
    await current(page, id, last);
    await page.reload();
    await current(page, id, last);
  });

  test('an external ancestor rename follows the same child even if another page takes its old address', async ({
    page,
  }) => {
    test.skip(process.env.E2E_COLLABORATION !== '1', 'Enable collaboration');
    await loginEditor(page);
    const root = 'manual-' + randomUUID().slice(0, 8);
    const renamed = root + '-new';
    const parent = await create(page, 'section', root);
    const child = await create(page, 'page', 'notes', parent);
    const oldPath = root + '/notes';
    const newPath = renamed + '/notes';
    await page.goto(toAppPath('/' + oldPath));
    await current(page, child, oldPath);
    if (!inline) {
      await page.getByTestId('live-open').click();
      await status(page, 'saved');
    }
    const original = await editor(page).elementHandle();
    const before = await api<{ version: string }>(page, pageByPathUrl(oldPath));
    const { version } = await api<{ version: string }>(page, pageByPathUrl(root));
    // The reader only learns about this change from its live connection.
    await api(page, '/api/pages/' + parent, 'PUT', {
      version,
      title: root,
      slug: renamed,
      content: '',
    });
    const replacement = await create(page, 'section', root);
    const other = await create(page, 'page', 'notes', replacement);
    await current(page, child, newPath);
    expect(await api(page, pageByPathUrl(newPath))).toMatchObject({ version: before.version });
    expect(await original.evaluate((node) => node.isConnected)).toBe(true);
    await append(page, ' continued');
    if (!inline) {
      await status(page, 'saved');
      await page.getByTestId('live-close').click();
    }
    await current(page, child, newPath, initial + ' continued');
    expect(await api(page, pageByPathUrl(oldPath))).toMatchObject({ id: other, content: initial });
    await page.reload();
    await current(page, child, newPath, initial + ' continued');
  });

  for (const action of ['move', 'rename']) {
    test(action + ' an ancestor in the tree while its grandchild is open', async ({ page }) => {
      await loginEditor(page);
      const suffix = randomUUID().slice(0, 8);
      const root = 'chapter-' + suffix;
      const target = 'archive-' + suffix;
      const ancestor = await create(page, 'section', root);
      const parent = await create(page, 'section', 'guides', ancestor);
      const id = await create(page, 'page', 'install', parent);
      if (action === 'move') await create(page, 'section', target);
      const tail = '/guides/install';
      await page.goto(toAppPath('/' + root + tail) + '?source=tree#install');
      const historySize = await page.evaluate(() => history.length);
      await current(page, id, root + tail);
      await link(page, ancestor).hover();
      await page
        .getByTestId('tree-node-' + ancestor)
        .getByTestId('tree-view-action-button-open-more-actions')
        .click();
      await page.getByTestId('tree-view-action-button-' + action).click();
      if (action === 'move') {
        const dialog = new MovePageDialog(page);
        await dialog.selectNewParent(target);
        await dialog.clickMoveButton();
      } else {
        const dialog = new EditPageMetadataDialog(page);
        await dialog.fillSlug(target);
        await dialog.submit();
      }

      const prefix = action === 'move' ? target + '/' + root : target;
      const path = prefix + tail;
      await current(page, id, path);
      expect(new URL(page.url()).search).toBe('?source=tree');
      expect(new URL(page.url()).hash).toBe('#install');
      expect(await page.evaluate(() => history.length)).toBe(historySize);
      await expect(link(page, ancestor)).toHaveAttribute('href', toAppPath('/' + prefix));
      await expect(link(page, parent)).toHaveAttribute('href', toAppPath('/' + prefix + '/guides'));
      await page.reload();
      await current(page, id, path);
      if (inline) {
        await append(page, ' after reload');
        await current(page, id, path, initial + ' after reload');
      }
    });
  }
});
