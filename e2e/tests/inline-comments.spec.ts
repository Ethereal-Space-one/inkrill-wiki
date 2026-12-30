import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { type Browser, type Page, expect, test } from '@playwright/test';
import { browserFetch, createPage, expectOk, pageByPathUrl } from '../helpers/api';
import { loginEditor, placeCaret } from '../helpers/visualEditor';
import LoginPage from '../pages/LoginPage';
import { toAppPath } from '../pages/appPath';

test.skip(
  process.env.E2E_INLINE_EDITING !== '1' || process.env.E2E_COLLABORATION !== '1',
  'Enable inline editing and collaboration',
);

const quote = '确认场地';
const content = '首日安排，确认场地\n\n次日安排，确认场地\n\n周五前请补充活动资料。';
const line = (page: Page) => page.locator('article .live-editor p').nth(1);
const thread = (page: Page) => page.getByTestId('comment-thread');
const ready = (page: Page, role = 'saved') =>
  expect(page.getByTestId('live-status')).toHaveAttribute('data-status', role, { timeout: 15000 });

async function documentFixture(page: Page) {
  await loginEditor(page);
  const slug = 'comments-' + randomUUID();
  await createPage(page, { title: '读书会安排', slug, content });
  const path = toAppPath('/' + slug);
  await page.goto(path);
  await ready(page);
  const read = async () => {
    const { id, version, content } = expectOk(
      await browserFetch<{ id: string; version: string; content: string }>(
        page,
        toAppPath(pageByPathUrl(slug)),
      ),
      'read original document',
    );
    return { id, version, content };
  };
  const initial = await read();
  expect(initial.content).toBe(content);
  return { path, read, initial };
}

async function createMember(page: Page, browser: Browser, role: 'editor' | 'viewer') {
  const username = role + randomUUID().slice(0, 8);
  const password = 'Comment-1-' + randomUUID();
  const { id } = expectOk(
    await browserFetch<{ id: string }>(page, toAppPath('/api/users'), {
      method: 'POST',
      body: { username, email: username + '@example.org', password, role },
    }),
    'create ' + role,
  );
  const context = await browser.newContext();
  const member = await context.newPage();
  const close = async () => {
    await context.close();
    expectOk(
      await browserFetch(page, toAppPath('/api/users/' + id), { method: 'DELETE' }),
      'remove ' + role,
    );
  };
  try {
    await new LoginPage(member).authenticateViaApi(username, password);
    return { member, username, id, close };
  } catch (error) {
    await close();
    throw error;
  }
}

async function selectText(page: Page) {
  await placeCaret(line(page));
  for (let i = 0; i < quote.length; i++) await page.keyboard.press('Shift+ArrowLeft');
  await expect.poll(() => page.evaluate(() => getSelection()?.toString())).toBe(quote);
}

async function compose(page: Page) {
  await selectText(page);
  await page.getByTestId('live-selection-toolbar').getByTestId('live-command-comment').click();
  await expect(page.getByTestId('comment-draft')).toHaveText(quote);
  await expect(page.getByTestId('comment-send')).toBeDisabled();
  return page.getByTestId('comment-body');
}

async function composeMention(page: Page, writer: { username: string; id: string }) {
  const body = await compose(page);
  await page.getByTestId('comment-mention').click();
  await body.pressSequentially(writer.username);
  const candidate = page.getByTestId('comment-member').filter({ hasText: writer.username });
  await expect(candidate).toHaveAttribute('data-member-id', writer.id);
  await candidate.click();
  await expect(body).toHaveValue('@' + writer.username + ' ');
}

async function otherDocument(page: Page) {
  const slug = 'comments-other-' + randomUUID();
  await createPage(page, { title: '筹备工作', slug, content });
  const { id } = expectOk(
    await browserFetch<{ id: string }>(page, toAppPath(pageByPathUrl(slug))),
    'read second document',
  );
  return { id, path: toAppPath('/' + slug) };
}

async function locate(page: Page) {
  await thread(page).getByTestId('comment-locate').click();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const registry = (CSS as unknown as { highlights?: Map<string, Set<Range>> }).highlights;
        const range =
          registry?.get('inkrill-comment')?.values().next().value ??
          (getSelection()?.rangeCount ? getSelection()!.getRangeAt(0) : undefined);
        return [range?.toString(), range?.startContainer.parentElement?.closest('p')?.textContent];
      }),
    )
    .toEqual([quote, '次日安排，确认场地']);
}

async function shot(page: Page, name: string) {
  if (process.env.COMMENT_SHOTS) {
    await page.screenshot({
      path: join(process.env.COMMENT_SHOTS, name + '.png'),
      animations: 'disabled',
    });
  }
}

