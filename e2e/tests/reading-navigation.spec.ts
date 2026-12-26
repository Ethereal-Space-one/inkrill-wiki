import { randomUUID } from 'node:crypto';
import { type Page, expect, test } from '@playwright/test';
import { createPage } from '../helpers/api';
import { loginEditor } from '../helpers/visualEditor';
import { toAppPath } from '../pages/appPath';

const padding = 'Reading paragraph.\n\n'.repeat(55);
const inline = process.env.E2E_COLLABORATION === '1' && process.env.E2E_INLINE_EDITING === '1';

function highlightedText(page: Page) {
  return page.evaluate(() => {
    const highlight = CSS.highlights?.get('leafwiki-search-query');
    return highlight && [...highlight].map((r) => r.toString()).join('');
  });
}

test('a late image cannot push the match away, and resizing after scrolling leaves the reader in control', async ({
  page,
}) => {
  await loginEditor(page);
  const slug = 'delayed-' + randomUUID();
  let release!: () => void;
  const blocked = new Promise<void>((resolve) => {
    release = resolve;
  });
  // Force the initial Markdown preview to receive the match before the live
  // editor takes over. Neither the handoff nor the image may lose that hit.
  let join!: () => void;
  const ready = new Promise<void>((resolve) => {
    join = resolve;
  });
  if (inline) {
    await page.route('**/api/pages/*/collaboration', async (route) => {
      await ready;
      await route.continue();
    });
  }
  await page.route('**/assets/delayed/figure.svg*', async (route) => {
    await blocked;
    await route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="1600"><rect width="160" height="1600" fill="blue"/></svg>',
    });
  });
  await createPage(page, {
    title: 'Late image',
    slug,
    content:
      '![diagram](/assets/delayed/figure.svg)\n\n' + padding + 'Verify expenses.\n\n' + padding,
  });
  await page.goto(toAppPath('/' + slug + '?q=expenses'), { waitUntil: 'domcontentloaded' });
  // No reliance on native scroll anchoring (it can be absent or suppressed).
  await page.addStyleTag({ content: '#scroll-container { overflow-anchor: none; }' });
  const hit = page.locator('article p', { hasText: 'Verify expenses.' });
  try {
    await expect.poll(() => highlightedText(page)).toBe('expenses');
    await expect(hit).toBeInViewport();
    if (inline) {
      join();
      await expect(page.getByTestId('live-status')).toHaveAttribute('data-status', 'saved');
    }
  } finally {
    join();
    release();
  }
  await expect(page.locator('article').getByAltText('diagram')).toHaveJSProperty(
    'naturalHeight',
    1600,
  );
  await expect(hit).toBeInViewport();
  await expect.poll(() => highlightedText(page)).toBe('expenses');
  const sc = page.locator('#scroll-container');
  await hit.hover();
  await page.mouse.wheel(0, -20000);
  await expect.poll(() => sc.evaluate((el) => el.scrollTop)).toBe(0);
  await page.setViewportSize({ width: 390, height: 740 });
  await page.evaluate(
    () =>
      new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
  );
  await expect(hit).not.toBeInViewport();
});

test('a backlink leads to the matching reference even with repeated captions', async ({ page }) => {
  await loginEditor(page);
  const source = 'source-' + randomUUID();
  const target = 'target-' + randomUUID();
  const other = 'other-' + randomUUID();
  await createPage(page, { title: 'First plan', slug: other });
  await createPage(page, { title: 'Second plan', slug: target });
  await createPage(page, {
    title: 'Plan references',
    slug: source,
    content:
      '[Read here](/' + other + ')\n\n' + padding + 'Correct: [Read here](/' + target + ')\n',
  });
  await page.goto(toAppPath('/' + target));
  const link = page.locator('.backlinks__item a', { hasText: 'Plan references' });
  await expect(link).toContainText('/' + source);
  await link.click();
  await expect(page).toHaveURL((url) => url.pathname === toAppPath('/' + source));
  await expect.poll(() => highlightedText(page)).toBe('Read here');
  await expect(page.locator('article p', { hasText: 'Correct:' })).toBeInViewport();
  await expect(page.locator('.backlinks__pane')).toHaveCount(0);
});

test('a hit in the last column of a wide table is visible on a narrow screen', async ({ page }) => {
  await loginEditor(page);
  const slug = 'wide-' + randomUUID();
  const row = (cell: string, end: string) => '| ' + (cell + ' | ').repeat(12) + end + ' |\n';
  await createPage(page, {
    title: 'Wide table',
    slug,
    content:
      padding +
      row('Column', 'Last') +
      row('---', '---') +
      row('Example', 'Invoice') +
      '\n' +
      padding,
  });
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto(toAppPath('/' + slug + '?q=Invoice'));
  await expect.poll(() => highlightedText(page)).toBe('Invoice');
  await expect(page.locator('article td', { hasText: 'Invoice' })).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
});

test('a failed preview offers the original resource without replacing its parent link', async ({
  page,
}) => {
  test.skip(inline, 'The inline editor opens the original from its own image dialog.');
  await loginEditor(page);
  const slug = 'failed-image-' + randomUUID();
  await page.route('**/assets/missing/plan.png*', (route) => route.fulfill({ status: 404 }));
  await createPage(page, {
    title: 'Unavailable resource',
    slug,
    content:
      '![Plan](/assets/missing/plan.png)\n\n[![Reference](/assets/missing/plan.png)](https://example.org/)',
  });
  await page.goto(toAppPath('/' + slug));
  const article = page.locator('article');
  await expect(article.getByRole('link', { name: /Plan/ })).toHaveAttribute(
    'href',
    /\/assets\/missing\/plan\.png/,
  );
  await expect(article.getByRole('link', { name: 'Reference' })).toHaveAttribute(
    'href',
    'https://example.org/',
  );
  await expect(article.locator('a a')).toHaveCount(0);
});
