import { randomUUID } from 'node:crypto';
import { type Page, expect, test } from '@playwright/test';
import { browserFetch, createPage, expectOk, pageByPathUrl } from '../helpers/api';
import { loginEditor, openLineMenu, placeCaret } from '../helpers/visualEditor';
import { toAppPath } from '../pages/appPath';

test.skip(
  process.env.E2E_INLINE_EDITING !== '1' || process.env.E2E_COLLABORATION !== '1',
  'Enable inline editing and collaboration',
);

const original = '上段\n\n本周';
const formatted = (suffix: string) => original + suffix;
async function fixture(page: Page) {
  await loginEditor(page);
  const slug = 'token-' + randomUUID();
  await createPage(page, { title: '本周安排', slug, content: original });
  await page.goto(toAppPath('/' + slug));
  const doc = page.locator('article .live-editor');
  const first = doc.locator('p').first();
  const last = doc.locator('p').last();
  const ready = async () => {
    await expect(doc).toHaveAttribute('contenteditable', 'true');
    await expect(page.getByTestId('live-status')).toHaveAttribute('data-status', 'saved');
  };
  await ready();
  const read = async () =>
    expectOk(await browserFetch<{ content: string }>(page, pageByPathUrl(slug)), 'read').content;
  const save = async (content: string) => {
    await expect(doc).toBeFocused();
    await page.keyboard.press('ControlOrMeta+s');
    await expect.poll(read).toBe(content);
    await ready();
  };
  const reload = async () => {
    await page.reload();
    await ready();
  };
  const modal = page.getByTestId('live-token-dialog');
  const open = async (kind: string) => {
    await placeCaret(first);
    const menu = await openLineMenu(page, last);
    await menu.getByTestId('live-insert-' + kind).click();
    await expect(modal).toHaveAttribute('data-kind', kind);
  };
  const press = async (action: string) => {
    await modal.getByTestId('live-token-' + action).click();
    await expect(modal).toBeHidden();
    await expect(doc).toBeFocused();
  };
  const undo = async (content: string) => {
    await page.keyboard.press('ControlOrMeta+z');
    await save(content);
  };
  const redo = async (content: string) => {
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await save(content);
  };
  return { doc, read, save, open, press, undo, redo, modal, reload, last };
}

test('line emoji picker cancels, inserts a complete emoji in the intended paragraph and supports deletion', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const { open, read, save, press, undo, redo, modal, reload, last } = await fixture(page);
  await open('emoji');
  await expect(modal.locator('[data-testid^="live-token-emoji-"]')).toHaveCount(30);
  await press('cancel');
  expect(await read()).toBe(original);
  await open('emoji');
  await press('emoji-0');
  await save(formatted('😀'));
  await undo(original);
  await redo(formatted('😀'));
  await reload();
  await expect(last).toHaveText('本周😀');
  await placeCaret(last);
  await page.keyboard.press('Backspace');
  await save(original);
});

for (const kind of ['date', 'status'] as const) {
  test(
    'line ' + kind + ' can be inserted, previewed, changed and converted to plain text',
    async ({ page }) => {
      const { open, read, save, press, undo, redo, modal, reload, last } = await fixture(page);
      const date = kind === 'date';
      const first = date ? '2028-02-29' : '待审';
      const second = date ? '2028-03-01' : '批准';
      const markup = (text: string) =>
        formatted(
          '[' +
            text +
            '](#inkrill-' +
            kind +
            '-' +
            (date ? text : text === first ? 'blue' : 'green') +
            ')',
        );
      const badge = '[data-inkrill-token="' + kind + '"]';
      const chip = last.locator(badge);
      const input = modal.getByTestId('live-token-' + (date ? 'date' : 'label'));
      await open(kind);
      await input.fill(first);
      await page.keyboard.press('Escape');
      await expect(modal).toBeHidden();
      expect(await read()).toBe(original);
      await open(kind);
      if (!date) await modal.getByTestId('live-token-preset-doing').click();
      await input.fill(first);
      await press('apply');
      await save(markup(first));
      await undo(original);
      await redo(markup(first));
      await reload();
      await expect(chip).toHaveText(first);
      await page.getByTestId('toolbar-overflow-button').click();
      await page.getByTestId('live-preview-menu-item').click();
      const preview = page.getByTestId('live-preview');
      await expect(preview.locator(badge)).toHaveText(first);
      await expect(preview.locator('a[href^="#inkrill-"]')).toHaveCount(0);
      await page.keyboard.press('Escape');
      await expect(preview).toBeHidden();
      await chip.click();
      await expect(input).toHaveValue(first);
      await input.fill(second);
      await press('cancel');
      expect(await read()).toBe(markup(first));
      await chip.click();
      await expect(input).toHaveValue(first);
      if (!date) await modal.getByTestId('live-token-color-green').check();
      await input.fill(second);
      await press('apply');
      await save(markup(second));
      await undo(markup(first));
      await redo(markup(second));
      await reload();
      await expect(chip).toHaveText(second);
      await chip.click();
      await press('remove');
      await expect(chip).toHaveCount(0);
      await save(formatted(second));
      await undo(markup(second));
      await expect(chip).toHaveText(second);
    },
  );
}

test('a peer edit invalidates the pending status without replacing the new text', async ({
  page,
}) => {
  const { open, read, last, modal } = await fixture(page);
  const peer = await page.context().newPage();
  try {
    await peer.goto(page.url());
    const peerDoc = peer.locator('article .live-editor');
    await expect(peerDoc).toHaveAttribute('contenteditable', 'true');
    await open('status');
    await modal.getByTestId('live-token-preset-done').click();
    const label = modal.getByTestId('live-token-label');
    await label.fill('待核对的本地标记');
    await placeCaret(peerDoc.locator('p').last());
    await peer.keyboard.insertText('共读');
    await peer.keyboard.press('ControlOrMeta+s');
    await expect(last).toHaveText('本周共读', { timeout: 12000 });
    await modal.getByTestId('live-token-apply').click();
    await expect(modal.getByRole('alert')).toBeVisible();
    await expect(label).toHaveValue('待核对的本地标记');
    await modal.getByTestId('live-token-cancel').click();
    await expect(modal).toBeHidden();
    expect(await read()).toBe(formatted('共读'));
    await expect(last.locator('[data-inkrill-token]')).toHaveCount(0);
  } finally {
    await peer.close();
  }
});