async function notices(page: Page, id: string) {
  type Notice = { threadId: string; kind: string; read: boolean };
  const { items } = expectOk(
    await browserFetch<{ items: Notice[] }>(page, toAppPath('/api/comment-notifications')),
    'read notifications',
  );
  return items.filter((item) => item.threadId === id).map((item) => [item.kind, item.read]);
}

test('mentions another editor, follows notifications, replies, resolves and reopens without writing Markdown', async ({
  page,
  browser,
}) => {
  const { path, read, initial } = await documentFixture(page);
  const writer = await createMember(page, browser, 'editor');
  const peer = writer.member;
  try {
    await composeMention(page, writer);
    await page.keyboard.insertText('请核对第二天的场地。');
    await shot(page, 'comment-draft');
    await page.getByTestId('comment-send').click();
    await expect(thread(page)).toHaveCount(1);
    await expect(thread(page).getByTestId('comment-message')).toContainText(
      '@' + writer.username + ' 请核对第二天的场地。',
    );
    const id = (await thread(page).getAttribute('data-thread-id'))!;
    await expect(page.getByTestId('comment-error')).toHaveCount(0);
    await page.getByTestId('comment-close').click();

    await peer.goto(toAppPath('/'));
    await peer.getByTestId('comment-inbox').click();
    const item = peer.locator('[data-testid="comment-notice"][data-thread-id="' + id + '"]');
    await expect(item).toContainText('读书会安排');
    expect(await notices(peer, id)).toEqual([['mention', false]]);
    await shot(peer, 'comment-inbox');
    await item.click();
    await ready(peer);
    await expect(thread(peer)).toHaveAttribute('data-thread-id', id);
    await expect.poll(() => notices(peer, id)).toEqual([['mention', true]]);
    await locate(peer);
    await thread(peer).getByTestId('comment-reply').click();
    const reply = peer.getByTestId('comment-body');
    await reply.fill('已确认，二楼会议室。');
    await reply.press('Control+Enter');
    await expect(thread(peer).getByTestId('comment-message')).toHaveCount(2);
    await shot(peer, 'comment-thread');
    expect(await notices(page, id)).toEqual([['reply', false]]);

    await page.reload();
    await ready(page);
    await page.getByTestId('comment-trigger').click();
    await expect(thread(page)).toContainText('已确认，二楼会议室。');
    await thread(page).getByTestId('comment-resolve').click();
    await expect(page.getByTestId('comment-resolved')).toHaveAttribute('aria-pressed', 'true');
    await expect(thread(page).getByTestId('comment-reply')).toHaveCount(0);
    await page.getByTestId('comment-open').click();
    await expect(thread(page)).toHaveCount(0);
    await page.getByTestId('comment-resolved').click();
    await thread(page).getByTestId('comment-reopen').click();
    await expect(page.getByTestId('comment-open')).toHaveAttribute('aria-pressed', 'true');
    await expect(thread(page).getByTestId('comment-reply')).toBeEnabled();
    await page.getByTestId('comment-close').click();

    await peer.goto(path);
    await ready(peer);
    await peer.getByTestId('comment-inbox').click();
    await expect(item).toHaveCount(3);
    expect(await notices(peer, id)).toEqual(
      expect.arrayContaining([
        ['resolved', false],
        ['reopened', false],
      ]),
    );
    await peer.getByTestId('comment-mark-read').click();
    await expect
      .poll(async () => (await notices(peer, id)).filter(([, read]) => !read))
      .toEqual([]);

    const viewer = await createMember(page, browser, 'viewer');
    try {
      const reader = viewer.member;
      await reader.goto(path);
      await ready(reader, 'viewer');
      await expect(reader.locator('article [contenteditable=true]')).toHaveCount(0);
      await reader.getByTestId('comment-trigger').click();
      await expect(thread(reader).getByTestId('comment-message')).toHaveCount(2);
      await locate(reader);
      for (const control of [
        'live-command-comment',
        'comment-body',
        'comment-reply',
        'comment-resolve',
        'comment-reopen',
      ]) {
        await expect(reader.getByTestId(control)).toHaveCount(0);
      }
      const api = '/api/pages/' + initial.id + '/comments';
      for (const [method, endpoint] of [
        ['GET', '/api/comment-members'],
        ['POST', api],
        ['POST', api + '/' + id + '/replies'],
        ['PUT', api + '/' + id + '/resolved'],
      ]) {
        const response = await browserFetch(reader, toAppPath(endpoint), {
          method,
          body: method === 'GET' ? undefined : {},
        });
        expect(response.status, endpoint).toBe(403);
      }
      expect(await notices(reader, id)).toEqual([]);
      await shot(reader, 'comment-reader');
    } finally {
      await viewer.close();
    }
    expect(await read()).toEqual(initial);
  } finally {
    await writer.close();
  }
});

