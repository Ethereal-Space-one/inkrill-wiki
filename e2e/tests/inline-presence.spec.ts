import { type Page, test as base, expect } from '@playwright/test';
import { browserFetch, expectOk } from '../helpers/api';
import { adminPassword, adminUser } from '../helpers/apiContext';
import { toAppPath } from '../pages/appPath';
import LoginPage from '../pages/LoginPage';
import ViewPage from '../pages/ViewPage';

const enabled = process.env.E2E_COLLABORATION === '1' && process.env.E2E_INLINE_EDITING === '1';
const initial = '## Release notes\n\nStock 48\n\nFinal review';
const article = (p: Page) => p.locator('article.page-viewer__content');
const editor = (p: Page) => article(p).locator('.live-editor');
const toolbar = (p: Page) => p.getByTestId('live-selection-toolbar');
const request = <T>(p: Page, url: string, method = 'GET', body?: unknown) =>
  browserFetch<T>(p, toAppPath(url), { method, body });

type Role = 'viewer' | 'editor';
type Member = { p: Page; id: string; username: string; email: string };
type Snapshot = { page: { content: string; version: string }; canEdit: boolean };
type Room = {
  url: string;
  invite: (role: Role) => Promise<Member>;
  content: () => Promise<string>;
};

async function signedIn(p: Page, username: string, password: string) {
  await new LoginPage(p).loginViaApi(username, password);
  await new ViewPage(p).expectUserLoggedIn();
}

async function checkRole(p: Page, role: Role) {
  const writable = role === 'editor';
  await expect(p.getByTestId('live-status')).toHaveAttribute(
    'data-status',
    writable ? 'saved' : 'viewer',
    { timeout: 15000 },
  );
  await expect(p.getByTestId('live-open')).toHaveCount(0);
  await expect(p.getByTestId('live-dialog')).toHaveCount(0);
  if (writable) {
    await expect(editor(p)).toBeVisible();
    await expect(editor(p)).toHaveAttribute('contenteditable', 'true');
    await expect(p.getByTestId('edit-page-button')).toBeHidden();
    await expect(p.getByTestId('live-toolbar')).toHaveCount(0);
  } else {
    await expect(editor(p)).toBeHidden();
    await expect(toolbar(p)).toBeHidden();
    await expect(article(p).locator('[contenteditable=true]')).toHaveCount(0);
    await expect(article(p).getByRole('heading', { name: 'Release notes' })).toBeVisible();
    await expect(p.getByTestId('edit-page-button')).toBeHidden();
    await expect(p.getByTestId('visual-line-handle')).toBeHidden();
  }
}

const test = base.extend<{ room: Room; seed: string }>({
  seed: [initial, { option: true }],
  room: async ({ page, browser, seed }, use) => {
    await signedIn(page, adminUser, adminPassword);
    const slug = 'inline-' + crypto.randomUUID();
    const created = expectOk(
      await request<{ id: string; version: string }>(page, '/api/pages', 'POST', {
        parentId: null,
        kind: 'page',
        title: slug,
        slug,
      }),
      'create page',
    );
    const api = '/api/pages/' + created.id;
    const url = api + '/collaboration';
    expectOk(
      await request(page, api, 'PUT', {
        version: created.version,
        title: slug,
        slug,
        content: seed,
        tags: [],
        properties: {},
      }),
      'initialize page',
    );
    await page.goto(toAppPath('/' + slug));
    await checkRole(page, 'editor');
    const members: Member[] = [];
    async function invite(role: Role) {
      const username = role + crypto.randomUUID().slice(0, 8);
      const email = username + '@example.org';
      const password = 'Test-inline-' + crypto.randomUUID();
      const { id } = expectOk(
        await request<{ id: string }>(page, '/api/users', 'POST', {
          role,
          username,
          email,
          password,
        }),
        'create member',
      );
      const p = await browser.newPage();
      const member = { p, id, username, email };
      members.push(member);
      await signedIn(p, username, password);
      await p.goto(toAppPath('/' + slug));
      await checkRole(p, role);
      return member;
    }
    const content = async () =>
      expectOk(await request<Snapshot>(page, url), 'snapshot').page.content.trim();
    try {
      await use({ url, invite, content });
    } finally {
      for (const { p, id } of members) {
        await p.close();
        await request(page, '/api/users/' + id, 'DELETE');
      }
    }
  },
});

