import { randomUUID } from 'node:crypto';
import { type Page, test as base, expect } from '@playwright/test';
import { browserFetch, createPage, expectOk, pageByPathUrl } from '../helpers/api';
import { loginEditor, placeCaret } from '../helpers/visualEditor';
import LoginPage from '../pages/LoginPage';
import { toAppPath } from '../pages/appPath';

const initial = '甲区库存：48\n\n核对\n\n备注';
const editor = (p: Page) => p.locator('article .live-editor');
const paragraphs = (p: Page) => editor(p).locator(':scope > p');
const status = (p: Page) => p.getByTestId('live-status');

async function ready(p: Page) {
  await expect(status(p)).toHaveAttribute('data-status', 'saved', { timeout: 15000 });
  await expect(editor(p)).toHaveAttribute('contenteditable', 'true');
  await expect(p.getByTestId('live-review')).toBeHidden();
}

async function append(p: Page, index: number, text: string) {
  await placeCaret(paragraphs(p).nth(index));
  await p.keyboard.insertText(text);
}

type Room = {
  peer: Page;
  read: () => Promise<string>;
  received: (expected: string) => Promise<void>;
  converged: (expected: string) => Promise<void>;
};

const test = base.extend<{ room: Room; source: string }>({
  source: initial,
  room: async ({ page, browser, source }, use) => {
    await loginEditor(page);
    const slug = 'inline-merge-' + randomUUID();
    await createPage(page, { slug, title: slug, content: source });
    const read = async () =>
      expectOk(
        await browserFetch<{ content: string }>(page, toAppPath(pageByPathUrl(slug))),
        'document',
      ).content;
    const username = 'editor' + randomUUID().slice(0, 8);
    const password = 'Test-inline-' + randomUUID();
    const users = toAppPath('/api/users');
    const { id } = expectOk(
      await browserFetch<{ id: string }>(page, users, {
        method: 'POST',
        body: { role: 'editor', username, email: username + '@example.org', password },
      }),
      'create editor',
    );
    const peer = await browser.newPage();
    try {
      await new LoginPage(peer).loginViaApi(username, password);
      // Observe delivery to the tab even when composition defers rendering.
      const versions: string[] = [];
      page.on('websocket', (socket) => {
        if (!new URL(socket.url()).pathname.endsWith('/collaboration/live')) return;
        socket.on('framereceived', ({ payload }) => {
          const event = JSON.parse(payload.toString());
          if (event.type === 'page') versions.push(event.page.content);
        });
      });
      for (const p of [page, peer]) {
        await p.goto(toAppPath('/' + slug));
        await ready(p);
      }
      await expect(page.getByTestId('live-member')).toHaveCount(2);
      const received = async (expected: string) => {
        await expect.poll(() => versions, { timeout: 12000 }).toContain(expected);
        await ready(peer);
      };
      const converged = async (expected: string) => {
        await expect.poll(read, { timeout: 12000 }).toBe(expected);
        for (const p of [page, peer]) {
          await ready(p);
          await expect(paragraphs(p)).toHaveText(expected.split('\n\n'));
        }
      };
      await use({ peer, read, received, converged });
    } finally {
      await peer.close();
      await browserFetch(page, users + '/' + id, { method: 'DELETE' });
    }
  },
});

// Let the peer commit while the first autosave is in flight. Both writes hit
// the real server with the same base version, regardless of machine speed.
async function concurrent(page: Page, local: () => Promise<void>, remote: () => Promise<void>) {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let pending = false;
  await page.route('**/api/pages/*/collaboration', async (route) => {
    if (route.request().method() === 'PUT' && !pending) {
      pending = true;
      await gate;
    }
    await route.continue();
  });
  try {
    await local();
    await expect.poll(() => pending).toBe(true);
    await remote();
  } finally {
    release();
  }
}

