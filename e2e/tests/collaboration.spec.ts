import { type Browser, type Page, expect, test } from '@playwright/test';
import { browserFetch, expectOk } from '../helpers/api';
import { adminPassword, adminUser } from '../helpers/apiContext';
import { toAppPath } from '../pages/appPath';
import LoginPage from '../pages/LoginPage';
import SnapshotSettingsPage from '../pages/SnapshotSettingsPage';
import ViewPage from '../pages/ViewPage';

const enabled = process.env.E2E_COLLABORATION === '1';
const inline = enabled && process.env.E2E_INLINE_EDITING === '1';
const password = 'Test-editor-lease-1345';
const initial = '## Release notes\n\nStock 48\n\nFinal review';
const status = (p: Page) => p.getByTestId('live-status');
const body = (p: Page) => p.locator('.live-editor');
const readingBody = (p: Page) => (inline ? p.locator('article.page-viewer__content') : body(p));
const live = (p: Page) => p.getByTestId('live-open');
const request = <T>(p: Page, url: string, method = 'GET', data?: unknown) =>
  browserFetch<T>(p, toAppPath(url), { method, body: data });
type Snapshot = {
  page: { content: string; version: string; pageVersion: string };
  userId: string;
  canEdit: boolean;
};
type Revision = { id: string; authorId: string; assetManifestHash: string };
async function setup(p: Page, content = initial) {
  await new LoginPage(p).loginViaApi(adminUser, adminPassword);
  await new ViewPage(p).expectUserLoggedIn();
  const slug = 'live-' + Date.now();
  const page = expectOk(
    await request<{ id: string; version: string }>(p, '/api/pages', 'POST', {
      parentId: null,
      slug,
      title: slug,
      kind: 'page',
    }),
    'create',
  );
  const api = '/api/pages/' + page.id;
  expectOk(
    await request(p, api, 'PUT', {
      title: slug,
      slug,
      version: page.version,
      content,
      tags: ['release'],
      properties: {},
    }),
    'initialize',
  );
  await p.goto(toAppPath('/' + slug));
  await expect(p.locator('.page-viewer__content')).toBeVisible();
  return { slug, api, url: api + '/collaboration' };
}

async function join(p: Page, role = 'saved') {
  if (!inline) await live(p).click({ timeout: 10000 });
  await expect(status(p)).toHaveAttribute('data-status', role, { timeout: 10000 });
}

async function account(browser: Browser, admin: Page, slug: string, role: 'viewer' | 'editor') {
  const username = role + Date.now();
  const data = { username, email: username + '@example.org', role };
  const { id } = expectOk(
    await request<{ id: string }>(admin, '/api/users', 'POST', { ...data, password }),
    'account',
  );
  const p = await browser.newPage();
  await new LoginPage(p).loginViaApi(username, password);
  // Navigating away during initial cookie rotation can cancel the refresh response.
  await new ViewPage(p).expectUserLoggedIn();
  await p.goto(toAppPath('/' + slug));
  return { p, id, data };
}

async function append(p: Page, value: string) {
  await body(p).locator('p').last().click();
  await p.keyboard.press('End');
  await p.keyboard.insertText(value);
}

test('collaboration requires the opt-in flag', async ({ page }) => {
  test.skip(enabled);
  const { url } = await setup(page);
  await expect(live(page)).toHaveCount(0);
  expect((await request(page, url)).status).toBe(404);
});

