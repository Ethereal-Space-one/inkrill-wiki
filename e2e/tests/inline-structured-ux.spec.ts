import { randomUUID } from 'node:crypto';
import { type Page, expect, test } from '@playwright/test';
import { browserFetch, createPage, expectOk, pageByPathUrl } from '../helpers/api';
import { loginEditor, openLineMenu, placeCaret } from '../helpers/visualEditor';
import { toAppPath } from '../pages/appPath';

test.skip(
  process.env.E2E_INLINE_EDITING !== '1' || process.env.E2E_COLLABORATION !== '1',
  'Enable inline editing and collaboration',
);

const original = '开场\n\n议题\n\n尾声';
async function open(page: Page, content = original) {
  await loginEditor(page);
  const slug = 'structured-' + randomUUID();
  await createPage(page, { slug, title: slug, content });
  await page.goto(toAppPath('/' + slug));
  const doc = page.locator('article .live-editor');
  const ready = async () => {
    await expect(doc).toHaveAttribute('contenteditable', 'true');
    await expect(page.getByTestId('live-status')).toHaveAttribute('data-status', 'saved');
  };
  await ready();
  const read = async () =>
    expectOk(await browserFetch<{ content: string }>(page, pageByPathUrl(slug)), 'read').content;
  const choose = async (kind: string) => {
    await placeCaret(doc.locator(':scope > p').first());
    const menu = await openLineMenu(page, doc.locator(':scope > p').nth(1));
    await menu.getByTestId('live-insert-' + kind).click();
    await expect(menu).toBeHidden();
  };
  const save = async (expected: string) => {
    await page.keyboard.press('ControlOrMeta+s');
    await expect.poll(read, { timeout: 12000 }).toBe(expected);
    await ready();
  };
  const reopen = async () => {
    await page.reload();
    await ready();
  };
  return { doc, read, save, reopen, choose };
}

test('line divider inserts below its paragraph, supports undo, redo and preview', async ({
  page,
}) => {
  const { doc, read, save, reopen, choose } = await open(page);
  await choose('divider');
  await expect(doc.locator('hr')).toHaveCount(1);
  await expect(doc.locator(':scope > p')).toHaveText(['开场', '议题', '尾声']);
  await expect.poll(read).toMatch(/^开场\n\n议题\n\n[-*]{3}\n\n尾声$/);
  const inserted = await read();
  await page.keyboard.press('ControlOrMeta+z');
  await save(original);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await save(inserted);
  await reopen();
  await expect(doc.locator('hr')).toHaveCount(1);
  await page.getByTestId('toolbar-overflow-button').click();
  await page.getByTestId('live-preview-menu-item').click();
  await expect(page.getByTestId('live-preview').locator('article hr')).toHaveCount(1);
});