test('keeps a draft safe on narrow screens and never jumps to a surviving duplicate after editing', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { read, initial } = await documentFixture(page);
  const body = await compose(page);
  const panel = page.getByTestId('comment-panel');
  await body.fill('请核对开场时间。');
  await page.getByTestId('comment-close').click();
  await page.getByTestId('comment-keep').click();
  await expect(body).toHaveValue('请核对开场时间。');
  await expect(panel).toBeInViewport({ ratio: 0.99 });
  await expect(page.getByTestId('comment-send')).toBeInViewport({ ratio: 0.99 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await shot(page, 'comment-narrow');
  await page.getByTestId('comment-send').click();
  await expect(thread(page)).toHaveCount(1);
  await locate(page);
  await expect(panel).toHaveAttribute('data-folded', 'true');
  await page.getByTestId('comment-fold').click();
  await expect(thread(page)).toBeVisible();
  await page.getByTestId('comment-close').click();
  expect(await read()).toEqual(initial);

  await page.setViewportSize({ width: 1280, height: 800 });
  await selectText(page);
  await page.keyboard.insertText('讨论行程');
  await page.keyboard.press('ControlOrMeta+s');
  const updated = content.replace('次日安排，确认场地', '次日安排，讨论行程');
  await expect.poll(async () => (await read()).content).toBe(updated);
  await page.reload();
  await ready(page);
  await page.getByTestId('comment-trigger').click();
  await thread(page).getByTestId('comment-locate').click();
  await expect(thread(page).getByRole('status')).toBeVisible();
  await expect(thread(page).getByTestId('comment-locate')).toContainText(quote);
  await expect(thread(page)).toContainText('请核对开场时间。');
  await shot(page, 'comment-changed');
});

test('marks a notification as read only after leaving the draft and opening its destination', async ({
  page,
  browser,
}) => {
  const destination = await documentFixture(page);
  const source = await otherDocument(page);
  const writer = await createMember(page, browser, 'editor');
  const peer = writer.member;
  try {
    await composeMention(page, writer);
    await page.keyboard.insertText('请确认读书会场地。');
    await page.getByTestId('comment-send').click();
    await expect(thread(page)).toHaveCount(1);
    const id = (await thread(page).getAttribute('data-thread-id'))!;

    await peer.goto(source.path);
    await ready(peer);
    const body = await compose(peer);
    const draft = '待补充筹备事项。';
    await body.fill(draft);
    const bell = peer.getByTestId('comment-inbox');
    const notice = peer.locator('[data-testid="comment-notice"][data-thread-id="' + id + '"]');
    let reads = 0;
    peer.on('request', (request) => {
      if (
        request.method() === 'PUT' &&
        new URL(request.url()).pathname === toAppPath('/api/comment-notifications/read')
      )
        reads++;
    });
    await bell.click();
    await expect(notice).toHaveAttribute('data-read', 'false');
    await notice.click();
    await expect(
      peer.getByText(/Send or cancel your current comment first|请先发送或取消正在撰写的评论/),
    ).toBeVisible();
    await expect(peer).toHaveURL((url) => url.pathname === source.path);
    await expect(body).toHaveValue(draft);
    expect(await notices(peer, id)).toEqual([['mention', false]]);
    await shot(peer, 'comment-blocked');
    await peer.getByTestId('comment-cancel').click();
    await peer.getByTestId('comment-discard').click();
    await expect(peer.getByTestId('comment-panel')).toHaveCount(0);
    await bell.click();
    await expect(notice).toHaveAttribute('data-read', 'false');
    expect(reads).toBe(0);
    await notice.click();
    await expect(peer).toHaveURL((url) => url.pathname === destination.path);
    await ready(peer);
    await expect(thread(peer)).toHaveAttribute('data-thread-id', id);
    await expect(thread(peer)).toContainText('请确认读书会场地。');
    await expect.poll(() => notices(peer, id)).toEqual([['mention', true]]);
    expect(reads).toBe(1);
  } finally {
    await writer.close();
  }
});

test('keeps only the unsent reply available to copy after another account recycles the document', async ({
  page,
  browser,
}) => {
  const { path, initial } = await documentFixture(page);
  const other = await otherDocument(page);
  const writer = await createMember(page, browser, 'editor');
  const peer = writer.member;
  try {
    const prior = '请确认会场可容纳的人数。';
    await (await compose(page)).fill(prior);
    await page.getByTestId('comment-send').click();
    await expect(thread(page)).toContainText(prior);
    await peer.goto(path);
    await ready(peer);
    await peer.getByTestId('comment-trigger').click();
    await expect(thread(peer)).toContainText(prior);
    await thread(peer).getByTestId('comment-reply').click();
    const reply = peer.getByTestId('comment-body');
    const draft = '尚有一项需要确认。';
    await reply.fill(draft);
    await expect(peer.getByTestId('comment-send')).toBeEnabled();
    const api = toAppPath('/api/pages/' + initial.id);
    const params = new URLSearchParams({ recursive: 'false', version: initial.version });
    expectOk(
      await browserFetch(page, api + '?' + params.toString(), { method: 'DELETE' }),
      'recycle document',
    );
    await ready(peer, 'unavailable');

    await expect(peer.getByTestId('comment-message')).toHaveCount(0);
    await expect(peer.getByText(prior, { exact: true })).toHaveCount(0);
    await expect(peer.getByTestId('comment-locate')).toHaveCount(0);
    await expect(peer.getByTestId('comment-trigger')).toHaveCount(0);
    await expect(reply).toHaveValue(draft);
    await expect(reply).toBeEnabled();
    await expect(reply).toHaveJSProperty('readOnly', true);
    await expect(peer.getByTestId('comment-send')).toBeDisabled();
    await reply.selectText();
    expect(
      await reply.evaluate((el: HTMLTextAreaElement) =>
        el.value.slice(el.selectionStart, el.selectionEnd),
      ),
    ).toBe(draft);
    await shot(peer, 'comment-recycled');
    await peer.getByTestId('comment-close').click();
    await peer.getByTestId('comment-discard').click();
    await expect(peer.getByTestId('comment-panel')).toHaveCount(0);
    await peer.getByTestId('tree-node-link-' + other.id).click();
    await expect(peer).toHaveURL((url) => url.pathname === other.path);
    await ready(peer);
    await peer.getByTestId('comment-trigger').click();
    await expect(peer.getByTestId('comment-body')).toHaveCount(0);
    await expect(thread(peer)).toHaveCount(0);
  } finally {
    await writer.close();
  }
});

test('recovers a committed comment after a lost response and follows its quote through a peer edit', async ({
  page,
  browser,
}) => {
  const { initial, path, read } = await documentFixture(page);
  const writer = await createMember(page, browser, 'editor');
  const peer = writer.member;
  try {
    await peer.goto(path);
    await ready(peer);
    await composeMention(page, writer);
    await page.keyboard.insertText('确认场地以后请告知。');
    let writes = 0;
    await page.route('**/api/pages/' + initial.id + '/comments', async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      writes++;
      const response = await route.fetch();
      expect(response.ok()).toBeTruthy();
      await route.abort('failed');
    });
    await page.getByTestId('comment-send').click();
    await expect(thread(page)).toHaveCount(1);
    await expect(page.getByTestId('comment-body')).toHaveCount(0);
    const id = (await thread(page).getAttribute('data-thread-id'))!;
    expect(await notices(peer, id)).toEqual([['mention', false]]);
    expect(writes).toBe(1);
    expect(await read()).toEqual(initial);
    await placeCaret(peer.locator('article .live-editor p').first());
    await peer.keyboard.insertText('（上午）');
    await peer.keyboard.press('ControlOrMeta+s');
    await expect(page.locator('article .live-editor p').first()).toContainText('（上午）');
    await ready(page);
    await locate(page);
    await page.getByTestId('comment-trigger').click();
    await expect(page.getByTestId('comment-panel')).toHaveCount(0);
    await page.reload();
    await ready(page);
    await page.getByTestId('comment-trigger').click();
    await expect(thread(page)).toHaveCount(1);
    await locate(page);
    await shot(page, 'comment-moved');
  } finally {
    await writer.close();
  }
});