test.describe('inline concurrent edits', () => {
  test.skip(
    process.env.E2E_INLINE_EDITING !== '1' || process.env.E2E_COLLABORATION !== '1',
    'Enable inline editing and collaboration',
  );

  test('merges opposite ends of one paragraph, survives reload and keeps peer text on undo', async ({
    page,
    room,
  }) => {
    const remote = '初盘：' + initial;
    const merged = remote.replace('48', '48 件');
    await concurrent(
      page,
      () => append(page, 0, ' 件'),
      async () => {
        await placeCaret(paragraphs(room.peer).first(), 0);
        await room.peer.keyboard.insertText('初盘：');
        await room.received(remote);
      },
    );
    await room.converged(merged);
    await placeCaret(paragraphs(page).first());
    await page.keyboard.press('ControlOrMeta+z');
    await ready(page);
    // A rebase may reset undo history. It must never undo the peer's prefix.
    const afterUndo = await room.read();
    expect([remote, merged]).toContain(afterUndo);
    await room.converged(afterUndo);
    if (afterUndo === remote) {
      await append(page, 0, ' 件');
      await room.converged(merged);
    }
    await page.reload();
    await room.converged(merged);
    await append(page, 0, '，已核');
    await room.converged(merged.replace(' 件', ' 件，已核'));
  });

  test('requires review for competing digits and expires each choice on a newer version', async ({
    page,
    room,
  }) => {
    const remote = initial.replace('48', '38');
    await concurrent(
      page,
      async () => {
        await placeCaret(paragraphs(page).first());
        await page.keyboard.press('Shift+ArrowLeft');
        await page.keyboard.insertText('2');
      },
      async () => {
        await placeCaret(paragraphs(room.peer).first());
        await room.peer.keyboard.press('ArrowLeft');
        await room.peer.keyboard.press('Shift+ArrowLeft');
        await room.peer.keyboard.insertText('3');
        await room.received(remote);
      },
    );
    await expect(status(page)).toHaveAttribute('data-status', 'conflict');
    const local = page.getByTestId('live-local-0');
    const apply = page.getByTestId('live-apply');
    await expect(apply).toBeDisabled();
    expect(await room.read()).toBe(remote);
    for (const [index, text] of [
      [1, '完成'],
      [2, '更新'],
    ] as const) {
      await local.check();
      await expect(page.getByTestId('live-preview')).toContainText('甲区库存：42');
      await expect(apply).toBeEnabled();
      await append(room.peer, index, text);
      await expect(page.getByTestId('live-remote')).toContainText(text);
      await expect(apply).toBeDisabled();
      await expect(local).not.toBeChecked();
    }
    const latest = '甲区库存：38\n\n核对完成\n\n备注更新';
    expect(await room.read()).toBe(latest);
    await local.check();
    await apply.click();
    await room.converged(latest.replace('38', '42'));
  });

  test.describe('long manual drafts', () => {
    const source = [
      '审稿时间：周二',
      '旧记录「交付时间：周六」已归档。',
      ...Array.from({ length: 32 }, (_, i) => '第 ' + (i + 1) + ' 组 · 物料准备'),
      '交付时间：周五',
    ].join('\n\n');
    test.use({ source });
    test('tracks the latest choice in the preview and waits for explicit save', async ({
      page,
      room,
    }) => {
      const { peer } = room;
      expectOk(
        await browserFetch(peer, toAppPath('/api/user-settings'), {
          method: 'PUT',
          body: { autoSave: false },
        }),
        'disable autosave',
      );
      await peer.reload();
      await ready(peer);
      const save = peer.getByTestId('live-save');
      await expect(save).toBeVisible();
      async function changeDay(p: Page, index: number, day: string) {
        await placeCaret(paragraphs(p).nth(index));
        await p.keyboard.press('Shift+ArrowLeft');
        await p.keyboard.insertText(day);
      }
      await changeDay(peer, 0, '一');
      await changeDay(peer, -1, '六');
      await changeDay(page, 0, '三');
      await expect(status(peer)).toHaveAttribute('data-status', 'conflict');
      await changeDay(page, -1, '四');
      const remote = source.replace('周二', '周三').replace('周五', '周四');
      const merged = remote.replace('周四', '周六');
      await expect(peer.getByTestId('live-remote')).toHaveText(remote);
      const apply = peer.getByTestId('live-apply');
      await peer.getByTestId('live-remote-0').check();
      await expect(apply).toBeDisabled();
      const preview = peer.getByTestId('live-preview');
      const current = preview.locator('mark');
      for (const [choice, text] of [
        ['local-1', '交付时间：周六'],
        ['local-0', '审稿时间：周一'],
        ['remote-0', '审稿时间：周三'],
      ]) {
        await peer.getByTestId('live-' + choice).check();
        await expect(current).toHaveText(text);
        await expect(current).toBeInViewport({ ratio: 0.95 });
      }
      expect(await preview.textContent()).toBe(merged);
      await apply.click();
      await expect(status(peer)).toHaveAttribute('data-status', 'pending');
      await expect(save).toBeEnabled();
      await expect(paragraphs(peer)).toHaveText(merged.split('\n\n'));
      expect(await room.read()).toBe(remote);
      await save.click();
      await room.converged(merged);
      await peer.reload();
      await room.converged(merged);
    });
  });

  test('does not discard a conflicting edit that matched only an intermediate peer version', async ({
    page,
    room,
  }) => {
    async function setStock(p: Page, amount: string) {
      await placeCaret(paragraphs(p).first());
      await p.keyboard.press('Shift+ArrowLeft');
      await p.keyboard.press('Shift+ArrowLeft');
      await p.keyboard.insertText(amount);
    }
    const local = initial.replace('48', '24');
    const latest = initial.replace('48', '36');
    await concurrent(
      page,
      () => setStock(page, '24'),
      async () => {
        await setStock(room.peer, '24');
        await room.received(local);
        await setStock(room.peer, '36');
        await room.received(latest);
      },
    );
    await expect(status(page)).toHaveAttribute('data-status', 'conflict');
    await expect(paragraphs(page).first()).toHaveText('甲区库存：24');
    await expect(page.getByTestId('live-remote')).toContainText('甲区库存：36');
    expect(await room.read()).toBe(latest);
    await page.getByTestId('live-local-0').check();
    await page.getByTestId('live-apply').click();
    await room.converged(local);
  });

  test('keeps both remote versions received during Chinese composition', async ({
    page,
    room,
    browserName,
  }) => {
    test.skip(browserName !== 'chromium', 'Native IME control requires Chromium');
    await placeCaret(paragraphs(page).last());
    const cdp = await page.context().newCDPSession(page);
    const first = initial.replace('48', '48 件');
    const second = first.replace('核对', '核对完成');
    try {
      await cdp.send('Input.imeSetComposition', {
        text: 'gai',
        selectionStart: 3,
        selectionEnd: 3,
      });
      await expect(paragraphs(page).last()).toHaveText('备注gai');
      await append(room.peer, 0, ' 件');
      await room.received(first);
      await append(room.peer, 1, '完成');
      await room.received(second);
      await expect(paragraphs(page).last()).toHaveText('备注gai');
      expect(await room.read()).toBe(second);
      await cdp.send('Input.insertText', { text: '改' });
    } finally {
      await cdp.detach();
    }
    await room.converged(second + '改');
  });
});
