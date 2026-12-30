import { randomUUID } from 'node:crypto';
import { type Page, expect, test } from '@playwright/test';
import { browserFetch, createPage, expectOk, pageByPathUrl } from '../helpers/api';
import { loginEditor, openLineMenu, placeCaret } from '../helpers/visualEditor';
import { toAppPath } from '../pages/appPath';
import LoginPage from '../pages/LoginPage';

test.skip(
  process.env.E2E_INLINE_EDITING !== '1' || process.env.E2E_COLLABORATION !== '1',
  'Enable inline editing and collaboration',
);

const original = '开场\n\n议题\n\n尾声';
const code = [
  '@startuml',
  'title 阅览',
  'actor "读者" as U',
  'participant "墨溪" as M',
  'database 资料库',
  'U -> M : 找书',
  'M -> 资料库 : 检索',
  '资料库 --> M : 清单',
  'M -> M : 整理',
  'U <-- M : 推荐',
  '@enduml',
].join('\n');
const invalid = '@startuml\n!includeurl https://example.invalid/never-read.puml\n@enduml';
const fence = (text: string) => ['```plantuml', text, '```'].join('\n');
const article = (text: string) => original.replace('议题', () => '议题\n\n' + fence(text));

async function localOnly(page: Page) {
  const origin = new URL(page.url()).origin;
  const external: string[] = [];
  await page.route(/^https?:\/\//, (route) => {
    const url = new URL(route.request().url());
    if (url.origin === origin) return route.continue();
    external.push(url.origin);
    return route.abort();
  });
  return external;
}

async function fixture(page: Page, content = original) {
  await loginEditor(page);
  const external = await localOnly(page);
  const slug = 'plantuml-' + randomUUID();
  await createPage(page, { title: '讨论', slug, content });
  await page.goto(toAppPath('/' + slug));
  const doc = page.locator('article .live-editor');
  const ready = async () => {
    await expect(doc).toHaveAttribute('contenteditable', 'true');
    await expect(page.getByTestId('live-status')).toHaveAttribute('data-status', 'saved');
  };
  await ready();
  const read = async () =>
    expectOk(await browserFetch<{ content: string }>(page, toAppPath(pageByPathUrl(slug))), 'read')
      .content;
  const save = async (expected: string) => {
    await page.keyboard.press('ControlOrMeta+s');
    await expect.poll(read).toBe(expected);
    await ready();
  };
  const dialog = page.getByTestId('diagram-dialog');
  const source = dialog.getByTestId('diagram-code');
  const apply = dialog.getByTestId('structured-apply');
  const sequence = doc.getByTestId('plantuml-sequence');
  const edit = async () => {
    await sequence.hover();
    await doc.getByTestId('live-edit-structured').click();
    await expect(dialog).toBeVisible();
  };
  return { doc, external, ready, read, save, dialog, source, apply, edit, sequence };
}

test('offline sequence validation, aliases and messages survive creation, editing, undo and removal', async ({
  page,
}) => {
  const { doc, external, ready, read, save, dialog, source, apply, edit, sequence } =
    await fixture(page);
  await placeCaret(doc.locator(':scope > p').first());
  const menu = await openLineMenu(page, doc.locator(':scope > p').nth(1));
  await menu.getByTestId('live-insert-plantuml').click();
  const preview = dialog.getByTestId('diagram-preview');
  await expect(preview.getByTestId('plantuml-sequence')).toBeVisible();
  await source.fill(invalid);
  await expect(preview.getByRole('alert')).toContainText('2');
  await expect(apply).toBeDisabled();
  await source.fill('@startuml\nA ->\n@enduml');
  await expect(preview.getByRole('alert')).toBeVisible();
  await expect(apply).toBeDisabled();
  expect(await read()).toBe(original);
  await source.fill(code);
  await expect(preview.getByText('资料库', { exact: true })).toBeVisible();
  await apply.click();
  await save(article(code));
  await expect(sequence.getByText('推荐', { exact: true })).toBeVisible();
  await page.reload();
  await ready();
  await edit();
  await expect(source).toHaveValue(code);
  const updated = code.replace('推荐', '推荐书目');
  await source.fill(updated);
  await apply.click();
  await save(article(updated));
  await expect(sequence.getByText('推荐书目', { exact: true })).toBeVisible();
  await placeCaret(doc.locator(':scope > p').last());
  await page.keyboard.press('ControlOrMeta+z');
  await save(article(code));
  await edit();
  await dialog.getByTestId('structured-delete').click();
  expect(await read()).toBe(article(code));
  await dialog.getByTestId('structured-confirm-delete').click();
  await save(original);
  expect(external).toEqual([]);
});

test('existing unsupported PlantUML retains all source and can be repaired or cancelled locally', async ({
  page,
}) => {
  const { doc, external, read, save, source, dialog, apply, sequence } = await fixture(
    page,
    article(invalid),
  );
  const fallback = doc.getByTestId('plantuml-source');
  await expect(fallback).toHaveText(invalid);
  await expect(doc.getByRole('alert')).toBeVisible();
  const open = async () => {
    await fallback.hover();
    await doc.getByTestId('live-edit-structured').click();
    await expect(source).toHaveValue(invalid);
    await expect(apply).toBeDisabled();
    await source.fill(code);
  };
  await open();
  await dialog.getByTestId('structured-cancel').click();
  expect(await read()).toBe(article(invalid));
  await open();
  await apply.click();
  await save(article(code));
  await expect(sequence).toBeVisible();
  expect(external).toEqual([]);
});

test('a narrow reader sees a local diagram and rejected source without edit controls or outbound requests', async ({
  page,
  browser,
}) => {
  const content = [fence(code), fence(invalid)].join('\n\n');
  const { external, read } = await fixture(page, content);
  const username = 'reader' + randomUUID().slice(0, 8);
  const password = 'Viewer-' + randomUUID();
  const users = toAppPath('/api/users');
  const { id } = expectOk(
    await browserFetch<{ id: string }>(page, users, {
      method: 'POST',
      body: { username, password, role: 'viewer', email: username + '@example.org' },
    }),
    'new viewer',
  );
  const reader = await browser.newPage({ viewport: { width: 320, height: 700 } });
  try {
    await new LoginPage(reader).loginViaApi(username, password);
    const outgoing = await localOnly(reader);
    await reader.goto(page.url());
    await expect(reader.getByTestId('live-status')).toHaveAttribute('data-status', 'viewer');
    await expect(reader.getByTestId('live-edit-structured')).toHaveCount(0);
    await expect(reader.getByTestId('plantuml-sequence')).toBeVisible();
    await expect(reader.getByTestId('plantuml-source')).toHaveText(invalid);
    expect(
      await reader.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    expect(outgoing).toEqual([]);
    expect(external).toEqual([]);
    expect(await read()).toBe(content);
  } finally {
    await reader.close();
    expectOk(await browserFetch(page, users + '/' + id, { method: 'DELETE' }), 'remove viewer');
  }
});
