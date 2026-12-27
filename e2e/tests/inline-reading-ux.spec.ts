import { randomUUID } from 'node:crypto';
import { type Locator, type Page, expect, test } from '@playwright/test';
import { browserFetch, createPage, expectOk, pageByPathUrl } from '../helpers/api';
import { loginEditor } from '../helpers/visualEditor';
import { toAppPath } from '../pages/appPath';
import LoginPage from '../pages/LoginPage';
import ViewPage from '../pages/ViewPage';

test.skip(
  process.env.E2E_INLINE_EDITING !== '1' || process.env.E2E_COLLABORATION !== '1',
  'Enable inline editing and collaboration',
);
const sample = [
  '团队协作手册',
  '## 准备',
  '- [x] 确认时间\n- [ ] 整理材料',
  '## 排期',
  '|任务|负责人|进度|\n|---|---|---|\n|整理|小溪|已完成|\n|审核|林青|待确认|',
  '## 注意',
  '> 保持安静',
  '## 附录',
  '最后一行',
].join('\n\n');

const width = (el: Locator) => el.evaluate((node) => node.clientWidth);

async function open(page: Page, content: string) {
  await loginEditor(page);
  const slug = 'reading-' + randomUUID();
  await createPage(page, { slug, title: '团队手册', content });
  await page.goto(toAppPath('/' + slug));
  await expect(page.getByTestId('live-status')).toHaveAttribute('data-status', 'saved');
  return slug;
}

test('a tablet keeps room for reading and desktop focus and outline changes restore the pane', async ({
  page,
}) => {
  await page.setViewportSize({ width: 820, height: 900 });
  await open(page, sample);
  const article = page.locator('article.page-viewer__content');
  const grip = page.getByTestId('sidebar-resize-handle');
  await expect(grip).toHaveAttribute('aria-valuenow', '220');
  await expect.poll(() => width(article)).toBeGreaterThanOrEqual(560);
  await page.setViewportSize({ width: 1280, height: 820 });
  await expect(grip).toHaveAttribute('aria-valuenow', '345');
  const panel = page.getByTestId('toc-side-panel');
  await expect(panel).toBeVisible();
  await expect.poll(() => width(panel)).toBeGreaterThanOrEqual(178);
  await expect.poll(() => width(article)).toBeGreaterThanOrEqual(670);
  await grip.press('ArrowRight');
  await expect.poll(() => width(page.locator('#sidebar-container'))).toBe(355);
  await page.getByTestId('toc-side-panel-collapse').click();
  await expect.poll(() => width(article)).toBeGreaterThanOrEqual(680);
  await page.getByTestId('toc-side-panel-expand').click();
  await page.getByTestId('document-focus').click();
  await expect(grip).toBeHidden();
  await page.getByTestId('document-focus').click();
  await expect(grip).toHaveAttribute('aria-valuenow', '355');
  await expect(panel).toBeVisible();
  await page.reload();
  await expect.poll(() => width(page.locator('#sidebar-container'))).toBe(355);
});

async function measure(page: Page) {
  const article = page.locator('article.page-viewer__content');
  const table = article.locator('table:visible').first();
  await expect(table).toBeVisible();
  const checkbox = article.getByRole('checkbox').first();
  await expect(checkbox).toBeChecked();
  await expect(article.getByRole('checkbox').nth(1)).not.toBeChecked();
  return {
    width: await width(table),
    cell: await width(table.locator('td').first()),
    header: await table
      .locator('th')
      .first()
      .evaluate((el) => getComputedStyle(el).backgroundColor),
    row: await table
      .locator('td')
      .first()
      .evaluate((el) => getComputedStyle(el).backgroundColor),
    quote: await article
      .locator('blockquote:visible')
      .evaluate((el) => getComputedStyle(el).borderInlineStart),
    checkbox: await width(checkbox),
  };
}

const wide = [
  '|项目|一|二|三|四|五|六|七|',
  '|---|---|---|---|---|---|---|---|',
  '|小计|1|2|3|4|5|6|7|',
].join('\n');
async function checkWideTable(wrapper: Locator) {
  const first = wrapper.locator('td').first();
  const last = wrapper.locator('td').last();
  await expect(first).toHaveCSS('position', 'sticky');
  await expect(first).toBeInViewport({ ratio: 0.98 });
  await expect(last).not.toBeInViewport();
  const track = () => wrapper.evaluate((el) => getComputedStyle(el, '::after').backgroundPositionX);
  await expect.poll(track).toBe('0%');
  await wrapper.evaluate((el) => {
    el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2;
  });
  await expect.poll(async () => parseFloat(await track())).toBeCloseTo(50, 0);
  await expect(first).toBeInViewport({ ratio: 0.98 });
  await wrapper.evaluate((el) => {
    el.scrollLeft = el.scrollWidth;
  });
  await expect.poll(track).toBe('100%');
  await expect(last).toBeInViewport({ ratio: 0.98 });
  await expect(first).toBeInViewport({ ratio: 0.98 });
  await expect(first).toHaveText('小计');
  await expect(last).toHaveText('7');
}

test('viewer tasks remain disabled and tables match the editor, including scrolling at 320 and 390px', async ({
  page,
  browser,
}) => {
  const desktop = { width: 1280, height: 900 };
  await page.setViewportSize(desktop);
  const content = sample + '\n\n' + wide;
  const slug = await open(page, content);
  const username = 'reader' + randomUUID().slice(0, 8);
  const password = 'Test-' + randomUUID();
  expectOk(
    await browserFetch(page, toAppPath('/api/users'), {
      method: 'POST',
      body: { username, password, role: 'viewer', email: username + '@example.org' },
    }),
    'create reader',
  );
  const reader = await browser.newPage({ viewport: desktop });
  try {
    await new LoginPage(reader).loginViaApi(username, password);
    await new ViewPage(reader).expectUserLoggedIn();
    await reader.goto(toAppPath('/' + slug));
    await expect(reader.getByTestId('live-status')).toHaveAttribute('data-status', 'viewer');
    await expect(reader.locator('article [contenteditable=true]')).toHaveCount(0);
    await expect(reader.getByRole('article').getByRole('checkbox').first()).toBeDisabled();
    const author = await measure(page);
    expect(author.width).toBeGreaterThanOrEqual(660);
    await expect.poll(() => measure(reader)).toEqual(author);
    for (const [window, selector, width] of [
      [page, '.tableWrapper', 320],
      [reader, '.table-wrapper', 390],
    ] as const) {
      await window.setViewportSize({ width, height: 680 });
      const wrapper = window.locator('article ' + selector + ':visible').last();
      await wrapper.scrollIntoViewIfNeeded();
      await checkWideTable(wrapper);
      expect(await window.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      );
    }
    const read = async () =>
      expectOk(await browserFetch<{ content: string }>(page, pageByPathUrl(slug)), 'read').content;
    expect(await read()).toBe(content);
    await page.locator('article .live-editor td').last().click();
    await page.keyboard.press('End');
    await page.keyboard.insertText('8');
    await expect.poll(read).toContain('|78|');
    await expect(reader.locator('article .table-wrapper td').last()).toHaveText('78');
  } finally {
    await reader.close();
  }
});
