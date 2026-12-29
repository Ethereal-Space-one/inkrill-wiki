import { randomUUID } from 'node:crypto';
import { type Page, expect, test } from '@playwright/test';
import { browserFetch, expectOk } from '../helpers/api';
import { loginEditor } from '../helpers/visualEditor';
import { toAppPath } from '../pages/appPath';

async function pages(page: Page, bodyQuery?: string) {
  await loginEditor(page);
  const stamp = randomUUID().replaceAll('-', '').slice(0, 10);
  const title = 'SOP ' + stamp;
  const phrase = 'review' + stamp;
  const root = 'warehouse-' + stamp;
  const other = 'finance-' + stamp;
  async function create(
    kind: 'section' | 'page',
    slug: string,
    title: string,
    parentId: string | null,
    content?: string,
  ) {
    const { id, version } = expectOk(
      await browserFetch<{ id: string; version: string }>(page, '/api/pages', {
        method: 'POST',
        body: { kind, slug, title, parentId },
      }),
      'create',
    );
    if (content)
      expectOk(
        await browserFetch(page, '/api/pages/' + id, {
          method: 'PUT',
          body: { version, title, slug, content, tags: [], properties: {} },
        }),
        'update',
      );
    return id;
  }
  const parent = await create('section', root, 'Warehouse ' + stamp, null);
  const sibling = await create('section', other, 'Finance ' + stamp, null);
  const warehouse = await create(
    'page',
    'policy',
    title,
    parent,
    'Read this.\n\n'.repeat(38) +
      (bodyQuery
        ? '这份文档用于记录完整的讨论过程。'.repeat(48) + ' ' + bodyQuery + '。'
        : phrase + ' confirms two signatures.'),
  );
  await create('page', 'policy', title, sibling, 'Accounting ' + (bodyQuery || ''));
  const path = toAppPath('/' + other + '/policy');
  await page.goto(path);
  const trigger = page.getByTestId('knowledge-search');
  const dialog = page.getByTestId('knowledge-search-dialog');
  const input = dialog.getByRole('combobox');
  await expect(trigger).toBeVisible();
  await expect(page.locator('article')).toContainText('Accounting');
  return { trigger, dialog, input, root, other, title, phrase, warehouse, parent, path };
}
test('navigation distinguishes duplicate names, handles composition, and locates a body match', async ({
  page,
}) => {
  const { trigger, dialog, input, root, other, title, phrase, warehouse, parent, path } =
    await pages(page);
  await trigger.click();
  await expect(input).toBeFocused();
  await expect(page.getByTestId('knowledge-recent')).toContainText(title);
  await input.fill(title);
  const options = dialog.getByRole('option');
  await expect(options).toHaveCount(2);
  await expect(dialog).toContainText(root + '/policy');
  await expect(dialog).toContainText(other + '/policy');
  await input.dispatchEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true });
  await expect(input).toBeFocused();
  await input.press('ArrowDown');
  await expect(options.nth(1)).toHaveAttribute('aria-selected', 'true');
  await input.press('Escape');
  await expect(trigger).toBeFocused();
  expect(new URL(page.url()).pathname).toBe(path);
  await trigger.press('ControlOrMeta+Alt+p');
  await expect(input).toHaveValue('');
  await input.fill(phrase);
  await expect(page.getByTestId('knowledge-content')).toContainText('two signatures');
  await input.press('Enter');
  await expect(page).toHaveURL(
    (url) =>
      url.pathname === toAppPath('/' + root + '/policy') && url.searchParams.get('q') === phrase,
  );
  await expect(page.getByTestId('tree-node-link-' + warehouse)).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expect(
    page
      .getByTestId('tree-node-' + parent)
      .locator('button[aria-expanded]')
      .first(),
  ).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('article p').filter({ hasText: phrase }).first()).toBeInViewport();
  await page.goBack();
  await expect(page).toHaveURL((url) => url.pathname === path);
  await trigger.click();
  await expect(page.getByTestId('knowledge-recent')).toContainText(root + '/policy');
});

