import { randomUUID } from 'node:crypto';
import { type Locator, type Page, expect, test } from '@playwright/test';
import { browserFetch, createPage, expectOk, pageByPathUrl } from '../helpers/api';
import { loginEditor, placeCaret } from '../helpers/visualEditor';
import { toAppPath } from '../pages/appPath';

test.skip(
  process.env.E2E_INLINE_EDITING !== '1' || process.env.E2E_COLLABORATION !== '1',
  'Enable inline editing and collaboration',
);
test.beforeEach(async ({ page }) => {
  await loginEditor(page);
});

async function fixture(page: Page, content: string) {
  const slug = 'format-' + randomUUID();
  await createPage(page, { title: slug, slug, content });
  await page.goto(toAppPath('/' + slug));
  const body = page.locator('article .live-editor');
  await expect(body).toHaveAttribute('contenteditable', 'true');
  await expect(page.getByTestId('live-status')).toHaveAttribute('data-status', 'saved');
  const read = async () =>
    expectOk(
      await browserFetch<{ content: string }>(page, pageByPathUrl(slug)),
      'read',
    ).content.trim();
  return { slug, body, read };
}

async function selectLastTwo(page: Page, p: Locator) {
  await placeCaret(p);
  await page.keyboard.press('Shift+ArrowLeft');
  await page.keyboard.press('Shift+ArrowLeft');
  await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe('复核');
}

test('find starts on the selected repeated word and undo restores only that replacement', async ({
  page,
}) => {
  const original = '流程复核\n\n费用复核';
  const { body, read } = await fixture(page, original);
  await selectLastTwo(page, body.locator('p').last());
  await page.keyboard.press('ControlOrMeta+f');
  await expect(page.getByTestId('live-find')).toContainText('2/2');
  await page.getByTestId('live-find-expand').click();
  const replacement = page.getByTestId('live-replacement');
  await replacement.fill('归档');
  await replacement.dispatchEvent('keydown', { key: 'Enter', isComposing: true });
  await expect(body.locator('p').last()).toHaveText('费用复核');
  await replacement.press('Enter');
  await expect.poll(read).toBe('流程复核\n\n费用归档');
  await page.keyboard.press('Escape');
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(read).toBe(original);
});

test('selection link keeps the target and removes only text styles with one undo', async ({
  page,
}) => {
  const { body, read } = await fixture(page, '**复核**');
  await selectLastTwo(page, body.locator('p'));
  await page.getByTestId('live-format-link').click();
  await page.locator('#link-url').fill('https://example.org/docs');
  await expect(page.getByTestId('link-destination-kind')).toHaveText('External link');
  await expect(page.locator('#link-page-options')).toHaveCount(0);
  await page.locator('#link-url').press('Enter');
  const link = body.locator('[data-inline-link]');
  await expect(link).toHaveText('复核');
  await expect.poll(read).toContain('https://example.org/docs');
  const formatted = await read();
  expect(formatted).toContain('**');
  await expect(page.getByTestId('live-format-clear')).toBeVisible();
  await page.getByTestId('live-format-clear').click();
  await expect(body.locator('strong')).toHaveCount(0);
  await expect.poll(read).toBe('[复核](https://example.org/docs)');
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(read).toBe(formatted);
});

test('same-title links at 320px show paths, cancel keeps the selection and only the chosen page gets the backlink', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 680 });
  const suffix = randomUUID().slice(0, 8);
  const same = 'Procedure ' + suffix;
  const names = ['warehouse-' + suffix, 'finance-' + suffix];
  for (const slug of names) await createPage(page, { title: same, slug, content: 'Review' });
  const { body, read, slug } = await fixture(page, '请复核');
  await selectLastTwo(page, body.locator('p'));
  const link = page.getByTestId('live-format-link');
  await link.click();
  await expect(page.locator('#link-url')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('#link-url')).toBeHidden();
  await expect(body).toBeFocused();
  await expect.poll(() => page.evaluate(() => getSelection()?.toString())).toBe('复核');
  expect(await read()).toBe('请复核');
  await link.click();
  const url = page.locator('#link-url');
  await url.fill(same);
  const options = page.locator('#link-page-options').getByRole('option');
  await expect(options).toHaveCount(2);
  await expect(options.filter({ hasText: names[1] })).toBeVisible();
  await options.filter({ hasText: names[0] }).click();
  await expect(url).toHaveValue('/' + names[0]);
  await url.press('Enter');
  await expect(body).toBeFocused();
  await expect.poll(read).toBe('请[复核](/' + names[0] + ')');
  await page.goto(toAppPath('/' + names[0]));
  await expect(page.locator('.backlinks__item a', { hasText: slug })).toBeVisible();
  await page.goto(toAppPath('/' + names[1]));
  await expect(page.locator('article')).toContainText('Review');
  await expect(page.locator('.backlinks__item a', { hasText: slug })).toHaveCount(0);
});

test('in-document find reveals the off-screen last column without widening the page', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 660 });
  const cols = Array.from({ length: 14 }, (_, i) => 'Column' + i);
  const line = (values: string[]) => '| ' + values.join(' | ') + ' |';
  const { body } = await fixture(
    page,
    [
      line(cols),
      line(cols.map(() => '---')),
      line(cols.map((_, i) => (i === 13 ? 'Needle' : 'Sample'))),
    ].join('\n'),
  );
  const cell = body.locator('td').last();
  await expect(cell).not.toBeInViewport();
  await page.getByTestId('live-find-button').click();
  await page.getByTestId('live-find-query').fill('Needle');
  await expect(cell).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});
