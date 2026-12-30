import { randomUUID } from 'node:crypto';
import { type Page, expect, test } from '@playwright/test';
import { browserFetch, createPage, expectOk, pageByPathUrl } from '../helpers/api';
import { loginEditor, openLineMenu, placeCaret } from '../helpers/visualEditor';
import { toAppPath } from '../pages/appPath';

test.skip(
  process.env.E2E_INLINE_EDITING !== '1' || process.env.E2E_COLLABORATION !== '1',
  'Direct editing required',
);

async function fixture(page: Page, content = 'Introduction\n\nAfter') {
  await loginEditor(page);
  const slug = 'diagram-' + randomUUID();
  await createPage(page, { slug, title: slug, content });
  const url = toAppPath('/' + slug);
  const read = async () =>
    expectOk(
      await browserFetch<{ id: string; version: string; content: string }>(
        page,
        pageByPathUrl(slug),
      ),
      'read',
    );
  const { id, version } = await read();
  const body = async () =>
    expectOk(
      await browserFetch<{ page: { content: string } }>(
        page,
        '/api/pages/' + id + '/collaboration',
      ),
      'exact',
    ).page.content;
  await page.goto(url);
  const doc = page.locator('article .live-editor');
  await expect(doc).toHaveAttribute('contenteditable', 'true');
  const block = doc.locator('[data-protected-kind="mermaid"]');
  const dialog = page.getByTestId('diagram-dialog');
  const source = dialog.getByTestId('diagram-code');
  const apply = dialog.getByTestId('structured-apply');
  const preview = dialog.getByTestId('diagram-preview');
  async function insert() {
    await (
      await openLineMenu(page, doc.locator(':scope > p').first())
    )
      .getByTestId('live-insert-mermaid')
      .click();
    await expect(dialog).toBeVisible();
  }
  const edit = async () => {
    await block.last().hover();
    await block.last().getByTestId('live-edit-structured').click();
    await expect(dialog).toBeVisible();
  };
  return { url, doc, read, body, version, block, dialog, source, apply, preview, insert, edit };
}

test('five search commands support localized labels, live samples and cancellation at 320px', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 620 });
  const { doc, read, version, dialog, apply, preview } = await fixture(page, '# Workshop');
  for (const action of ['equation', 'mermaid', 'mindmap', 'flowchart', 'plantuml']) {
    await placeCaret(doc.locator(':scope > p').first());
    await page.keyboard.insertText('/' + action);
    const query = page.getByTestId('live-slash-query');
    await expect(query).toBeFocused();
    const first = page.getByRole('option').first();
    await expect(first).toHaveAttribute('id', new RegExp('-' + action + '$'));
    const label = (await first.innerText()).split('/')[0].trim();
    await query.fill(label);
    await expect(first).toHaveAttribute('id', new RegExp('-' + action + '$'));
    await page.keyboard.press('Enter');
    const current = action === 'equation' ? page.getByTestId('equation-dialog') : dialog;
    await expect(current).toBeVisible();
    if (action !== 'equation') {
      await expect(apply).toBeEnabled({ timeout: 15000 });
      await expect(preview.locator('svg').first()).toBeVisible();
    }
    expect(await current.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await page.keyboard.press('Escape');
    await expect(doc).toBeFocused();
    expect((await read()).version).toBe(version);
  }
});

const chart = 'flowchart LR\n  A[Draft] --> B[Review]';
const fence = (code: string) => '```mermaid\n' + code + '\n```';
test('live preview recovers from invalid Mermaid, edits the current result and undoes deletion', async ({
  page,
}) => {
  const { doc, body, block, dialog, source, apply, preview, insert, edit } = await fixture(page);
  await insert();
  await source.fill(chart);
  await expect(preview.locator('svg').first()).toBeVisible({ timeout: 15000 });
  await source.fill('flowchart LR\nA --> |');
  await expect(apply).toBeDisabled();
  await expect(dialog.getByRole('alert')).toBeVisible();
  await expect(preview.locator('svg')).toHaveCount(0);
  expect(await body()).toBe('Introduction\n\nAfter');
  await source.fill(chart);
  await expect(apply).toBeEnabled();
  await apply.click();
  const before = 'Introduction\n\n' + fence(chart) + '\n\nAfter';
  await expect.poll(body).toBe(before);
  await expect(block.locator('.my-4 svg').first()).toBeVisible();
  await page.reload();
  await edit();
  await expect(source).toHaveValue(chart);
  await source.fill(chart + '\n B --> C[Publish]');
  await expect(apply).toBeDisabled();
  await expect(preview.locator('svg').first()).toContainText('Publish');
  await apply.click();
  const after = before.replace(chart, chart + '\n B --> C[Publish]');
  await expect.poll(body).toBe(after);
  await edit();
  await dialog.getByTestId('structured-delete').click();
  await dialog.getByTestId('structured-cancel').click();
  await expect(source).toHaveValue(chart + '\n B --> C[Publish]');
  await dialog.getByTestId('structured-delete').click();
  await dialog.getByTestId('structured-confirm-delete').click();
  await expect.poll(body).toBe('Introduction\n\nAfter');
  await placeCaret(doc.locator(':scope > p').last());
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(body).toBe(after);
  await page.reload();
  await expect(block.locator('.my-4 svg').first()).toContainText('Publish');
});

test('only the selected repeated Mermaid changes, preserving CRLF, tilde fences and neighbors', async ({
  page,
}) => {
  const old = '~~~mermaid\r\n' + chart.replace('\n', '\r\n') + '\r\n~~~';
  const original = ['First', old, 'Second', old, 'End'].join('\r\n\r\n');
  const { edit, block, body, source, apply } = await fixture(page, original);
  await expect(block).toHaveCount(2);
  await edit();
  await expect(source).toHaveValue(chart);
  await source.fill(chart.replace('Draft', 'Updated'));
  await apply.click();
  await expect
    .poll(body)
    .toBe(
      original.replace(
        'Draft] --> B[Review]\r\n~~~\r\n\r\nEnd',
        'Updated] --> B[Review]\r\n~~~\r\n\r\nEnd',
      ),
    );
  await page.reload();
  await expect(block.first().locator('.my-4 svg').first()).toContainText('Draft');
  await expect(block.last().locator('.my-4 svg').first()).toContainText('Updated');
});
test('a diagram dialog cannot overwrite a peer edit while the diagram preview is open', async ({
  page,
}) => {
  const { url, insert, source, apply, body, dialog, doc } = await fixture(page);
  const peer = await page.context().newPage();
  try {
    await peer.goto(url);
    const last = peer.locator('article .live-editor > p').last();
    await expect(last).toBeVisible();
    await insert();
    await source.fill(chart);
    await expect(apply).toBeEnabled({ timeout: 15000 });
    await placeCaret(last);
    await peer.keyboard.insertText(' changed');
    await expect(doc).toContainText('After changed');
    if (await dialog.isVisible()) {
      await apply.click();
      await expect(dialog.getByRole('alert')).toBeVisible();
      await page.keyboard.press('Escape');
    }
    await expect.poll(body).toBe('Introduction\n\nAfter changed');
  } finally {
    await peer.close();
  }
});
