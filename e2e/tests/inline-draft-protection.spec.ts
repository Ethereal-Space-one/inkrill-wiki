import { randomUUID } from 'node:crypto';
import { type Page, test as base, expect } from '@playwright/test';
import { browserFetch, expectOk } from '../helpers/api';
import { loginEditor, placeCaret } from '../helpers/visualEditor';
import LoginPage from '../pages/LoginPage';
import { toAppPath } from '../pages/appPath';

const initial = 'Hello world';
const sourceDraft = initial + ' **correction**';
const titleDraft = 'Review pending';
const editor = (tab: Page) => tab.locator('article .live-editor');
type StoredPage = { id: string; version: string; title: string; slug: string; content: string };
type Document = {
  path: string;
  read: () => Promise<StoredPage>;
  setRole: (role: 'editor' | 'viewer') => Promise<void>;
  updateElsewhere: (content: string) => Promise<void>;
};

async function status(page: Page, expected: string) {
  await expect(page.getByTestId('live-status')).toHaveAttribute('data-status', expected, {
    timeout: 15000,
  });
}

// The admin observes the saved version independently of the editor's UI and storage.
const test = base.extend<{ doc: Document }>({
  doc: async ({ page, browser }, use) => {
    const admin = await browser.newPage();
    await loginEditor(admin);
    const api = <T>(path: string, method = 'GET', body?: unknown) =>
      browserFetch<T>(admin, toAppPath('/api/' + path), { method, body }).then((r) =>
        expectOk(r, method + ' ' + path),
      );

    const slug = 'draft-' + randomUUID();
    const title = 'Original title';
    const path = toAppPath('/' + slug);
    const { id, version } = await api<StoredPage>('pages', 'POST', {
      parentId: null,
      title,
      slug,
      kind: 'page',
    });
    const endpoint = 'pages/' + id;
    const read = () => api<StoredPage>(endpoint);
    await api(endpoint, 'PUT', { title, slug, version, content: initial });
    const username = 'author' + randomUUID().slice(0, 8);
    const email = username + '@example.org';
    const password = 'Author-1-' + randomUUID();
    const member = await api<{ id: string }>('users', 'POST', {
      username,
      email,
      password,
      role: 'editor',
    });
    const user = 'users/' + member.id;
    try {
      await new LoginPage(page).loginViaApi(username, password);
      await page.goto(path);
      await status(page, 'saved');
      await expect(editor(page)).toHaveText(initial);
      await use({
        path,
        read,
        async setRole(role) {
          await api(user, 'PUT', { username, email, role });
          await status(page, role === 'editor' ? 'saved' : 'viewer');
        },
        async updateElsewhere(content) {
          const { version: current } = await read();
          await api(endpoint, 'PUT', { title, slug, version: current, content });
        },
      });
    } finally {
      await api(user, 'DELETE');
      await admin.close();
    }
  },
});

async function editTool(page: Page, kind: 'source' | 'details') {
  await page.getByTestId('toolbar-overflow-button').click();
  await page.getByTestId('live-' + kind + '-menu-item').click();
  if (kind === 'source') {
    const source = page.getByTestId('live-source');
    await source.locator('.cm-line').last().click();
    await page.keyboard.press('End');
    await page.keyboard.insertText(' **correction**');
    await expect(source.locator('.cm-content')).toContainText(sourceDraft);
    await expect(page.getByTestId('live-source-apply')).toBeEnabled();
  } else {
    await page.getByTestId('edit-page-metadata-dialog-title-input').fill(titleDraft);
    await expect(page.getByTestId('page-details-save')).toBeEnabled();
  }
}