test.describe('real-time documents', () => {
  test.skip(!enabled, 'Run with E2E_COLLABORATION=1');
  test('manual mode keeps unsubmitted text private from another participant', async ({
    page,
    browser,
  }) => {
    const { slug, url } = await setup(page);
    const editor = await account(browser, page, slug, 'editor');
    try {
      expectOk(
        await request(editor.p, '/api/user-settings', 'PUT', { autoSave: false }),
        'disable auto-save',
      );
      await editor.p.reload();
      await join(page);
      await join(editor.p);
      await append(editor.p, ' local');
      const save = editor.p.getByTestId('live-save');
      await expect(save).toBeEnabled();
      await editor.p.waitForTimeout(1200);
      const read = async () => expectOk(await request<Snapshot>(page, url), 'read').page.content;
      expect(await read()).toBe(initial);
      await expect(body(page)).not.toContainText('Final review local');
      await save.click();
      await expect(status(editor.p)).toHaveAttribute('data-status', 'saved');
      await expect(body(page)).toContainText('Final review local');
      expect(await read()).toBe(initial + ' local');
    } finally {
      await editor.p.close();
      await request(page, '/api/users/' + editor.id, 'DELETE');
    }
  });
  test('two writers and a viewer share a document, history, restore and new edits', async ({
    page,
    browser,
  }) => {
    const { slug, api, url } = await setup(page);
    const editor = await account(browser, page, slug, 'editor');
    const reader = await account(browser, page, slug, 'viewer');
    const latest = async () =>
      expectOk(await request<Revision>(page, api + '/revisions/latest'), 'latest');
    const snapshot = async (p = page) => expectOk(await request<Snapshot>(p, url), 'snapshot');
    const old = await latest();
    try {
      await Promise.all([join(page), join(editor.p), join(reader.p, 'viewer')]);
      await expect(page.getByTestId('live-member')).toHaveCount(3);
      if (inline) await expect(body(reader.p)).toHaveCount(0);
      else await expect(body(reader.p)).toHaveAttribute('contenteditable', 'false');
      const readonly = await snapshot(reader.p);
      expect(readonly.canEdit).toBe(false);
      const write = {
        userId: readonly.userId,
        version: readonly.page.version,
        content: 'unauthorized',
        clientId: crypto.randomUUID(),
      };
      expect((await request(reader.p, url, 'PUT', write)).status).toBe(403);
      await body(editor.p).locator('p').first().click();
      await editor.p.keyboard.press('End');
      await expect(page.locator('.live-peer-caret').first()).toBeVisible();
      await append(editor.p, ' complete');
      await expect(readingBody(reader.p)).toContainText('Final review complete');
      await expect(body(page)).toContainText('Final review complete');
      expect((await latest()).authorId).toBe(editor.id);
      expect((await snapshot()).page.content.trim()).toBe(initial + ' complete');
      await append(page, ' ✓');
      await expect(body(editor.p)).toContainText('complete ✓');
      const last = await latest();
      const current = await snapshot();
      expect(last.authorId).toBe(current.userId);
      expectOk(
        await request(page, api + '/revisions/' + old.id + '/restore', 'POST', {
          version: current.page.pageVersion,
          latestRevisionId: last.id,
          assetManifestHash: last.assetManifestHash,
        }),
        'restore',
      );
      await expect(body(editor.p)).not.toContainText('complete');
      expect(
        (
          await request(page, url, 'PUT', {
            ...write,
            userId: current.userId,
            version: current.page.version,
          })
        ).status,
      ).toBe(409);
      await append(editor.p, ' after restore');
      await expect(readingBody(reader.p)).toContainText('after restore');
      if (!inline) await page.getByTestId('live-close').click();
      await expect(page.locator('.page-viewer__content')).toContainText('after restore');
      await page.reload();
      await join(page);
      await expect(body(page)).toContainText('after restore');
      expect((await snapshot()).page.content.trim()).toBe(initial + ' after restore');
    } finally {
      for (const person of [editor, reader]) {
        await person.p.close();
        await request(page, '/api/users/' + person.id, 'DELETE');
      }
    }
  });

  test('simultaneous disjoint paragraphs converge and overlapping numbers never concatenate', async ({
    page,
    browser,
  }) => {
    const { slug, url } = await setup(page);
    const editor = await account(browser, page, slug, 'editor');
    const livePage = async () =>
      expectOk(await request<Snapshot>(page, url), 'snapshot').page.content.trim();
    async function stock(p: Page, number: string) {
      await body(p).locator('p').first().click();
      await p.keyboard.press('End');
      await p.keyboard.press('Shift+ArrowLeft');
      await p.keyboard.press('Shift+ArrowLeft');
      await p.keyboard.insertText(number);
    }
    try {
      await Promise.all([join(page), join(editor.p)]);
      await Promise.all([stock(page, '36'), append(editor.p, ' signed')]);
      await expect.poll(livePage).toBe(initial.replace('48', '36') + ' signed');
      for (const p of [page, editor.p]) {
        await expect(status(p)).toHaveAttribute('data-status', 'saved');
        await expect(body(p)).toContainText('Stock 36');
        await expect(body(p)).toContainText('signed');
      }
      await Promise.all([stock(page, '12'), stock(editor.p, '24')]);
      await expect
        .poll(async () =>
          Promise.all([page, editor.p].map((p) => status(p).getAttribute('data-status'))).then(
            (a) => a.sort(),
          ),
        )
        .toEqual(['conflict', 'saved']);
      const loser =
        (await status(page).getAttribute('data-status')) === 'conflict' ? page : editor.p;
      const saved = await livePage();
      expect([
        initial.replace('48', '12') + ' signed',
        initial.replace('48', '24') + ' signed',
      ]).toContain(saved);
      await expect(loser.getByTestId('live-remote')).toContainText(
        saved.includes('12') ? 'Stock 12' : 'Stock 24',
      );
      await expect(body(loser)).toContainText(saved.includes('12') ? 'Stock 24' : 'Stock 12');
      loser.once('dialog', (d) => d.accept());
      await loser.getByTestId('live-adopt').click();
      await expect(status(loser)).toHaveAttribute('data-status', 'saved');
      expect(await livePage()).toBe(saved);
    } finally {
      await editor.p.close();
      await request(page, '/api/users/' + editor.id, 'DELETE');
    }
  });

  test('a peer caret between digits never consumes a keyboard selection step', async ({
    page,
    browser,
  }) => {
    const { slug, url } = await setup(page);
    const peer = await account(browser, page, slug, 'editor');
    try {
      await Promise.all([join(page), join(peer.p)]);
      const first = body(page).locator('p').first();
      await body(peer.p).locator('p').first().click();
      await peer.p.keyboard.press('End');
      await peer.p.keyboard.press('Shift+ArrowLeft');
      await expect(first.locator('.live-peer-selection')).toHaveText('8');
      await expect(first.locator('.live-peer-caret')).toBeVisible();
      await first.click();
      await page.keyboard.press('End');
      await page.keyboard.press('Shift+ArrowLeft');
      await page.keyboard.press('Shift+ArrowLeft');
      expect(await page.evaluate(() => window.getSelection()?.toString())).toBe('48');
      await page.keyboard.insertText('24');
      await expect(first).toHaveText('Stock 24');
      const expected = initial.replace('48', '24');
      await expect
        .poll(async () =>
          expectOk(await request<Snapshot>(page, url), 'snapshot').page.content.trim(),
        )
        .toBe(expected);
      await expect(body(peer.p).locator('p').first()).toHaveText('Stock 24');
    } finally {
      await peer.p.close();
      await request(page, '/api/users/' + peer.id, 'DELETE');
    }
  });

  test('a Markdown paste is editable, written once and rendered to a second tab', async ({
    page,
  }) => {
    const { slug, url } = await setup(page);
    const second = await page.context().newPage();
    try {
      await second.goto(toAppPath('/' + slug));
      await Promise.all([join(page), join(second)]);
      if (inline) {
        await expect(page.getByTestId('live-members')).toHaveAccessibleName(
          'Online (1) · 2 connections',
        );
      } else {
        await expect(page.getByTestId('live-member')).toContainText('2 connections');
      }
      await expect(page.getByTestId('live-member')).toHaveCount(1);
      await body(page).locator('p').last().click();
      await page.keyboard.press('End');
      await page.keyboard.press('Enter');
      await body(page).evaluate((el) => {
        const data = new DataTransfer();
        data.setData('text/plain', '## Review\n\n**Approved** by team');
        el.dispatchEvent(
          new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
        );
      });
      await expect(body(second).getByRole('heading', { name: 'Review' })).toBeVisible();
      await expect(body(second).locator('strong')).toHaveText('Approved');
      await append(second, ' today');
      await expect(body(page)).toContainText('Approved by team today');
      const snapshot = expectOk(await request<Snapshot>(page, url), 'current');
      expect(snapshot.page.content.match(/## Review/g)).toHaveLength(1);
      expect(snapshot.page.content).toContain('**Approved** by team today');
    } finally {
      await second.close();
    }
  });

  test('permission revocation terminates an existing editor and prevents subsequent writes', async ({
    page,
    browser,
  }) => {
    const { slug, url } = await setup(page);
    const editor = await account(browser, page, slug, 'editor');
    try {
      await Promise.all([join(page), join(editor.p)]);
      await expect(page.getByTestId('live-member')).toHaveCount(2);
      const before = expectOk(await request<Snapshot>(editor.p, url), 'editor');
      expectOk(
        await request(page, '/api/users/' + editor.id, 'PUT', { ...editor.data, role: 'viewer' }),
        'downgrade',
      );
      await expect(editor.p.locator('.live-editor[contenteditable="true"]')).toHaveCount(0);
      const result = await request(editor.p, url, 'PUT', {
        userId: editor.id,
        clientId: crypto.randomUUID(),
        version: before.page.version,
        content: 'should not save',
      });
      expect([401, 403]).toContain(result.status);
      expect(expectOk(await request<Snapshot>(page, url), 'current').page.content).toBe(
        before.page.content,
      );
    } finally {
      await editor.p.close();
      await request(page, '/api/users/' + editor.id, 'DELETE');
    }
  });

  test('a pending write never acknowledges subsequent typing or creates a duplicate revision', async ({
    page,
  }) => {
    const { url, api } = await setup(page);
    await join(page);
    const count = async () =>
      expectOk(await request<{ revisions: Revision[] }>(page, api + '/revisions'), 'history')
        .revisions.length;
    const history = await count();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let ready!: () => void;
    const started = new Promise<void>((resolve) => {
      ready = resolve;
    });
    await page.route(
      '**' + url,
      async (route) => {
        if (route.request().method() !== 'PUT') return route.continue();
        const response = await route.fetch();
        ready();
        await gate;
        await route.fulfill({ response });
      },
      { times: 1 },
    );
    await append(page, ' first');
    await started;
    await append(page, ' second');
    await expect(status(page)).toHaveAttribute('data-status', 'saving');
    release();
    await expect(status(page)).toHaveAttribute('data-status', 'saved');
    const current = expectOk(await request<Snapshot>(page, url), 'current');
    expect(current.page.content.trim()).toBe(initial + ' first second');
    expect(await count()).toBe(history + 2);
  });

  test('offline draft survives closing and reopening, then conflicts with a newer ordinary save', async ({
    page,
  }) => {
    const { api, url, slug } = await setup(page);
    await join(page);
    const orig = expectOk(await request<Snapshot>(page, url), 'original');
    await page.route('**' + url, (route) => route.abort());
    await append(page, ' local');
    await expect(status(page)).toHaveAttribute('data-status', 'offline');
    page.once('dialog', (d) => d.accept());
    if (inline) await page.goto(toAppPath('/'));
    else await page.getByTestId('live-close').click();
    await page.unroute('**' + url);
    expectOk(
      await request(page, api, 'PUT', {
        version: orig.page.pageVersion,
        title: slug,
        slug,
        content: initial + ' external',
        tags: ['release'],
        properties: {},
      }),
      'external update',
    );
    if (inline) await page.goto(toAppPath('/' + slug));
    else await page.reload();
    await join(page);
    await page.getByTestId('live-resume').click();
    await expect(status(page)).toHaveAttribute('data-status', 'conflict');
    await expect(body(page)).toContainText('Final review local');
    await expect(page.getByTestId('live-remote')).toContainText('Final review external');
    expect(expectOk(await request<Snapshot>(page, url), 'current').page.content.trim()).toBe(
      initial + ' external',
    );
  });

  test('a disconnection while typing resumes once without duplicating the revision', async ({
    page,
  }) => {
    const { api, url } = await setup(page);
    await join(page);
    const revisions = async () =>
      expectOk(await request<{ revisions: Revision[] }>(page, api + '/revisions'), 'history')
        .revisions.length;
    const count = await revisions();
    const context = page.context();
    try {
      await context.setOffline(true);
      await expect(status(page)).toHaveAttribute('data-status', 'offline');
      await append(page, ' — 断网编辑');
      await expect(body(page)).toContainText('断网编辑');
    } finally {
      await context.setOffline(false);
    }
    await expect(status(page)).toHaveAttribute('data-status', 'saved', { timeout: 12000 });
    expect(expectOk(await request<Snapshot>(page, url), 'current').page.content.trim()).toBe(
      initial + ' — 断网编辑',
    );
    expect(await revisions()).toBe(count + 1);
    await page.reload();
    await join(page);
    await expect(page.getByTestId('live-resume')).toHaveCount(0);
  });

  test('long offline edits renew once or wait for the same account to recover the draft', async ({
    page,
    browser,
  }) => {
    const { slug, url } = await setup(page);
    const { p, id, data } = await account(browser, page, slug, 'editor');
    const context = p.context();
    const writes: number[] = [];
    const renewals: number[] = [];
    p.on('response', (response) => {
      if (response.url().endsWith('/api/auth/refresh-token')) renewals.push(response.status());
      if (response.url().endsWith(url) && response.request().method() === 'PUT')
        writes.push(response.status());
    });
    try {
      await Promise.all([join(page), join(p)]);
      await p.clock.install();
      await context.setOffline(true);
      await expect(status(p)).toHaveAttribute('data-status', 'offline');
      await append(p, ' first');
      // Model a suspended device. The server clock stays real, so expire the
      // browser access cookie explicitly and restore local time before resuming.
      await p.clock.fastForward(12 * 60 * 60 * 1000);
      await context.clearCookies({ name: /^(?:__Host-)?leafwiki_at$/ });
      await p.clock.setSystemTime(new Date());
      await context.setOffline(false);
      await expect(status(p)).toHaveAttribute('data-status', 'saved', { timeout: 12000 });
      await expect(body(page)).toContainText('Final review first');
      expect(renewals).toEqual([200]);
      expect(writes).toEqual([200]);

      await context.setOffline(true);
      await expect(status(p)).toHaveAttribute('data-status', 'offline');
      await append(p, ' second');
      await expect(body(p)).toContainText('Final review first second');
      await context.clearCookies({ name: /^(?:__Host-)?leafwiki_(?:at|rt)$/ });
      await context.setOffline(false);
      await expect(body(p)).toHaveCount(0, { timeout: 12000 });
      expect(writes).toEqual([200]);
      await expect(body(page)).not.toContainText('second');
      await new LoginPage(p).loginViaApi(data.username, password);
      await new ViewPage(p).expectUserLoggedIn();
      await p.goto(toAppPath('/' + slug));
      await join(p);
      await p.getByTestId('live-resume').click();
      await expect(body(page)).toContainText('Final review first second');
      await expect(status(p)).toHaveAttribute('data-status', 'saved');
      expect(writes).toEqual([200, 200]);
    } finally {
      await context.setOffline(false);
      await p.close();
      await request(page, '/api/users/' + id, 'DELETE');
    }
  });

  test('after reconnect, reviewed decisions expire if the server changes again', async ({
    page,
    browser,
  }) => {
    const { slug, url } = await setup(page);
    const editor = await account(browser, page, slug, 'editor');
    try {
      await Promise.all([join(page), join(editor.p)]);
      await editor.p.context().setOffline(true);
      await expect(status(editor.p)).toHaveAttribute('data-status', 'offline');
      await append(editor.p, ' local');
      await append(page, ' online');
      await expect(status(page)).toHaveAttribute('data-status', 'saved');
      await editor.p.context().setOffline(false);
      await expect(status(editor.p)).toHaveAttribute('data-status', 'conflict');
      await editor.p.getByTestId('live-local-0').check();
      await expect(editor.p.getByTestId('live-preview')).toContainText('Final review local');
      const stock = body(page).locator('p').first();
      await stock.click();
      await page.keyboard.press('End');
      await page.keyboard.insertText(' verified');
      await expect(editor.p.getByTestId('live-remote')).toContainText('48 verified');
      await expect(editor.p.getByTestId('live-apply')).toBeDisabled();
      await expect(editor.p.getByTestId('live-local-0')).not.toBeChecked();
      await editor.p.getByTestId('live-local-0').check();
      await expect(editor.p.getByTestId('live-preview')).toContainText('48 verified');
      await editor.p.getByTestId('live-apply').click();
      await expect(body(page)).toContainText('Final review local');
      await expect(status(editor.p)).toHaveAttribute('data-status', 'saved');
      expect(expectOk(await request<Snapshot>(page, url), 'result').page.content.trim()).toBe(
        initial.replace('48', '48 verified') + ' local',
      );
    } finally {
      await editor.p.context().setOffline(false);
      await editor.p.close();
      await request(page, '/api/users/' + editor.id, 'DELETE');
    }
  });

  test('separate cells merge, overlapping edits need a decision and keep the independent row', async ({
    page,
    browser,
  }) => {
    const table =
      '| Item | Stock | Date |\n| --- | --- | --- |\n| Tea | 48 | 12/16 |\n| Coffee | 80 | 12/17 |';
    const { slug, url } = await setup(page, table);
    const editor = await account(browser, page, slug, 'editor');
    const reader = await account(browser, page, slug, 'viewer');
    const read = async () =>
      expectOk(await request<Snapshot>(page, url), 'current').page.content.trim();
    async function cell(p: Page, index: number, value: string) {
      const target = body(p).locator('td').nth(index);
      await target.click({ timeout: 5000 });
      await p.keyboard.press('End');
      const before = await target.innerText();
      for (let i = 0; i < before.length; i++) await p.keyboard.press('Shift+ArrowLeft');
      expect(await p.evaluate(() => window.getSelection()?.toString())).toBe(before);
      await p.keyboard.insertText(value);
      await expect(target).toHaveText(value);
    }
    try {
      await Promise.all([join(page), join(editor.p), join(reader.p, 'viewer')]);
      // The last participant can reflow the dialog between a click and End.
      // Let both writers see the full roster before selecting their cells.
      await Promise.all(
        [page, editor.p].map((p) => expect(p.getByTestId('live-member')).toHaveCount(3)),
      );
      await Promise.all([cell(page, 1, '24'), cell(editor.p, 2, '11/30')]);
      const baseline = table.replace('48', '24').replace('12/16', '11/30');
      await expect.poll(read).toBe(baseline);
      await expect(body(page).locator('td').nth(2)).toHaveText('11/30');
      await expect(body(editor.p).locator('td').nth(1)).toHaveText('24');
      await editor.p.context().setOffline(true);
      await expect(status(editor.p)).toHaveAttribute('data-status', 'offline');
      await cell(editor.p, 1, '63');
      await cell(editor.p, 4, '95');
      await cell(page, 1, '39');
      await expect.poll(read).toBe(baseline.replace('24', '39'));
      await editor.p.context().setOffline(false);
      await expect(editor.p.getByTestId('live-review')).toBeVisible();
      await expect(editor.p.getByTestId('live-review').locator('legend')).toHaveText(/1.*2.*2/);
      await editor.p.getByTestId('live-local-0').check();
      await editor.p.getByTestId('live-apply').click();
      const resolved = baseline.replace('24', '63').replace('80', '95');
      await expect.poll(read).toBe(resolved);
      for (const participant of [page, editor.p, reader.p]) {
        const cells = (
          participant === reader.p ? readingBody(participant) : body(participant)
        ).locator('td');
        await expect(cells.nth(1)).toHaveAccessibleName('63');
        await expect(cells.nth(4)).toHaveAccessibleName('95');
        await expect(status(participant)).toHaveAttribute(
          'data-status',
          participant === reader.p ? 'viewer' : 'saved',
        );
      }
      // The admin's earlier edit must not undo the accepted remote values.
      await body(page).locator('td').nth(1).click();
      await page.keyboard.press('ControlOrMeta+z');
      await expect(body(page).locator('td').nth(1)).toHaveAccessibleName('63');
      await expect(status(page)).toHaveAttribute('data-status', 'saved');
      expect(await read()).toBe(resolved);
    } finally {
      await editor.p.context().setOffline(false);
      await reader.p.close();
      await request(page, '/api/users/' + reader.id, 'DELETE');
      await editor.p.close();
      await request(page, '/api/users/' + editor.id, 'DELETE');
    }
  });

  test('protected legacy Markdown stays literal through two live edits and a refused cross-block deletion', async ({
    page,
    browser,
  }) => {
    const fixture =
      '上文\r\n\r\n  ~~~mermaid\r\nflowchart LR\r\nA --> B\r\n~~~\r\n\r\n[附件][Guide]\r\n\r\n[Guide]: </assets/p/文件.pdf> "原件"\r\n\r\n下文\r\n';
    const { slug, url } = await setup(page, fixture);
    const read = async () => expectOk(await request<Snapshot>(page, url), 'current').page.content;
    const baseline = await read();
    expect(baseline).toContain('flowchart LR\r\nA --> B');
    const editor = await account(browser, page, slug, 'editor');
    try {
      await Promise.all([join(page), join(editor.p)]);
      const source = body(page).locator('[data-protected-kind="mermaid"]');
      await expect(source).toContainText('flowchart LR');
      await expect(source).toHaveAttribute('contenteditable', 'false');
      await body(page).locator('p').first().click();
      await page.keyboard.press('End');
      await page.keyboard.insertText('甲');
      await expect(body(editor.p)).toContainText('上文甲');
      await append(editor.p, '乙');
      const intended = baseline.replace('上文', '上文甲').replace('下文', '下文乙');
      await expect(body(page)).toContainText('下文乙');
      await expect.poll(read).toBe(intended);
      await body(page).locator('p').first().click();
      await page.keyboard.press('ControlOrMeta+a');
      await page.keyboard.press('Backspace');
      await expect(body(page)).toContainText('上文甲');
      await expect(source).toContainText('flowchart LR');
      await expect(status(page)).toHaveAttribute('data-status', 'saved');
      expect(await read()).toBe(intended);
    } finally {
      await editor.p.close();
      await request(page, '/api/users/' + editor.id, 'DELETE');
    }
  });

  test('a full site restore isolates the browser draft even if the exact same page returns', async ({
    page,
    browser,
  }) => {
    const { slug, url } = await setup(page);
    const other = await browser.newPage();
    try {
      await new LoginPage(other).loginViaApi(adminUser, adminPassword);
      await new ViewPage(other).expectUserLoggedIn();
      const backups = new SnapshotSettingsPage(other);
      await backups.goto();
      await backups.createBackup();
      const before = expectOk(await request<Snapshot>(page, url), 'before');
      await join(page);
      await page.context().setOffline(true);
      await expect(status(page)).toHaveAttribute('data-status', 'offline');
      await append(page, ' previous generation');
      await backups.restoreLatest();
      await page.context().setOffline(false);
      await expect(body(page)).toHaveCount(0, { timeout: 12000 });
      await new LoginPage(page).loginViaApi(adminUser, adminPassword);
      await new ViewPage(page).expectUserLoggedIn();
      await page.goto(toAppPath('/' + slug));
      await join(page);
      await expect(page.getByTestId('live-resume')).toHaveCount(0);
      const restored = expectOk(await request<Snapshot>(page, url), 'restored');
      expect(restored.page.content).toBe(before.page.content);
      expect(restored.page.version).not.toBe(before.page.version);
      expect(
        (
          await request(page, url, 'PUT', {
            userId: before.userId,
            clientId: crypto.randomUUID(),
            version: before.page.version,
            content: 'stale',
          })
        ).status,
      ).toBe(409);
      await append(page, ' fresh');
      await expect(status(page)).toHaveAttribute('data-status', 'saved');
      expect(expectOk(await request<Snapshot>(page, url), 'after').page.content.trim()).toBe(
        initial + ' fresh',
      );
    } finally {
      await page.context().setOffline(false);
      await other.close();
    }
  });
});
