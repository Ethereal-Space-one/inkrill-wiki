import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type Page, test as base, expect } from '@playwright/test';
import { browserFetch, createPage, expectOk, pageByPathUrl } from '../helpers/api';
import { loginEditor } from '../helpers/visualEditor';
import LoginPage from '../pages/LoginPage';
import { toAppPath } from '../pages/appPath';

type Edits = { first?: string; second?: string; tickets?: string; books?: string };

function sheet({
  first = '印制入场券',
  second = '准备书籍',
  tickets = '12',
  books = '20',
}: Edits = {}) {
  return {
    kind: 'smartsheet',
    version: 1,
    id: 'club',
    title: '读书会筹备',
    fields: [
      { id: 'name', name: '事项', type: 'text', options: [] },
      { id: 'stage', name: '阶段', type: 'select', options: ['准备', '已完成'] },
      { id: 'due', name: '时间', type: 'date', options: [] },
      { id: 'count', name: '份数', type: 'number', options: [] },
      { id: 'done', name: '完成', type: 'checkbox', options: [] },
    ],
    rows: [
      {
        id: 'first',
        cells: { name: first, stage: '准备', due: '2027-01-05', count: tickets, done: 'false' },
      },
      {
        id: 'second',
        cells: { name: second, stage: '准备', due: '2027-01-06', count: books, done: 'false' },
      },
    ],
    views: [{ id: 'grid', name: '清单', kind: 'grid', groupBy: '', filters: [], sorts: [] }],
    defaultView: 'grid',
  };
}
const markdown = (edits: Edits = {}) =>
  ['活动计划', '```inkrill-smartsheet\n' + JSON.stringify(sheet(edits)) + '\n```', '附注'].join(
    '\n\n',
  );
const table = (p: Page) => p.locator('article .live-editor').getByTestId('smart-sheet');
const dialog = (p: Page) => p.getByTestId('sheet-dialog');
const cell = (p: Page, row: number, column: number) =>
  dialog(p).getByTestId('sheet-row').nth(row).getByTestId('sheet-cell').nth(column);
const ready = (p: Page) =>
  expect(p.getByTestId('live-status')).toHaveAttribute('data-status', 'saved', { timeout: 15000 });

async function preview(p: Page, edits: Edits) {
  const rows = table(p).getByTestId('smart-row');
  await expect(rows).toHaveCount(2);
  for (const [index, row] of sheet(edits).rows.entries()) {
    const cells = rows.nth(index).locator('td');
    await expect(cells.first()).toHaveText(row.cells.name);
    await expect(cells.nth(3)).toHaveText(row.cells.count);
  }
}

async function open(p: Page) {
  await table(p).getByTestId('live-edit-structured').click();
  await expect(dialog(p)).toBeVisible();
}

async function submit(p: Page, button = 'sheet-save') {
  await p.getByTestId(button).click();
  await expect(dialog(p)).toBeHidden();
  await p.keyboard.press('ControlOrMeta+s');
}

async function shot(page: Page, name: string) {
  if (process.env.SHEET_SHOTS)
    await page.screenshot({
      path: join(process.env.SHEET_SHOTS, name + '.png'),
      animations: 'disabled',
    });
}

type Room = {
  peer: Page;
  revokeEditing: () => Promise<void>;
  read: () => Promise<string>;
  publish: (edits: Edits) => Promise<void>;
  converged: (edits: Edits) => Promise<void>;
};

const test = base.extend<{ room: Room }>({
  room: async ({ page, browser }, use) => {
    await loginEditor(page);
    const slug = 'sheet-merge-' + randomUUID();
    await createPage(page, { slug, title: '读书会筹备', content: markdown() });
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
        body: { username, password, email: username + '@example.org', role: 'editor' },
      }),
      'create editor',
    );
    const peer = await browser.newPage();
    try {
      await new LoginPage(peer).loginViaApi(username, password);
      for (const p of [page, peer]) {
        await p.goto(toAppPath('/' + slug));
        await ready(p);
        await preview(p, {});
      }
      await expect(page.getByTestId('live-member')).toHaveCount(2);
      for (const p of [page, peer]) await open(p);
      const converged = async (edits: Edits) => {
        await expect.poll(read, { timeout: 12000 }).toBe(markdown(edits));
        for (const p of [page, peer]) {
          await preview(p, edits);
          await ready(p);
        }
      };
      const publish = async (edits: Edits) => {
        await submit(peer);
        // The document behind the still-open dialog must already show the remote revision.
        await converged(edits);
        await expect(dialog(page)).toBeVisible();
      };
      const revokeEditing = async () => {
        expectOk(
          await browserFetch(page, users + '/' + id, {
            method: 'PUT',
            body: { username, email: username + '@example.org', role: 'viewer' },
          }),
          'revoke editing while the sheet dialog is open',
        );
        await expect(peer.getByTestId('live-status')).toHaveAttribute('data-status', 'viewer', {
          timeout: 15000,
        });
      };
      await use({ peer, revokeEditing, read, publish, converged });
    } finally {
      await peer.close();
      await browserFetch(page, users + '/' + id, { method: 'DELETE' });
    }
  },
});