test('rechecks permissions when demoted between the initial snapshot and live connection', async ({
  page,
  browser,
}) => {
  const { initial, path, read } = await documentFixture(page);
  const writer = await createMember(page, browser, 'editor');
  const peer = writer.member;
  try {
    let demoted = false;
    await peer.route('**/api/pages/' + initial.id + '/collaboration', async (route) => {
      const response = await route.fetch();
      if (!demoted && route.request().method() === 'GET') {
        expect((await response.json()).canEdit).toBe(true);
        expectOk(
          await browserFetch(page, toAppPath('/api/users/' + writer.id), {
            method: 'PUT',
            body: {
              username: writer.username,
              email: writer.username + '@example.org',
              role: 'viewer',
            },
          }),
          'make reader before joining the live room',
        );
        demoted = true;
      }
      await route.fulfill({ response });
    });
    await peer.goto(path);
    await ready(peer, 'viewer');
    expect(demoted).toBe(true);
    await expect(peer.locator('article [contenteditable=true]')).toHaveCount(0);
    await peer.getByTestId('comment-trigger').click();
    await expect(peer.getByTestId('comment-body')).toHaveCount(0);
    expect(await read()).toEqual(initial);
  } finally {
    await writer.close();
  }
});

test('posting a comment never publishes a manual document draft without explicit save', async ({
  page,
}) => {
  const { initial, read } = await documentFixture(page);
  const settings = toAppPath('/api/user-settings');
  const { autoSave } = expectOk(
    await browserFetch<{ autoSave: boolean }>(page, settings),
    'read preferences',
  );
  const setSave = async (value: boolean) =>
    expectOk(
      await browserFetch(page, settings, { method: 'PUT', body: { autoSave: value } }),
      'save preferences',
    );
  await setSave(false);
  try {
    await page.reload();
    await ready(page);
    const save = page.getByTestId('live-save');
    await expect(save).toBeVisible();
    await placeCaret(page.locator('article .live-editor p').first());
    await page.keyboard.insertText('（草稿）');
    const body = await compose(page);
    const text = '等正文确认后再发送。';
    await body.fill(text);
    await page.getByTestId('comment-send').click();
    await expect(page.getByTestId('comment-error')).toContainText(/保存正文|Save the document/);
    await expect(body).toHaveValue(text);
    expect(await read()).toEqual(initial);
    await save.click();
    await ready(page);
    const edited = await read();
    expect(edited.content).toBe(
      content.replace('首日安排，确认场地', '首日安排，确认场地（草稿）'),
    );
    await page.getByTestId('comment-send').click();
    await expect(thread(page)).toHaveCount(1);
    await expect(thread(page)).toContainText(text);
    expect(await read()).toEqual(edited);
  } finally {
    await setSave(autoSave);
  }
});

