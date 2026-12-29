import { randomUUID } from 'node:crypto';
import { type Page, expect, test } from '@playwright/test';
import { browserFetch, createPage, expectOk, pageByPathUrl } from '../helpers/api';
import { inlineCommand } from '../helpers/inlineCommand';
import { loginEditor } from '../helpers/visualEditor';
import LoginPage from '../pages/LoginPage';
import { toAppPath } from '../pages/appPath';

test.skip(
  process.env.E2E_INLINE_EDITING !== '1' || process.env.E2E_COLLABORATION !== '1',
  'Enable inline editing and collaboration',
);

test('progress follows a real check and undo in a read-only session without moving task text', async ({
  page,
  browser,
}) => {
  const viewport = { width: 320, height: 720 };
  await page.setViewportSize(viewport);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await loginEditor(page);
  const slug = 'tasks-' + randomUUID();
  const content = [
    '- [ ] 等第一束光落在湖面上，再拍下薄雾里的远山和第一艘离岸的小船。',
    ...Array.from({ length: 9 }, (_, i) => '- [x] 路线 ' + (i + 1)),
  ].join('\n');
  await createPage(page, { slug, title: '出发前', content });
  const username = 'reader' + randomUUID().slice(0, 8);
  const password = 'Test-' + randomUUID();
  expectOk(
    await browserFetch(page, toAppPath('/api/users'), {
      method: 'POST',
      body: { username, password, role: 'viewer', email: username + '@example.org' },
    }),
    'create reader',
  );
  await page.goto(toAppPath('/' + slug));
  await expect(page.getByTestId('live-status')).toHaveAttribute('data-status', 'saved');
  const reader = await browser.newPage({ viewport });
  const progress = (p: Page) => p.locator('article [data-task-progress]');
  const read = async () =>
    expectOk(await browserFetch<{ content: string }>(page, toAppPath(pageByPathUrl(slug))), 'read')
      .content;
  try {
    await new LoginPage(reader).loginViaApi(username, password);
    await reader.goto(toAppPath('/' + slug));
    await expect(reader.getByTestId('live-status')).toHaveAttribute('data-status', 'viewer');
    await expect(reader.getByTestId('live-selection-toolbar')).toHaveCount(0);
    await expect(reader.getByTestId('visual-line-handle')).toHaveCount(0);
    for (const tab of [page, reader]) {
      await expect(progress(tab)).toHaveAttribute('data-task-progress', '9/10');
      await tab.evaluate(() => document.fonts.ready);
      expect(
        await progress(tab).evaluate((el) => {
          const badge = getComputedStyle(el, '::before');
          return (
            // Some engines retain attr() when serializing generated content.
            (badge.content.includes('9/10') ||
              badge.content.includes('attr(data-task-progress)')) &&
            badge.backgroundImage.includes('conic-gradient') &&
            el.scrollWidth <= el.clientWidth
          );
        }),
      ).toBe(true);
    }
    await expect(progress(reader).getByRole('checkbox')).toBeDisabled();
    const line = progress(page).locator('p').first();
    const height = await line.evaluate((el) => el.getBoundingClientRect().height);
    await progress(page).getByRole('checkbox').check();
    await expect(progress(page)).toHaveAttribute('data-task-progress', '10/10');
    expect(await line.evaluate((el) => el.getBoundingClientRect().height)).toBe(height);
    await expect(progress(reader)).toHaveAttribute('data-task-progress', '10/10', {
      timeout: 15000,
    });
    await expect(progress(reader).getByRole('checkbox')).toBeChecked();
    expect(await read()).toBe(content.replace('[ ]', '[x]'));
    await inlineCommand(page, 'undo');
    await expect(progress(page)).toHaveAttribute('data-task-progress', '9/10');
    await expect(progress(reader)).toHaveAttribute('data-task-progress', '9/10', {
      timeout: 15000,
    });
    expect(await read()).toBe(content);
  } finally {
    await reader.close();
  }
});