test.skip(
  process.env.E2E_INLINE_EDITING !== '1' || process.env.E2E_COLLABORATION !== '1',
  'Enable inline editing and collaboration',
);

test('combines different cells of one row while both editors have the sheet open', async ({
  page,
  room,
}) => {
  await cell(page, 0, 0).fill('印制纪念票');
  await cell(room.peer, 0, 3).fill('48');
  await room.publish({ tickets: '48' });
  await expect(cell(page, 0, 0)).toHaveValue('印制纪念票');
  await submit(page);
  const expected = { first: '印制纪念票', tickets: '48' };
  await room.converged(expected);
  await page.reload();
  await room.converged(expected);
});

test('requires a decision per competing cell and preserves independent cells from both editors', async ({
  page,
  room,
}) => {
  const { peer } = room;
  await cell(page, 0, 0).fill('彩色入场券');
  await cell(page, 1, 0).fill('采购书籍');
  await cell(page, 0, 3).fill('36');
  await cell(peer, 0, 0).fill('黑白入场券');
  await cell(peer, 1, 0).fill('借阅书籍');
  await cell(peer, 1, 3).fill('52');
  const remote = { first: '黑白入场券', second: '借阅书籍', books: '52' };
  await room.publish(remote);
  await page.getByTestId('sheet-save').click();
  await expect(page.getByTestId('sheet-conflicts')).toBeVisible();
  const conflicts = page.getByTestId('sheet-conflict');
  await expect(conflicts).toHaveCount(2);
  const confirm = page.getByTestId('sheet-confirm-merge');
  await expect(confirm).toBeDisabled();
  const ticket = conflicts.filter({ hasText: '彩色入场券' });
  await expect(ticket).toContainText('黑白入场券');
  await ticket.getByTestId('sheet-choose-local').click();
  await expect(confirm).toBeDisabled();
  await shot(page, 'sheet-conflicts');
  await conflicts.filter({ hasText: '借阅书籍' }).getByTestId('sheet-choose-remote').click();
  expect(await room.read()).toBe(markdown(remote));
  await submit(page, 'sheet-confirm-merge');
  await room.converged({ ...remote, first: '彩色入场券', tickets: '36' });
});

test('invalidates a pending choice when the peer publishes a newer cell', async ({
  page,
  room,
}) => {
  const { peer } = room;
  await cell(page, 0, 0).fill('纪念票');
  await cell(page, 0, 3).fill('28');
  await cell(peer, 0, 0).fill('纸质票');
  await room.publish({ first: '纸质票' });
  await page.getByTestId('sheet-save').click();
  await page.getByTestId('sheet-choose-local').click();
  const confirm = page.getByTestId('sheet-confirm-merge');
  await expect(confirm).toBeEnabled();
  await open(peer);
  await cell(peer, 0, 0).fill('电子票');
  await cell(peer, 1, 3).fill('40');
  const latest = { first: '电子票', books: '40' };
  await room.publish(latest);
  await confirm.click();
  await expect(page.getByTestId('sheet-changed')).toBeVisible();
  await expect(page.getByTestId('sheet-conflict')).toContainText('电子票');
  await expect(confirm).toBeDisabled();
  expect(await room.read()).toBe(markdown(latest));
  await page.getByTestId('sheet-choose-remote').click();
  await submit(page, 'sheet-confirm-merge');
  await room.converged({ ...latest, tickets: '28' });
});

test('does not delete a sheet changed after the removal prompt opened', async ({ page, room }) => {
  await page.getByTestId('sheet-remove').click();
  await expect(page.getByTestId('sheet-confirm-remove')).toBeVisible();
  await cell(room.peer, 1, 3).fill('38');
  await room.publish({ books: '38' });
  await page.getByTestId('sheet-confirm-remove').click();
  await expect(page.getByTestId('sheet-stale')).toBeVisible();
  await expect(page.getByTestId('sheet-save')).toBeDisabled();
  await page.getByTestId('sheet-cancel').click();
  await expect(dialog(page)).toBeHidden();
  await room.converged({ books: '38' });
});