test('an intervening reply must be reviewed even between polls, keeping the unsent draft and a single notification', async ({
  page,
  browser,
}) => {
  const { initial, path, read } = await documentFixture(page);
  const writer = await createMember(page, browser, 'editor');
  const peer = writer.member;
  let release!: () => void;
  const hold = new Promise<void>((done) => {
    release = done;
  });
  try {
    const body = await compose(page);
    await body.fill('确认地点了吗？');
    await page.getByTestId('comment-send').click();
    await expect(thread(page)).toHaveCount(1);
    const id = (await thread(page).getAttribute('data-thread-id'))!;
    const endpoint = '**/api/pages/' + initial.id + '/comments/' + id + '/replies';
    await peer.goto(path);
    await ready(peer);
    await peer.getByTestId('comment-trigger').click();
    await thread(peer).getByTestId('comment-reply').click();
    await peer.getByTestId('comment-body').fill('刚改到一楼。');
    await thread(page).getByTestId('comment-reply').click();
    await body.fill('我会去二楼。');
    await page.route(
      endpoint,
      async (route) => {
        await hold;
        await route.continue();
      },
      { times: 1 },
    );
    const sent = page.waitForRequest(endpoint);
    const conflict = page.waitForResponse(endpoint);
    await page.getByTestId('comment-send').click();
    expect((await sent).postDataJSON().revision).toBe(1);
    await peer.getByTestId('comment-send').click();
    await expect(thread(peer)).toContainText('刚改到一楼。');
    release();
    expect((await conflict).status()).toBe(409);
    await expect(page.getByTestId('comment-review')).toBeVisible();
    await expect(body).toHaveValue('我会去二楼。');
    await expect(thread(page)).toContainText('刚改到一楼。');
    await expect(page.getByTestId('comment-send')).toBeDisabled();
    expect(await notices(peer, id)).toEqual([]);
    await page.getByTestId('comment-review').click();
    await body.fill('收到，我去一楼。');
    await page.getByTestId('comment-send').click();
    await expect(thread(page).getByTestId('comment-message')).toHaveCount(3);
    await expect(thread(page)).toContainText('收到，我去一楼。');
    await expect(thread(page)).not.toContainText('我会去二楼。');
    expect(await notices(peer, id)).toEqual([['reply', false]]);
    expect(await read()).toEqual(initial);
  } finally {
    release();
    await writer.close();
  }
});