for (const [width, phrase] of [
  [320, '本周的评审时间有调整'],
  [1280, 'scheduled review moved'],
] as const) {
  test(
    'keeps a late body hit visible and opens the right duplicate at ' + width,
    async ({ page }) => {
      const query = phrase + randomUUID().slice(0, 4);
      const { trigger, input, root, other } = await pages(page, query);
      await page.setViewportSize({ width, height: 780 });
      await trigger.click();
      await input.fill(query);
      const options = page.getByTestId('knowledge-content').getByRole('option');
      await expect(options).toHaveCount(2);
      await expect(options.filter({ hasText: other })).toContainText('Finance');
      const match = options.filter({ hasText: root });
      await expect(match).toContainText('Warehouse');
      const hit = match.locator('b');
      await expect(hit).toHaveText(query);
      await expect(hit).toBeInViewport();
      await expect
        .poll(() =>
          hit.evaluate((el) => {
            const parent = el.parentElement!;
            const lineHeight = parseFloat(getComputedStyle(parent).lineHeight);
            const box = parent.getBoundingClientRect();
            return (
              box.height <= lineHeight * 2 + 1 &&
              Array.from(el.getClientRects()).every(
                (rect) => rect.bottom <= box.bottom + 1 && rect.right <= box.right + 1,
              )
            );
          }),
        )
        .toBe(true);
      await match.click();
      await expect(page).toHaveURL(
        (url) =>
          url.pathname === toAppPath('/' + root + '/policy') && url.searchParams.get('q') === query,
      );
      await expect(page.locator('article p').filter({ hasText: query }).first()).toBeInViewport();
    },
  );
}

test('a failed content request keeps local matches and retries, then transfers the query to filters', async ({
  page,
}) => {
  const { trigger, input, title, dialog } = await pages(page);
  let failed = false;
  await page.route('**/api/search?*', async (route) => {
    if (!failed && new URL(route.request().url()).searchParams.get('q') === title) {
      failed = true;
      return route.fulfill({ status: 503, json: { error: 'Unavailable' } });
    }
    return route.continue();
  });
  await trigger.click();
  await input.fill(title);
  await expect(page.getByTestId('knowledge-titles').getByRole('option')).toHaveCount(2);
  const retry = dialog.getByRole('button', { name: 'Retry' });
  await expect(retry).toBeVisible();
  await retry.click();
  await expect(page.getByTestId('knowledge-filters')).toContainText('(2)');
  await page.getByTestId('knowledge-filters').click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId('search-input')).toBeFocused();
  await expect(page.getByTestId('search-input')).toHaveValue(title);
  await expect(page.locator('[data-testid^="search-result-card-title-"]')).toHaveCount(2);
});
test('phone navigation keeps search visible and restores desktop preferences', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 810 });
  const { trigger, input, title, dialog, root } = await pages(page);
  const toggle = page.getByTestId('sidebar-toggle-button');
  const sidebar = page.locator('#sidebar-container');
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await page.getByTestId('sidebar-resize-handle').press('ArrowRight');
  const width = await page.getByTestId('sidebar-resize-handle').getAttribute('aria-valuenow');
  await page.setViewportSize({ width: 320, height: 700 });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(trigger).toBeInViewport({ ratio: 1 });
  await trigger.click();
  await input.fill(title);
  await expect(dialog.getByRole('option')).toHaveCount(2);
  await expect(dialog).toBeInViewport({ ratio: 1 });
  await input.press('Escape');
  await toggle.click();
  await expect(page.locator('.app-layout__main-column')).toHaveJSProperty('inert', true);
  await page.keyboard.press('Escape');
  await expect(toggle).toBeFocused();
  await expect(sidebar).toHaveJSProperty('inert', true);
  await page.setViewportSize({ width: 720, height: 700 });
  await toggle.click();
  await expect(sidebar).toHaveCSS('position', 'fixed');
  await trigger.click();
  await input.fill(title);
  await dialog.getByRole('option').filter({ hasText: root }).click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('.app-layout__main-column')).toHaveJSProperty('inert', false);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(720);
  await page.setViewportSize({ width: 1280, height: 810 });
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByTestId('sidebar-resize-handle')).toHaveAttribute('aria-valuenow', width!);
});
test('the navigation shortcut returns to the editable body without losing typing', async ({
  page,
}) => {
  test.skip(
    process.env.E2E_INLINE_EDITING !== '1' || process.env.E2E_COLLABORATION !== '1',
    'Inline editing required',
  );
  const { input } = await pages(page);
  const editor = page.locator('article .live-editor');
  await editor.locator('p').first().click();
  await page.keyboard.press('End');
  await page.keyboard.insertText(' live');
  await page.keyboard.press('ControlOrMeta+Alt+p');
  await expect(input).toBeFocused();
  // Capture the caret before the browser can process the next keystroke.
  // A later assertion on focus alone can miss a jump to the first line.
  const caret = await editor.evaluateHandle((node) => {
    const result = { prefix: '' };
    node.addEventListener(
      'focus',
      () =>
        queueMicrotask(() => {
          const selection = window.getSelection();
          if (!selection?.focusNode || !node.contains(selection.focusNode)) return;
          const range = document.createRange();
          range.selectNodeContents(node);
          range.setEnd(selection.focusNode, selection.focusOffset);
          result.prefix = range.toString();
        }),
      { once: true },
    );
    return result;
  });
  await input.press('Escape');
  await expect(editor).toBeFocused();
  await page.keyboard.insertText(' edit');
  expect(await caret.evaluate((value) => value.prefix)).toBe('Accounting live');
  await expect(editor).toContainText('Accounting live edit');
  await expect(page.getByTestId('live-status')).toHaveAttribute('data-status', 'saved');
  await page.reload();
  await expect(editor).toContainText('Accounting live edit');
});

