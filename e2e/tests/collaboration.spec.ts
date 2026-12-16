import { type Browser, type Page, expect, test } from '@playwright/test';
import { browserFetch, expectOk } from '../helpers/api';
import { adminPassword, adminUser } from '../helpers/apiContext';
import { toAppPath } from '../pages/appPath';
import LoginPage from '../pages/LoginPage';
import ViewPage from '../pages/ViewPage';

const enabled = process.env.E2E_COLLABORATION === '1';
const password = 'Test-editor-lease-1345';
const initial = '## Release notes\n\nStock 48\n\nFinal review';
const status = (p: Page) => p.getByTestId('live-status');
const body = (p: Page) => p.locator('.live-editor');
const live = (p: Page) => p.getByTestId('live-open');
const request = <T>(p: Page, url: string, method = 'GET', data?: unknown) =>
  browserFetch<T>(p, toAppPath(url), { method, body: data });
type Snapshot = {
  page: { content: string; version: string; pageVersion: string };
  userId: string;
  canEdit: boolean;
};
type Revision = { id: string; authorId: string; assetManifestHash: string };
async function setup(p: Page) {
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
      content: initial,
      tags: ['release'],
      properties: {},
    }),
    'initialize',
  );
  await p.goto(toAppPath('/' + slug));
  await expect(p.locator('.page-viewer__content')).toContainText('Stock 48');
  return { slug, api, url: api + '/collaboration' };
}

async function join(p: Page, role = 'saved') {
  await live(p).click({ timeout: 10000 });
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
      await expect(body(reader.p)).toHaveAttribute('contenteditable', 'false');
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
      await expect(body(reader.p)).toContainText('Final review complete');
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
      await expect(body(reader.p)).toContainText('after restore');
      await page.getByTestId('live-close').click();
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

  test('a Markdown paste is editable, written once and rendered to a second tab', async ({
    page,
  }) => {
    const { slug, url } = await setup(page);
    const second = await page.context().newPage();
    try {
      await second.goto(toAppPath('/' + slug));
      await Promise.all([join(page), join(second)]);
      await expect(page.getByTestId('live-member')).toHaveCount(2);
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
    await page.getByTestId('live-close').click();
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
    await page.reload();
    await join(page);
    await page.getByTestId('live-resume').click();
    await expect(status(page)).toHaveAttribute('data-status', 'conflict');
    await expect(body(page)).toContainText('Final review local');
    await expect(page.getByTestId('live-remote')).toContainText('Final review external');
    expect(expectOk(await request<Snapshot>(page, url), 'current').page.content.trim()).toBe(
      initial + ' external',
    );
  });
});