test.describe('draft protection on the document page', () => {
  test.skip(
    process.env.E2E_INLINE_EDITING !== '1' || process.env.E2E_COLLABORATION !== '1',
    'Enable inline editing and collaboration',
  );

  for (const peer of [false, true]) {
    const result = peer ? 'applies a queued peer edit' : 'keeps the original version';
    test('cancelling a partial link replacement ' + result, async ({ page, doc, browserName }) => {
      test.skip(browserName !== 'chromium', 'Needs native IME composition');
      const source = '[春季说明](/guide "春")';
      await doc.updateElsewhere(source);
      const link = editor(page).locator('a');
      await expect(link).toHaveText('春季说明');
      const writes: string[] = [];
      page.on('request', (req) => {
        if (req.method() === 'PUT' && new URL(req.url()).pathname.endsWith('/collaboration'))
          writes.push(req.postDataJSON().content);
      });
      const label = editor(page).locator('[data-inline-link]');
      await placeCaret(label, 2);
      for (let i = 0; i < 2; i++) await page.keyboard.press('Shift+ArrowLeft');
      const selected = () => page.evaluate(() => getSelection()?.toString());
      await expect.poll(selected).toBe('春季');
      const cdp = await page.context().newCDPSession(page);
      const compose = (text: string) =>
        cdp.send('Input.imeSetComposition', {
          text,
          selectionStart: text.length,
          selectionEnd: text.length,
        });
      try {
        await compose('x');
        await compose('xia');
        await expect(editor(page)).toContainText('xia');
        if (peer) await doc.updateElsewhere(source + '\n\n协作者补充');
        await compose('');
      } finally {
        await cdp.detach();
      }
      await expect(link).toHaveText('春季说明');
      if (peer) await expect(editor(page)).toContainText('协作者补充');
      else await expect.poll(selected).toBe('春季');
      // Wait past the autosave delay to catch a spurious deletion or revision.
      await page.waitForTimeout(1000);
      await status(page, 'saved');
      expect(writes).toEqual([]);
      const expected = peer ? source + '\n\n协作者补充' : source;
      expect((await doc.read()).content).toBe(expected);
      await page.reload();
      await status(page, 'saved');
      await expect(label).toHaveAttribute('data-inline-link', '/guide');
      await expect(link).toHaveAttribute('title', '春');
      await expect(page.getByTestId('live-draft-preview')).toHaveCount(0);
    });
  }

  for (const newer of [false, true]) {
    const result = newer ? 'preserves newer typing' : 'does not offer the saved text as a draft';
    test('reloading before the save response ' + result, async ({ page, doc }) => {
      const committed = initial + ' committed';
      const pending = committed + ' pending';
      if (!newer) {
        // Hold back the matching room acknowledgement as well. Either the
        // broadcast or the PUT can normally retire this tab's backup.
        let first = true;
        await page.routeWebSocket(/\/live\?/, (client) => {
          const server = client.connectToServer();
          if (!first) return;
          first = false;
          server.onMessage((message) => {
            if (typeof message === 'string' && message.includes(committed)) return;
            client.send(message);
          });
        });
        await page.reload();
        await status(page, 'saved');
      }
      let release!: () => void;
      const paused = new Promise<void>((resolve) => {
        release = resolve;
      });
      let responseStatus = 0;
      await page.route(
        '**/api/pages/*/collaboration',
        async (route) => {
          if (route.request().method() !== 'PUT') return route.continue();
          // Let the real server commit the change, but withhold its reply until reload.
          const response = await route.fetch();
          responseStatus = response.status();
          await paused;
          await route.fulfill({ response });
        },
        { times: 1 },
      );
      let saved: StoredPage;
      try {
        await placeCaret(editor(page).locator('p').last());
        await page.keyboard.insertText(' committed');
        await expect.poll(() => responseStatus).toBe(200);
        saved = await doc.read();
        expect(saved.content).toBe(committed);
        await status(page, 'saving');
        if (!newer) {
          expect(
            await page.evaluate(
              (text) =>
                Object.keys(localStorage).some(
                  (key) =>
                    key.startsWith('inkrill:live:v2:') &&
                    JSON.parse(localStorage.getItem(key)!).content === text,
                ),
              committed,
            ),
          ).toBe(true);
        }
        if (newer) {
          await page.keyboard.insertText(' pending');
          await expect(editor(page)).toHaveText(pending);
        }
        await page.reload();
      } finally {
        release();
      }
      await status(page, 'saved');
      await expect(editor(page)).toHaveText(committed);
      const preview = page.getByTestId('live-draft-preview');
      const resume = page.getByTestId('live-resume');
      if (newer) {
        await expect(resume).toBeEnabled();
        await preview.locator('summary').click();
        await expect(preview.locator('pre')).toHaveText([pending, committed]);
      } else {
        await expect(preview).toHaveCount(0);
        await expect(page.getByTestId('live-draft-changed')).toHaveCount(0);
        await expect(resume).toHaveCount(0);
      }
      expect(await doc.read()).toMatchObject({ version: saved.version, content: committed });
      if (newer) {
        await expect(page.getByTestId('live-draft-changed')).toHaveCount(0);
        await resume.click();
        await expect(editor(page)).toHaveText(pending);
        await expect.poll(async () => (await doc.read()).content).toBe(pending);
      } else {
        // A later edit must not resurrect an autosave that matched the server
        // on reload. Its recovery banner would also shift the hovered line.
        await placeCaret(editor(page).locator('p').last());
        await page.keyboard.insertText(' next');
        await page.keyboard.press('ControlOrMeta+s');
        await expect.poll(async () => (await doc.read()).content).toBe(committed + ' next');
        await status(page, 'saved');
        await expect(preview).toHaveCount(0);
        await page.reload();
        await status(page, 'saved');
        await expect(editor(page)).toHaveText(committed + ' next');
        await expect(preview).toHaveCount(0);
      }
    });
  }

  test('manual mode survives reload, reconnect and navigation without publishing pending edits', async ({
    page,
    doc,
  }) => {
    const before = await doc.read();
    const slug = 'destination-' + randomUUID();
    const other = expectOk(
      await browserFetch<{ id: string }>(page, toAppPath('/api/pages'), {
        method: 'POST',
        body: { parentId: null, title: slug, slug, kind: 'page' },
      }),
      'create navigation target',
    );
    const preferences = await page.context().newPage();
    await preferences.goto(toAppPath('/settings/account'));
    const toggle = preferences.getByTestId('preferences-autosave-checkbox');
    await expect(toggle).toBeChecked();
    await toggle.click();
    const save = page.getByTestId('live-save');
    await expect(save).toBeVisible();
    await preferences.reload();
    await expect(toggle).not.toBeChecked();
    await preferences.close();

    const writes: string[] = [];
    page.on('request', (req) => {
      if (req.method() === 'PUT' && new URL(req.url()).pathname.endsWith('/collaboration'))
        writes.push(req.postDataJSON().content);
    });
    await page.reload();
    await status(page, 'saved');
    await expect(save).toBeDisabled();
    await placeCaret(editor(page).locator('p').last());
    await page.keyboard.insertText(' private');
    await expect(save).toBeEnabled();
    await expect(page.getByTestId('live-status')).toContainText('Not saved to server');
    await page.evaluate(() => window.dispatchEvent(new Event('offline')));
    await status(page, 'offline');
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await status(page, 'pending');
    // Outlast the normal autosave debounce, and exercise another caller of flush.
    await page.waitForTimeout(1300);
    await page.getByTestId('toolbar-overflow-button').click();
    await page.getByTestId('live-source-menu-item').click();
    await expect(
      page.getByText('Save the document before continuing.', { exact: true }),
    ).toBeVisible();
    let prompted = false;
    page.once('dialog', async (dialog) => {
      prompted = true;
      await dialog.dismiss();
    });
    await page.getByTestId('tree-node-link-' + other.id).click();
    await expect.poll(() => prompted).toBe(true);
    await expect(page).toHaveURL((url) => url.pathname === doc.path);
    await expect(editor(page)).toHaveText(initial + ' private');
    expect(writes).toEqual([]);
    expect((await doc.read()).version).toBe(before.version);
    await save.click();
    await status(page, 'saved');
    expect((await doc.read()).content).toBe(initial + ' private');

    await placeCaret(editor(page).locator('p').last());
    await page.keyboard.insertText(' approved');
    await page.keyboard.press('ControlOrMeta+s');
    await status(page, 'saved');
    expect(writes).toEqual([initial + ' private', initial + ' private approved']);
    expect((await doc.read()).content).toBe(initial + ' private approved');
  });

  test('a delayed disabled preference never defaults to sending a draft, even after recovery', async ({
    page,
    doc,
  }) => {
    const settings = toAppPath('/api/user-settings');
    expectOk(
      await browserFetch(page, settings, { method: 'PUT', body: { autoSave: false } }),
      'disable autosave',
    );
    let release!: () => void;
    const paused = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route(
      '**/api/user-settings',
      async (route) => {
        await paused;
        await route.continue();
      },
      { times: 1 },
    );
    try {
      await page.reload();
      await status(page, 'saved');
      await placeCaret(editor(page).locator('p').last());
      await page.keyboard.insertText(' local');
      await page.waitForTimeout(1200);
      await status(page, 'pending');
      expect((await doc.read()).content).toBe(initial);
    } finally {
      release();
    }
    await expect(page.getByTestId('live-save')).toBeEnabled();
    // Even if automatic saving is back on next time, resuming a private
    // draft is not consent to send its contents to everyone.
    expectOk(
      await browserFetch(page, settings, { method: 'PUT', body: { autoSave: true } }),
      'enable autosave',
    );
    await page.reload();
    await status(page, 'saved');
    await expect(page.getByTestId('live-save')).toHaveCount(0);
    const preview = page.getByTestId('live-draft-preview');
    await preview.locator('summary').click();
    await expect(preview.locator('pre')).toHaveText([initial + ' local', initial]);
    expect((await doc.read()).content).toBe(initial);
    await page.getByTestId('live-resume').click();
    await expect(editor(page)).toHaveText(initial + ' local');
    await page.waitForTimeout(1200);
    expect((await doc.read()).content).toBe(initial);
    await page.getByTestId('live-save').click();
    await status(page, 'saved');
    expect((await doc.read()).content).toBe(initial + ' local');
    await expect(page.getByTestId('live-save')).toHaveCount(0);
    await placeCaret(editor(page).locator('p').last());
    await page.keyboard.insertText(' automatic');
    await expect.poll(async () => (await doc.read()).content).toBe(initial + ' local automatic');
  });

  for (const missedEvent of [false, true]) {
    test(
      missedEvent
        ? 'an obsolete resume click cannot publish withdrawn text even without a storage event'
        : 'withdrawing a draft removes its recovery entry from the other tab',
      async ({ page, doc }) => {
        const before = await doc.read();
        // Only the first tab goes offline. The other tab shares its session and storage.
        await page.evaluate(() => window.dispatchEvent(new Event('offline')));
        await status(page, 'offline');
        const line = editor(page).locator('p').first();
        await placeCaret(line);
        const withdrawn = ' PART';
        await page.keyboard.insertText(withdrawn);
        await expect(line).toHaveText(initial + withdrawn);
        const other = await page.context().newPage();
        if (missedEvent) {
          // Model a suspended tab whose storage notification has not arrived yet.
          await other.addInitScript(() => {
            window.addEventListener(
              'storage',
              (event) => {
                if (event.key?.startsWith('inkrill:live:')) event.stopImmediatePropagation();
              },
              true,
            );
          });
        }
        await other.goto(doc.path);
        await status(other, 'saved');
        const resume = other.getByTestId('live-resume');
        await expect(resume).toBeEnabled();
        await page.bringToFront();
        await placeCaret(line);
        for (let i = 0; i < withdrawn.length; i++) await page.keyboard.press('Backspace');
        await expect(line).toHaveText(initial);
        await page.evaluate(() => window.dispatchEvent(new Event('online')));
        await status(page, 'saved');
        await other.bringToFront();
        if (missedEvent) await resume.click();
        await expect(resume).toHaveCount(0);
        await expect(editor(other)).toHaveText(initial);
        await status(other, 'saved');
        expect((await doc.read()).version).toBe(before.version);
        await placeCaret(editor(other).locator('p').first());
        await other.keyboard.insertText(' approved');
        await expect.poll(async () => (await doc.read()).content).toBe(initial + ' approved');
        await expect(editor(page)).toHaveText(initial + ' approved');
        await other.close();
      },
    );
  }

  for (const kind of ['source', 'details'] as const) {
    test(
      'restoring edit rights requires explicit recovery and submission of the ' + kind + ' draft',
      async ({ page, doc }) => {
        const before = await doc.read();
        const source = kind === 'source';
        const dialog = page.getByTestId(source ? 'live-source' : 'page-details');
        const recovery = page.getByTestId('live-tool-draft-text');
        const resume = page.getByTestId('live-tool-draft-resume');
        await editTool(page, kind);
        await doc.setRole('viewer');
        await expect(dialog).toBeHidden();
        await expect(page.locator('article [contenteditable=true]')).toHaveCount(0);
        await expect(recovery).toBeVisible();
        await expect(recovery).not.toBeEditable();
        if (source) await expect(recovery).toHaveValue(sourceDraft);
        else
          expect(JSON.parse(await recovery.inputValue())).toMatchObject({
            title: titleDraft,
            slug: before.slug,
          });
        await expect(resume).toBeHidden();
        expect((await doc.read()).version).toBe(before.version);

        await doc.setRole('editor');
        await expect(resume).toBeEnabled();
        await expect(dialog).toBeHidden();
        await expect(editor(page)).toHaveText(initial);
        await resume.click();
        if (source) await expect(dialog.locator('.cm-content')).toContainText(sourceDraft);
        else
          await expect(page.getByTestId('edit-page-metadata-dialog-title-input')).toHaveValue(
            titleDraft,
          );
        expect(await doc.read()).toMatchObject({
          version: before.version,
          title: before.title,
          content: initial,
        });
        await page.getByTestId(source ? 'live-source-apply' : 'page-details-save').click();
        await expect(dialog).toBeHidden();
        const expected = {
          id: before.id,
          slug: before.slug,
          title: source ? before.title : titleDraft,
          content: source ? sourceDraft : initial,
        };
        await expect.poll(doc.read).toMatchObject(expected);
        await status(page, 'saved');
        await expect(page.getByTestId('live-tool-draft')).toHaveCount(0);
        await page.reload();
        await status(page, 'saved');
        await expect(page.getByTestId('live-tool-draft')).toHaveCount(0);
        expect(await doc.read()).toMatchObject(expected);
      },
    );
  }

  test('an intervening server edit keeps the old source recoverable only as text', async ({
    page,
    doc,
  }) => {
    await editTool(page, 'source');
    await doc.setRole('viewer');
    const recovery = page.getByTestId('live-tool-draft-text');
    await expect(recovery).toHaveValue(sourceDraft);
    await doc.updateElsewhere('Updated elsewhere');
    await expect(page.locator('article')).toContainText('Updated elsewhere');
    await doc.setRole('editor');
    await expect(editor(page)).toHaveText('Updated elsewhere');
    await expect(recovery).toHaveValue(sourceDraft);
    await expect(recovery).not.toBeEditable();
    await expect(page.getByTestId('live-tool-draft-resume')).toBeHidden();
    expect((await doc.read()).content).toBe('Updated elsewhere');
  });

  test('a read-only interval protects the newest unsaved text when storage fills up', async ({
    page,
    doc,
  }) => {
    const before = await doc.read();
    expectOk(
      await browserFetch(page, toAppPath('/api/user-settings'), {
        method: 'PUT',
        body: { autoSave: false },
      }),
      'disable autosave',
    );
    await page.reload();
    await status(page, 'saved');
    const submitted: string[] = [];
    page.on('request', (request) => {
      if (request.method() === 'PUT' && new URL(request.url()).pathname.endsWith('/collaboration'))
        submitted.push(request.postDataJSON().content);
    });
    const append = async (text: string) => {
      await placeCaret(editor(page).locator('p').last());
      await page.keyboard.insertText(text);
      await expect(page.getByTestId('live-save')).toBeEnabled();
    };
    await append(' earlier');
    await expect
      .poll(() =>
        page.evaluate(() =>
          Object.entries(localStorage)
            .filter(([key]) => key.startsWith('inkrill:live:'))
            .map(([, draft]) => JSON.parse(draft).content),
        ),
      )
      .toEqual([initial + ' earlier']);
    await page.evaluate(() => {
      const write = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (key.startsWith('inkrill:live:'))
          throw new DOMException('Storage full', 'QuotaExceededError');
        return write.call(this, key, value);
      };
    });
    await append(' newest');
    const latest = initial + ' earlier newest';
    await expect(editor(page)).toHaveText(latest);
    await doc.setRole('viewer');
    await expect(page.getByTestId('live-resume')).toHaveCount(0);
    await expect(page.locator('article')).not.toContainText('newest');
    const guarded = () =>
      page.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true })));
    expect(await guarded()).toBe(true);
    await doc.setRole('editor');
    await page.getByTestId('live-resume').click();
    await expect(editor(page)).toHaveText(latest);
    expect((await doc.read()).version).toBe(before.version);
    expect(submitted).toEqual([]);
    await page.getByTestId('live-save').click();
    await status(page, 'saved');
    expect(submitted).toEqual([latest]);
    expect((await doc.read()).content).toBe(latest);
    expect(await guarded()).toBe(false);
    await page.reload();
    await status(page, 'saved');
    await expect(page.getByTestId('live-resume')).toHaveCount(0);
  });
});
