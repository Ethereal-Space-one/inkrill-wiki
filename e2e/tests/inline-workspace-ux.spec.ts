import { randomUUID } from 'node:crypto';
import { type Page, expect, test } from '@playwright/test';
import { loginEditor } from '../helpers/visualEditor';
import { browserFetch, createPage, expectOk, pageByPathUrl } from '../helpers/api';
import { toAppPath } from '../pages/appPath';

test.skip(
  process.env.E2E_COLLABORATION !== '1' || process.env.E2E_INLINE_EDITING !== '1',
  'Enable inline editing',
);
async function open(page: Page, content = 'Tea') {
  await loginEditor(page);
  const slug = 'workspace-' + randomUUID();
  await createPage(page, { title: '工作周报', slug, content });
  await page.goto(toAppPath('/' + slug));
  const editor = page.locator('article .live-editor');
  await expect(editor).toHaveAttribute('contenteditable', 'true');
  await expect(page.getByTestId('live-status')).toHaveAttribute('data-status', 'saved');
  return { editor, slug };
}

test('page organization actions agree with the tree and title rename preserves an in-progress edit', async ({
  page,
}) => {
  const { editor, slug } = await open(page);
  const menu = page.getByTestId('toolbar-overflow-button');
  await menu.click();
  const order = await page
    .getByRole('menuitem')
    .evaluateAll((els) => els.map((el) => el.dataset.testid));
  const i = order.indexOf('rename-page-menu-item');
  expect(i).toBeGreaterThan(0);
  expect(order.slice(i, i + 3)).toEqual([
    'rename-page-menu-item',
    'copy-page-menu-item',
    'move-page-menu-item',
  ]);
  await expect(page.locator('.page-menu-keys').first()).toBeVisible();
  await page.getByTestId('move-page-menu-item').click();
  await expect(page.getByTestId('move-page-preview')).toContainText(slug);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await editor.locator('p').click();
  await page.keyboard.press('End');
  await page.keyboard.insertText(' leaves');
  await page.getByTestId('document-info').click();
  await page.getByTestId('document-rename').click();
  const name = page.getByTestId('edit-page-metadata-dialog-title-input');
  await expect(name).toHaveValue('工作周报');
  await name.fill('Tea tasting');
  await page.getByTestId('edit-page-metadata-dialog-address-toggle').click();
  await page.getByTestId('edit-page-metadata-dialog-slug-input').fill(slug);
  await page.getByTestId('edit-page-metadata-dialog-button-confirm').click();
  await expect(page.getByTestId('document-info')).toContainText('Tea tasting');
  const read = async () =>
    expectOk(
      await browserFetch<{ title: string; content: string }>(page, toAppPath(pageByPathUrl(slug))),
      'renamed',
    );
  await expect.poll(read).toMatchObject({ title: 'Tea tasting', content: 'Tea leaves' });
  await expect(editor).toHaveAttribute('contenteditable', 'true');
  await editor.locator('p').click();
  await page.keyboard.press('End');
  await page.keyboard.insertText('!');
  await expect.poll(read).toMatchObject({ title: 'Tea tasting', content: 'Tea leaves!' });
});

test.describe('touch workspace', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 720 } });
  for (const width of [320, 390])
    test('locate and return without shifting any controls at ' + width, async ({ page }) => {
      await page.setViewportSize({ width, height: 550 });
      await open(page, Array.from({ length: 48 }, (_, i) => '工作安排 ' + (i + 1)).join('\n\n'));
      const peer = await page.context().newPage();
      try {
        await peer.goto(page.url());
        await peer.locator('article .live-editor p').last().tap();
        const scroller = page.locator('#scroll-container');
        const members = page.getByTestId('live-members');
        await expect(members).toBeVisible();
        await expect(members.locator('svg').first()).toBeVisible();
        const geometry = () =>
          page
            .locator('.page-viewer__subheader-inner, .inline-participants, .inline-command-trigger')
            .evaluateAll((els) =>
              els.map((el) => {
                const { x, y, width, height } = el.getBoundingClientRect();
                return { x, y, width, height };
              }),
            );
        const before = await geometry();
        expect(before[0].height).toBeLessThan(52);
        expect(before[1].width).toBeGreaterThanOrEqual(40);
        const y = await scroller.evaluate((el) => (el.scrollTop = 420));
        await members.tap();
        await page.locator('[data-testid="live-person"]:not([data-disabled])').first().tap();
        const back = page.getByTestId('live-back');
        await expect(back).toBeInViewport({ ratio: 1 });
        await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBeGreaterThan(y + 250);
        await expect.poll(geometry).toEqual(before);
        await back.tap();
        await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBe(y);
        await expect(back).toBeHidden();
      } finally {
        await peer.close();
      }
    });

  test('touch menu separates destructive actions and adapts to keyboard navigation', async ({
    page,
  }) => {
    await open(page);
    await page.setViewportSize({ width: 320, height: 310 });
    await page.getByTestId('toolbar-overflow-button').tap();
    const menu = page.getByRole('menu');
    await expect(menu).toBeInViewport({ ratio: 0.99 });
    const keys = menu.locator('.page-menu-keys').first();
    await expect(keys).toBeHidden();
    await page.keyboard.press('End');
    await expect(keys).toBeVisible();
    const remove = page.getByTestId('delete-page-menu-item');
    await expect(remove).toBeInViewport({ ratio: 0.98 });
    expect(await remove.evaluate((el) => el.previousElementSibling?.getAttribute('role'))).toBe(
      'separator',
    );
  });

  test('compact keyboard tools stay visible and dismiss without losing content', async ({
    page,
  }) => {
    const { editor } = await open(page);
    await editor.locator('p').tap();
    await page.setViewportSize({ width: 390, height: 310 });
    const insert = page.getByTestId('visual-line-handle');
    await expect(insert).toBeInViewport({ ratio: 1 });
    await expect(page.locator('.knowledge-search').first()).toBeHidden();
    expect((await page.locator('#scroll-container').boundingBox())!.y).toBeLessThan(52);
    await expect(page.getByTestId('live-selection-toolbar')).toBeHidden();
    await insert.tap();
    const menu = page.getByTestId('visual-line-menu');
    await expect(menu).toBeInViewport({ ratio: 0.99 });
    await expect(menu.getByTestId('live-command-bold')).toBeEnabled();
    await expect(menu.getByTestId('visual-line-insert-link')).toBeEnabled();
    await menu.getByTestId('visual-line-format-bulletList').tap();
    await expect(editor.locator('ul li')).toContainText('Tea');
    await page.locator('.inline-dismiss-keyboard').tap();
    await expect(menu).toBeHidden();
    await expect(page.locator('.knowledge-search').first()).toBeVisible();
    await expect(editor.locator('ul li')).toContainText('Tea');
  });
});
