import { type APIRequestContext, expect, test } from '@playwright/test';
import { createPageViaApi, csrfHeader, loggedIn } from '../helpers/apiContext';
import EditPage from '../pages/EditPage';
import LoginPage from '../pages/LoginPage';
import ViewPage from '../pages/ViewPage';
import { toAppPath } from '../pages/appPath';

test.describe('Local drafts and collaborative editing', () => {
  test.skip(
    process.env.E2E_COLLABORATION === '1' && process.env.E2E_INLINE_EDITING === '1',
    'Manual drafts require the standalone editor. Inline recovery runs in inline-draft-protection.',
  );

  let admin: APIRequestContext;
  let editorId: string;
  let documentId: string;
  let slug: string;

  test.beforeEach(async ({ page }) => {
    editorId = '';
    admin = await loggedIn();
    const username = 'drafteditor' + Date.now();
    const password = 'editor-password-123';
    const created = await admin.post(toAppPath('/api/users'), {
      headers: await csrfHeader(admin),
      data: { username, email: username + '@example.com', password, role: 'editor' },
    });
    expect(created.status()).toBe(201);
    editorId = (await created.json()).id;
    slug = 'draft-' + Date.now();
    documentId = await createPageViaApi(admin, { title: slug, slug, content: 'Original body' });
    await new LoginPage(page).loginViaApi(username, password);
    const view = new ViewPage(page);
    await view.expectUserLoggedIn();
    const settings = await page.request.put(toAppPath('/api/user-settings'), {
      headers: await csrfHeader(page.request),
      data: { autoSave: false },
    });
    expect(settings.ok()).toBeTruthy();
    await view.goto('/' + slug);
    await view.clickEditPageButton();
    await page.locator('.cm-content').click();
    await page.keyboard.press('ControlOrMeta+End');
    await page.keyboard.insertText('\nLocal edit');
    await expect(page.getByTestId('save-page-button')).toBeEnabled();
  });

  test.afterEach(async () => {
    try {
      if (editorId) {
        await admin.delete(toAppPath('/api/users/' + editorId), {
          headers: await csrfHeader(admin),
        });
      }
    } finally {
      await admin?.dispose();
    }
  });

  test('restore after reload keeps local content and metadata until manual save', async ({
    page,
  }) => {
    const editor = new EditPage(page);
    await editor.openFrontmatterPanel();
    await page.getByTestId('page-frontmatter-tag-input').fill('warehouse');
    await page.keyboard.press('Enter');
    page.once('dialog', (dialog) => dialog.accept());
    await page.reload();
    await expect(page.locator('.cm-content')).not.toContainText('Local edit');
    await page.getByTestId('restore-local-draft').click();
    await expect(page.locator('.cm-content')).toContainText('Local edit');
    await editor.savePage();
    await page.reload();
    await expect(page.locator('.cm-content')).toContainText('Local edit');
    await expect(page.getByTestId('local-draft')).toHaveCount(0);
    const saved = await (await admin.get(toAppPath('/api/pages/' + documentId))).json();
    expect(saved.tags).toEqual(['warehouse']);
  });

  test('missing attachments block a copy and keep the local draft recoverable', async ({
    page,
  }) => {
    const original = toAppPath('/api/pages/' + documentId);
    await page.keyboard.insertText('\n![missing](/assets/' + documentId + '/missing.png)');
    const { version } = await (await admin.get(original)).json();
    const updated = await admin.put(original, {
      headers: await csrfHeader(admin),
      data: { version, title: slug, slug, content: 'Remote edit' },
    });
    expect(updated.status()).toBe(200);
    await page.getByTestId('save-page-button').click();
    await page.getByTestId('save-draft-copy').click();
    await expect(
      page.getByRole('alert').filter({ hasText: 'A draft attachment is missing' }),
    ).toBeVisible();
    await expect(page.getByTestId('conflict-diff')).toContainText('missing.png');
    page.once('dialog', (dialog) => dialog.accept());
    await page.reload();
    await page.getByTestId('restore-local-draft').click();
    await expect(page.getByTestId('conflict-diff')).toContainText('missing.png');
    expect((await (await admin.get(original)).json()).content).toBe('Remote edit');
  });

  for (const reloaded of [false, true]) {
    const name = reloaded
      ? 'restore a stale draft and save a copy retaining new server properties'
      : 'review both versions and save a copy without overwriting the other author';
    test(name, async ({ page }) => {
      const original = toAppPath('/api/pages/' + documentId);
      const { version } = await (await admin.get(original)).json();
      const updated = await admin.put(original, {
        headers: await csrfHeader(admin),
        data: {
          version,
          title: slug,
          slug,
          content: 'Remote edit',
          tags: ['remote'],
          properties: { owner: 'Bob', reviewer: 'Chen' },
        },
      });
      expect(updated.status()).toBe(200);
      if (reloaded) {
        page.once('dialog', (dialog) => dialog.accept());
        await page.reload();
        await page.getByTestId('restore-local-draft').click();
      } else {
        await page.getByTestId('save-page-button').click();
      }
      const diff = page.getByTestId('conflict-diff');
      await expect(diff).toContainText('Remote edit');
      await expect(diff).toContainText('Local edit');
      const copied = page.waitForResponse(
        (r) => r.url().endsWith('/api/pages/copy/' + documentId) && r.request().method() === 'POST',
      );
      await page.getByTestId('save-draft-copy').click();
      const response = await copied;
      expect(response.status()).toBe(201);
      const copy = await response.json();
      await expect(page).toHaveURL(toAppPath('/e/' + copy.path));
      await expect(page.locator('.cm-content')).toContainText('Local edit');
      await expect(page.getByTestId('save-page-button')).toBeDisabled();
      expect(copy.id).not.toBe(documentId);
      expect(copy.tags).toEqual(['remote']);
      expect(copy.properties).toMatchObject({ owner: 'Bob', reviewer: 'Chen' });
      expect(copy.content).toContain('Local edit');
      expect((await (await admin.get(original)).json()).content).toBe('Remote edit');
      await page.goto(toAppPath('/e/' + slug));
      await expect(page.locator('.cm-content')).toContainText('Remote edit');
      await expect(page.getByTestId('local-draft')).toHaveCount(0);
    });
  }
});