for (const kind of ['callout', 'toggle'] as const) {
  test(
    kind + ' can be cancelled, created, edited, restored and removed from the correct line',
    async ({ page }) => {
      if (kind === 'toggle') await page.setViewportSize({ width: 320, height: 660 });
      const { doc, save, read, reopen, choose } = await open(page);
      const title = page.getByTestId('structured-title'),
        body = page.getByTestId('structured-body');
      const dialog = page.getByTestId('structured-dialog'),
        apply = page.getByTestId('structured-apply');
      await choose(kind);
      await expect(dialog).toBeVisible();
      await title.fill('取消测试');
      await body.fill('不要写入');
      await page.getByTestId('structured-cancel').click();
      await expect(dialog).toBeHidden();
      expect(await read()).toBe(original);
      await choose(kind);
      await title.fill('本周事项');
      await body.fill('确认**到货**');
      if (kind === 'callout') await page.getByTestId('structured-type').selectOption('warning');
      await apply.click();
      await expect(dialog).toBeHidden();
      const block = doc.locator('[data-protected-kind="special"]');
      const preview = block.getByTestId('live-block-preview');
      await expect(preview).toBeVisible();
      await expect(preview).toContainText('本周事项');
      if (kind === 'toggle') {
        await expect(preview.locator('summary')).toHaveText('本周事项');
        await expect(preview.locator('strong')).not.toBeVisible();
        await preview.locator('summary').click();
        await expect(preview.locator('strong')).toBeVisible();
      } else {
        await expect(preview.locator('.markdown-shoutout--warning')).toContainText('确认到货');
      }
      const source =
        kind === 'callout'
          ? ':::warning\n**本周事项**\n\n确认**到货**\n:::'
          : ':::collapsed 本周事项\n确认**到货**\n:::';
      const stored = original.replace('议题', '议题\n\n' + source);
      await save(stored);
      await placeCaret(doc.locator(':scope > p').last());
      await page.keyboard.press('ControlOrMeta+z');
      await save(original);
      await page.keyboard.press('ControlOrMeta+Shift+z');
      await save(stored);
      await reopen();
      await block.hover();
      await block.getByTestId('live-edit-structured').click();
      await expect(title).toHaveValue('本周事项');
      await expect(body).toHaveValue('确认**到货**');
      await body.fill('已完成');
      if (kind === 'toggle') await page.getByTestId('structured-expanded').check();
      else await page.getByTestId('structured-type').selectOption('success');
      await apply.click();
      const changed = stored
        .replace('确认**到货**', '已完成')
        .replace(':::warning', ':::success')
        .replace(':::collapsed', ':::collapsible');
      await expect(dialog).toBeHidden();
      await save(changed);
      await reopen();
      await expect(preview).toContainText('已完成');
      if (kind === 'toggle') await expect(preview.locator('details')).toHaveAttribute('open', '');
      else await expect(preview.locator('.markdown-shoutout--success')).toBeVisible();
      await block.hover();
      await block.getByTestId('live-edit-structured').click();
      await page.getByTestId('structured-delete').click();
      expect(await read()).toBe(changed);
      await page.getByTestId('structured-confirm-delete').click();
      await expect(block).toHaveCount(0);
      await save(original);
      await placeCaret(doc.locator(':scope > p').last());
      await page.keyboard.press('ControlOrMeta+z');
      await save(changed);
      await reopen();
      await expect(preview).toContainText('已完成');
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        page.viewportSize()!.width,
      );
    },
  );
}

test('a short viewport keeps block actions reachable and Enter cannot confirm removal', async ({
  page,
}) => {
  const { doc, choose, save } = await open(page);
  await choose('callout');
  const dialog = page.getByTestId('structured-dialog');
  await expect(dialog).toBeVisible();
  await page.setViewportSize({ width: 320, height: 310 });
  await expect
    .poll(() =>
      dialog.evaluate((node) => {
        const rect = node.getBoundingClientRect();
        return rect.top >= 0 && rect.bottom <= innerHeight && node.scrollWidth <= node.clientWidth;
      }),
    )
    .toBe(true);
  await dialog.getByTestId('structured-body').fill('继续');
  await dialog.getByTestId('structured-apply').click();
  await expect(dialog).toBeHidden();
  await save(original.replace('议题', '议题\n\n:::info\n继续\n:::'));
  const block = doc.locator('[data-protected-kind="special"]');
  await block.hover();
  await block.getByTestId('live-edit-structured').click();
  await dialog.getByTestId('structured-delete').click();
  await dialog.getByTestId('structured-title').press('Enter');
  await expect(dialog).toBeVisible();
  await expect(block).toHaveCount(1);
  await dialog.getByTestId('structured-confirm-delete').click();
  await expect(dialog).toBeHidden();
  await save(original);
});

test('a stale callout cannot overwrite a newer remote change', async ({ page }) => {
  const { doc, choose, read } = await open(page);
  const peer = await page.context().newPage();
  try {
    await peer.goto(page.url());
    await expect(peer.getByTestId('live-status')).toHaveAttribute('data-status', 'saved');
    await choose('callout');
    await page.getByTestId('structured-body').fill('未确认');
    await placeCaret(peer.locator('article .live-editor p').last());
    await peer.keyboard.insertText('已改');
    await peer.keyboard.press('ControlOrMeta+s');
    await expect(doc.locator('p').last()).toHaveText('尾声已改', { timeout: 12000 });
    const dialog = page.getByTestId('structured-dialog');
    if (await dialog.isVisible()) {
      await page.getByTestId('structured-apply').click();
      await expect(dialog.getByRole('alert')).toBeVisible();
      await page.keyboard.press('Escape');
    }
    await expect(dialog).toBeHidden();
    await expect(doc.locator('[data-protected-kind="special"]')).toHaveCount(0);
    expect(await read()).toBe(original + '已改');
  } finally {
    await peer.close();
  }
});