test('search has one accessible entry and returns focus across the drawer breakpoint', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const { trigger, input, dialog, title, other, path } = await pages(page);
  const sidebar = page.getByTestId('sidebar');
  const toggle = page.getByTestId('sidebar-toggle-button');
  await expect(trigger).toHaveCount(1);
  await expect(sidebar.getByTestId('knowledge-search')).toBeVisible();
  await trigger.click();
  await input.fill(title);
  await page.setViewportSize({ width: 767, height: 790 });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(input).toHaveValue(title);
  await input.press('Escape');
  await expect(trigger).toBeFocused();
  await expect(page.locator('header').getByTestId('knowledge-search')).toBeInViewport();
  await toggle.click();
  await expect(sidebar.getByTestId('knowledge-search')).toBeInViewport();
  await trigger.click();
  await input.fill(title);
  await dialog
    .getByRole('option')
    .filter({ hasText: other + '/policy' })
    .click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('.app-layout__main-column')).toHaveJSProperty('inert', false);
  await toggle.click();
  await sidebar.locator('[data-tree-scroll] a[aria-current="page"]').click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(page).toHaveURL((url) => url.pathname === path);
  await page.setViewportSize({ width: 768, height: 790 });
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(trigger).toHaveCount(1);
  await expect(sidebar.getByTestId('knowledge-search')).toBeInViewport();
});

test('locating a folded current page keeps the article scroll position', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  const { root, warehouse, parent } = await pages(page);
  await page.goto(toAppPath('/' + root + '/policy'));
  const link = page.getByTestId('tree-node-link-' + warehouse);
  const branch = page
    .getByTestId('tree-node-' + parent)
    .locator('button[aria-expanded]')
    .first();
  await expect(link).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('article')).toContainText('two signatures');
  const scroll = page.locator('#scroll-container');
  await scroll.evaluate((node) => {
    node.scrollTop = 450;
  });
  await expect.poll(() => scroll.evaluate((node) => node.scrollTop)).toBeGreaterThan(0);
  await branch.click();
  await expect(branch).toHaveAttribute('aria-expanded', 'false');
  const before = await scroll.evaluate((node) => node.scrollTop);
  await page.getByTestId('tree-view-action-button-locate').click();
  await expect(link).toBeFocused();
  await expect(link).toBeInViewport();
  await expect(branch).toHaveAttribute('aria-expanded', 'true');
  expect(await scroll.evaluate((node) => node.scrollTop)).toBe(before);
});

test('one Escape closes a tree menu even after a delayed hover hint', async ({ page }) => {
  const { parent } = await pages(page);
  const toggle = page.getByTestId('sidebar-toggle-button');
  if ((await toggle.getAttribute('aria-expanded')) === 'false') await toggle.click();
  const tree = page.getByTestId('tree-view-action-button-tree-overflow');
  const row = page.getByTestId('tree-node-' + parent);
  const more = row.getByTestId('tree-view-action-button-open-more-actions');
  const menu = page.getByRole('menu');
  for (const trigger of [more, tree]) {
    if (trigger === more) {
      await row.getByTestId('tree-node-link-' + parent).hover({ position: { x: 24, y: 10 } });
      await expect(page.getByTestId('tree-node-details-' + parent)).toBeVisible();
    }
    await trigger.click();
    await expect(menu).toBeVisible();
    // Exercise the delayed hover timer, which can open above an already visible menu.
    await page.waitForTimeout(950);
    await expect(page.locator('[role="tooltip"]')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(trigger).toBeFocused();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  }
});

test('retrying a document request keeps the current route and does not reload the app', async ({
  page,
}) => {
  const { root, phrase } = await pages(page);
  const destination = toAppPath('/' + root + '/policy');
  let tries = 0;
  let navigations = 0;
  page.on('request', (request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) navigations++;
  });
  await page.route('**/api/pages/by-path?*', (route) => {
    if (
      new URL(route.request().url()).searchParams.get('path') === root + '/policy' &&
      ++tries === 1
    )
      return route.abort('failed');
    return route.continue();
  });
  await page.goto(destination);
  const error = page.getByTestId('document-load-error');
  await expect(error.getByRole('alert')).toContainText('Could not load the document');
  await expect(page.locator('article')).toHaveCount(0);
  await error.getByRole('button', { name: 'Retry' }).click();
  await expect(page.locator('article')).toContainText(phrase);
  await expect(error).toHaveCount(0);
  expect(new URL(page.url()).pathname).toBe(destination);
  expect(tries).toBe(2);
  expect(navigations).toBe(1);
});