async function selectStock(p: Page) {
  await editor(p).locator('p').first().click();
  await p.keyboard.press('End');
  await p.keyboard.press('Shift+ArrowLeft');
  await p.keyboard.press('Shift+ArrowLeft');
  await expect.poll(() => p.evaluate(() => getSelection()?.toString())).toBe('48');
}

async function append(p: Page, text: string) {
  await editor(p).locator('p').last().click();
  await p.keyboard.press('End');
  await p.keyboard.insertText(text);
}

test.describe('inline presence on ordinary pages', () => {
  test.skip(!enabled, 'Requires E2E_COLLABORATION=1 and E2E_INLINE_EDITING=1');

  test('named carets and selections are shared, viewers read live updates and can copy', async ({
    page,
    room,
  }) => {
    const writer = await room.invite('editor');
    const reader = await room.invite('viewer');
    await expect(page.getByTestId('live-member')).toHaveCount(3);
    await selectStock(writer.p);
    const caret = editor(page).locator('.live-peer-caret');
    await expect(caret).toHaveAttribute('data-username', writer.username);
    await expect(caret).toBeVisible();
    await expect(editor(page).locator('.live-peer-selection')).toContainText('48');
    // Only my local selection can show my formatting tools.
    await expect(toolbar(page)).toBeHidden();
    await expect(toolbar(writer.p)).toBeVisible();
    expect(await room.content()).toBe(initial);

    // Intercept the browser's actual copy command before it replaces the host clipboard.
    const paragraph = article(reader.p).locator('p:visible').first();
    await paragraph.evaluate((node) => {
      const range = document.createRange();
      range.selectNodeContents(node);
      const selection = window.getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
      document.addEventListener(
        'copy',
        (event) => {
          if (!event.defaultPrevented) node.setAttribute('data-copied', selection.toString());
          event.preventDefault();
        },
        { once: true },
      );
    });
    await reader.p.keyboard.press('ControlOrMeta+c');
    await expect(paragraph).toHaveAttribute('data-copied', 'Stock 48');
    await expect(toolbar(reader.p)).toBeHidden();
    await expect(caret).toHaveCount(1);
    const snapshot = expectOk(await request<Snapshot>(reader.p, room.url), 'read as viewer');
    expect(snapshot.canEdit).toBe(false);
    expect(
      (
        await request(reader.p, room.url, 'PUT', {
          userId: reader.id,
          clientId: crypto.randomUUID(),
          version: snapshot.page.version,
          content: 'forbidden',
        })
      ).status,
    ).toBe(403);
    await writer.p.keyboard.insertText('32');
    await expect(paragraph).toHaveText('Stock 32');
    await expect(editor(page)).toContainText('Stock 32');
    await expect(editor(page).locator('.live-peer-selection')).toHaveCount(0);
    expect(await room.content()).toBe(initial.replace('48', '32'));
    await checkRole(reader.p, 'viewer');
  });

  test.describe('shared reading layout', () => {
    const sample =
      '# 相同的排版\n\n先确认资料，再继续共同编辑。\n\n## Release notes\n\n整理访谈记录。';
    test.use({ seed: sample });
    test('the reader and editor share the column while people come and go', async ({
      page,
      room,
    }) => {
      const widths = [1280, 820, 390, 320];
      async function layout(p: Page, width: number) {
        await p.setViewportSize({ width, height: 800 });
        await p.emulateMedia({ reducedMotion: 'reduce' });
        await p.evaluate(async () => {
          await document.fonts.ready;
          await new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          );
        });
        return article(p).evaluate((root) => {
          const a = root.querySelector('.live-editor') ?? root;
          const title = a.querySelector('h1')!;
          const p = a.querySelector('p')!;
          const h = a.querySelector('h2')!;
          const after = h.nextElementSibling!;
          const rect = (el: Element) => el.getBoundingClientRect();
          const relative = (el: Element) => Math.round((rect(el).top - rect(title).top) * 10) / 10;
          return {
            title: parseFloat(getComputedStyle(title).fontSize),
            size: parseFloat(getComputedStyle(p).fontSize),
            leading: parseFloat(getComputedStyle(p).lineHeight),
            width: Math.round(rect(p).width),
            offset: rect(title).left - rect(p).left,
            intro: relative(p),
            section: relative(h),
            before: Math.round(rect(h).top - rect(p).bottom),
            after: Math.round(rect(after).top - rect(h).bottom),
          };
        });
      }
      // Joining peers must not shift the page title or reading controls.
      async function controls() {
        const strip = page.locator('header.app-layout__header');
        await expect(toolbar(page)).toBeHidden();
        await expect(page.getByTestId('toolbar-overflow-button')).toBeInViewport({ ratio: 0.99 });
        await expect
          .poll(() =>
            strip.evaluate((el) => {
              const row = el.getBoundingClientRect();
              const buttons = [...el.querySelectorAll('button')]
                .map((b) => b.getBoundingClientRect())
                .filter((b) => b.width && b.height)
                .sort((a, b) => a.left - b.left);
              return (
                buttons.length > 0 &&
                buttons.every(
                  (b, i) =>
                    b.width > 0 &&
                    b.top >= row.top - 1 &&
                    b.bottom <= row.bottom + 1 &&
                    b.left >= row.left - 1 &&
                    b.right <= row.right + 1 &&
                    (i === 0 || b.left >= buttons[i - 1].right - 1),
                )
              );
            }),
          )
          .toBe(true);
        return page
          .locator(
            'header [data-testid="live-status"],header [data-testid="document-info"],header [data-testid="toolbar-overflow-button"]',
          )
          .evaluateAll((nodes) =>
            nodes.map((n) => {
              const { x, y } = n.getBoundingClientRect();
              return [Math.round(x), Math.round(y)];
            }),
          );
      }
      const before = [];
      for (const w of widths) {
        const body = await layout(page, w);
        expect(body.title).toBeGreaterThanOrEqual(29);
        expect(body.title).toBeLessThanOrEqual(39);
        expect(body.size).toBe(16);
        expect(body.leading).toBeCloseTo(w >= 768 ? 30 : 28.8, 1);
        expect(body.before).toBeGreaterThan(body.after);
        expect(body.offset).toBe(0);
        const positions = await controls();
        expect(positions).toHaveLength(3);
        before.push({ body, positions });
      }
      const reader = await room.invite('viewer');
      const writer = await room.invite('editor');
      await expect(page.getByTestId('live-member')).toHaveCount(3);
      for (const [i, w] of widths.entries()) {
        const body = await layout(page, w);
        expect(body).toEqual(before[i].body);
        expect(await controls()).toEqual(before[i].positions);
        expect(await layout(reader.p, w)).toEqual(body);
      }
      await writer.p.close();
      await reader.p.close();
      await expect(page.getByTestId('live-members')).toBeHidden();
      expect(await controls()).toEqual(before.at(-1)?.positions);
      expect(await room.content()).toBe(sample);
    });
  });

  test.describe('long documents', () => {
    const long = [
      initial,
      ...Array.from({ length: 80 }, (_, i) => 'Checkpoint ' + i),
      'End of document',
    ].join('\n\n');
    test.use({ seed: long });

    test('counts accounts but still locates each window and updates the open roster on disconnect', async ({
      page,
      room,
    }) => {
      const a = await room.invite('editor');
      const b = await room.invite('editor');
      const sibling = await page.context().newPage();
      const people = page.getByTestId('live-members');
      const rows = page.getByTestId('live-person');
      const scrollTop = () => page.locator('#scroll-container').evaluate((node) => node.scrollTop);
      try {
        await sibling.goto(page.url());
        await checkRole(sibling, 'editor');
        await expect(people).toHaveAccessibleName('Online (3) · 4 connections');
        await expect(page.getByTestId('live-member')).toHaveCount(3);
        const targets = [
          { peer: a.p, name: a.username, index: 26 },
          { peer: b.p, name: b.username, index: 52 },
          { peer: sibling, name: 'You · Other window', index: 80 },
        ];
        for (const { peer, index } of targets) {
          await editor(peer).locator('p').nth(index).click();
          await peer.keyboard.press('End');
          await expect(
            editor(page).locator('p').nth(index).locator('.live-peer-caret'),
          ).toHaveCount(1);
        }
        const origin = await scrollTop();
        for (const { name, index } of targets) {
          const caret = editor(page).locator('p').nth(index).locator('.live-peer-caret');
          await expect(caret).not.toBeInViewport();
          await people.click();
          await expect(rows).toHaveCount(4);
          await expect(rows.filter({ hasText: 'You · This window' })).toBeDisabled();
          await rows.filter({ hasText: name }).click();
          await expect(caret).toBeInViewport();
          await page.getByTestId('live-back').click();
          await expect.poll(scrollTop).toBe(origin);
        }
        await people.click();
        await sibling.close();
        await expect(people).toHaveAccessibleName('Online (3)');
        await expect(rows).toHaveCount(3);
        await expect(rows.filter({ hasText: 'Other window' })).toHaveCount(0);
        await expect(editor(page).locator('.live-peer-caret')).toHaveCount(2);
        expect(await room.content()).toBe(long);
      } finally {
        await sibling.close();
      }
    });

    test('only writers can jump to an active peer and return to their own position', async ({
      page,
      room,
    }) => {
      const writer = await room.invite('editor');
      const reader = await room.invite('viewer');
      const member = (p: Page, username: string) =>
        p.getByTestId('live-person').filter({ hasText: username });
      const scrollTop = () => page.locator('#scroll-container').evaluate((node) => node.scrollTop);
      const start = editor(page).locator('p').first();
      const end = editor(page).locator('p').last();
      await expect(start).toBeInViewport();
      await expect(end).not.toBeInViewport();
      const origin = await scrollTop();

      await editor(writer.p).locator('p').last().click();
      await writer.p.keyboard.press('End');
      const caret = end.locator('.live-peer-caret');
      await expect(caret).toHaveAttribute('data-username', writer.username);
      await expect(end).not.toBeInViewport();

      await expect(reader.p.getByTestId('live-member')).toHaveCount(3);
      await reader.p.getByTestId('live-members').click();
      await expect(member(reader.p, writer.username)).toBeDisabled();
      await reader.p.keyboard.press('Escape');
      await expect(reader.p.getByTestId('live-back')).toHaveCount(0);

      await page.getByTestId('live-members').click();
      await expect(member(page, reader.username)).toBeDisabled();
      await expect(member(page, writer.username)).toBeEnabled();
      await member(page, writer.username).click();
      await expect(caret).toBeInViewport();
      await expect(start).not.toBeInViewport();
      await page.getByTestId('live-back').click();
      await expect.poll(async () => Math.abs((await scrollTop()) - origin)).toBeLessThan(2);
      await expect(start).toBeInViewport();
      await expect(end).not.toBeInViewport();
      await expect(page.getByTestId('live-back')).toHaveCount(0);
      expect(await room.content()).toBe(long);
    });
  });

  test('simultaneous changes converge and undo removes only the local change', async ({
    page,
    room,
  }) => {
    const writer = await room.invite('editor');
    await expect(page.getByTestId('live-member')).toHaveCount(2);
    await selectStock(page);
    await Promise.all([page.keyboard.insertText('35'), append(writer.p, ' signed')]);
    await expect
      .poll(room.content, { timeout: 12000 })
      .toBe(initial.replace('48', '35') + ' signed');
    for (const p of [page, writer.p]) {
      await checkRole(p, 'editor');
      await expect(editor(p)).toContainText('Stock 35');
      await expect(editor(p)).toContainText('Final review signed');
    }
    await expect(editor(writer.p)).toBeFocused();
    await writer.p.keyboard.press('ControlOrMeta+z');
    await expect.poll(room.content).toBe(initial.replace('48', '35'));
    await expect(editor(page)).not.toContainText('signed');
    await expect(editor(writer.p)).toContainText('Stock 35');
    await editor(page).locator('p').first().click();
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(room.content).toBe(initial);
    await expect(editor(writer.p)).toContainText('Stock 48');
  });

  test('downgrade and reauthorization replace the editor and restore the original entry on the same page', async ({
    page,
    room,
  }) => {
    const writer = await room.invite('editor');
    const { p, id, username, email } = writer;
    const originalURL = p.url();
    const setRole = async (role: Role) => {
      expectOk(
        await request(page, '/api/users/' + id, 'PUT', { username, email, role }),
        'change role',
      );
      await checkRole(p, role);
      expect(p.url()).toBe(originalURL);
    };
    await selectStock(p);
    await expect(toolbar(p)).toBeVisible();
    await expect(p.getByTestId('visual-line-handle')).toBeHidden();
    await expect(editor(page).locator('.live-peer-caret')).toHaveAttribute(
      'data-username',
      username,
    );
    const before = expectOk(await request<Snapshot>(p, room.url), 'before downgrade');
    await setRole('viewer');
    await expect(editor(page).locator('.live-peer-caret')).toHaveCount(0);
    expect(
      (
        await request(p, room.url, 'PUT', {
          userId: id,
          clientId: crypto.randomUUID(),
          version: before.page.version,
          content: 'stale',
        })
      ).status,
    ).toBe(403);
    expect(await room.content()).toBe(initial);
    await append(page, ' approved');
    await expect(article(p).locator('p:visible').last()).toHaveText('Final review approved');
    await setRole('editor');
    await append(p, ' again');
    await expect(editor(page)).toContainText('Final review approved again');
    expect(await room.content()).toBe(initial + ' approved again');
  });
});