test('does not resurrect a remotely deleted sheet and lets the editor download the unsent draft', async ({
  page,
  room,
}) => {
  const { peer } = room;
  await cell(page, 0, 0).fill('保留纪念票');
  await peer.getByTestId('sheet-remove').click();
  await submit(peer, 'sheet-confirm-remove');
  await expect(table(page)).toHaveCount(0);
  await ready(peer);
  const after = await room.read();
  expect(after.trim().split(/\n+/)).toEqual(['活动计划', '附注']);
  await page.getByTestId('sheet-save').click();
  await expect(page.getByTestId('sheet-stale')).toBeVisible();
  await shot(page, 'sheet-stale');
  const waiting = page.waitForEvent('download');
  await page.getByTestId('sheet-draft').click();
  const file = await waiting;
  expect(JSON.parse(await readFile(await file.path(), 'utf8'))).toEqual(
    sheet({ first: '保留纪念票' }),
  );
  await page.getByTestId('sheet-cancel').click();
  await page.getByTestId('sheet-confirm-discard').click();
  await expect(dialog(page)).toBeHidden();
  await ready(page);
  expect(await room.read()).toBe(after);
});

test('exports unfinished numeric input as a draft without publishing after editing is revoked', async ({
  room,
}) => {
  const { peer } = room;
  const writes: string[] = [];
  peer.on('request', (request) => {
    if (request.method() === 'PUT' && new URL(request.url()).pathname.endsWith('/collaboration'))
      writes.push(request.url());
  });
  const edits = { first: '活动纪念票', books: '12.' };
  await cell(peer, 0, 0).fill(edits.first);
  await cell(peer, 1, 3).fill(edits.books);
  await expect(cell(peer, 1, 3)).toHaveAttribute('aria-invalid', 'true');
  await expect(peer.getByTestId('sheet-save')).toBeDisabled();
  await room.revokeEditing();
  await expect(peer.getByTestId('sheet-stale')).toBeVisible();
  await expect(peer.getByTestId('sheet-save')).toBeDisabled();
  await expect(peer.getByTestId('sheet-remove')).toHaveCount(0);
  await expect(peer.getByTestId('sheet-draft')).toBeEnabled();
  await shot(peer, 'sheet-draft-revoked');
  const waiting = peer.waitForEvent('download');
  await peer.getByTestId('sheet-draft').click();
  const file = await waiting;
  expect(JSON.parse(await readFile(await file.path(), 'utf8'))).toEqual({
    draft: true,
    sheet: sheet(edits),
  });
  await peer.getByTestId('sheet-cancel').click();
  await peer.getByTestId('sheet-confirm-discard').click();
  await expect(dialog(peer)).toBeHidden();
  await expect(peer.locator('article [contenteditable=true]')).toHaveCount(0);
  await expect(peer.getByTestId('smart-sheet').getByTestId('live-edit-structured')).toHaveCount(0);
  expect(await room.read()).toBe(markdown());
  expect(writes).toEqual([]);
});

test('handles simultaneous document saves without silently choosing a competing cell', async ({
  page,
  room,
}) => {
  const { peer } = room;
  await cell(page, 0, 0).fill('彩印');
  await cell(page, 0, 3).fill('30');
  await cell(peer, 0, 0).fill('单色');
  await cell(peer, 1, 3).fill('45');
  const remote = { first: '单色', books: '45' };

  // Hold one actual save until the other editor commits against the same base.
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
    await submit(page);
    await expect.poll(() => pending).toBe(true);
    await submit(peer);
    await expect.poll(room.read).toBe(markdown(remote));
  } finally {
    release();
  }
  await expect(page.getByTestId('live-status')).toHaveAttribute('data-status', 'conflict');
  const apply = page.getByTestId('live-apply');
  await expect(apply).toBeDisabled();
  expect(await room.read()).toBe(markdown(remote));
  await page.getByTestId('live-local-0').check();
  await apply.click();
  await room.converged({ ...remote, first: '彩印', tickets: '30' });
});

test('compares both complete sheets before choosing between deleting a row and editing it', async ({
  page,
  room,
}) => {
  await dialog(page).getByTestId('sheet-remove-row').first().click();
  await dialog(page).getByTestId('sheet-confirm').click();
  await cell(room.peer, 0, 0).fill('补印入场券');
  const change = { first: '补印入场券' };
  await room.publish(change);
  await dialog(page).getByTestId('sheet-save').click();
  const compare = dialog(page).getByTestId('smart-sheet');
  await expect(compare).toHaveCount(2);
  await expect(compare.first()).not.toContainText('入场券');
  await expect(compare.last()).toContainText('补印入场券');
  await expect(dialog(page).getByTestId('sheet-confirm-merge')).toBeDisabled();
  await dialog(page).getByTestId('sheet-choose-remote').click();
  await shot(page, 'sheet-structure');
  await submit(page, 'sheet-confirm-merge');
  await room.converged(change);
});
