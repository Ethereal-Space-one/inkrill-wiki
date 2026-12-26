import { randomUUID } from 'node:crypto';
import { type Page, expect, test } from '@playwright/test';
import { browserFetch, expectOk } from '../helpers/api';
import { loginEditor } from '../helpers/visualEditor';
import { toAppPath } from '../pages/appPath';

const initial = '__Legacy__\r\n\r\n$$\r\nx\r\n$$\r\n\r\nFinal review';
const editor = (page: Page) => page.locator('article.page-viewer__content .live-editor');
const ready = async (page: Page) => {
  await expect(page.getByTestId('live-status')).toHaveAttribute('data-status', 'saved', {
    timeout: 15000,
  });
  await expect(editor(page)).toHaveAttribute('contenteditable', 'true');
};
type DocumentPage = {
  id: string;
  version: string;
  title: string;
  slug: string;
  tags?: string[];
  properties?: Record<string, string>;
};

async function fixture(page: Page) {
  await loginEditor(page);
  const slug = 'details-' + randomUUID();
  const created = expectOk(
    await browserFetch<DocumentPage>(page, toAppPath('/api/pages'), {
      method: 'POST',
      body: { parentId: null, kind: 'page', title: 'Operations', slug },
    }),
    'create',
  );
  const api = toAppPath('/api/pages/' + created.id);
  expectOk(
    await browserFetch(page, api, {
      method: 'PUT',
      body: { version: created.version, title: 'Operations', slug, content: initial },
    }),
    'initialize',
  );
  const read = async () => expectOk(await browserFetch<DocumentPage>(page, api), 'read');
  const raw = async () =>
    expectOk(
      await browserFetch<{ page: { content: string } }>(page, api + '/collaboration'),
      'read exact body',
    ).page.content;
  const revisions = async () =>
    expectOk(await browserFetch<{ revisions: unknown[] }>(page, api + '/revisions'), 'history')
      .revisions.length;
  await page.goto(toAppPath('/' + slug));
  await ready(page);
  expect(await raw()).toBe(initial);
  return { slug, api, read, raw, revisions };
}

async function details(page: Page) {
  await page.getByTestId('toolbar-overflow-button').click();
  await page.getByTestId('live-details-menu-item').click();
  await expect(page.getByTestId('page-frontmatter-tag-input')).toBeVisible();
}

async function append(page: Page, value: string) {
  await editor(page).locator('p').last().click();
  await page.keyboard.press('End');
  await page.keyboard.insertText(value);
}

test.describe('page details on the document route', () => {
  test.skip(
    process.env.E2E_INLINE_EDITING !== '1' || process.env.E2E_COLLABORATION !== '1',
    'Enable inline editing and collaboration',
  );

  test('flushes typing, preserves exact Markdown and resumes editing after a property change and rename', async ({
    page,
  }) => {
    const { slug, read, raw, revisions } = await fixture(page);
    const before = await revisions();
    await append(page, ' today');
    await details(page);
    expect(await raw()).toBe(initial + ' today');
    const tag = page.getByTestId('page-frontmatter-tag-input');
    await tag.fill('release');
    await tag.press('Enter');
    await page.getByTestId('page-frontmatter-add-field').click();
    await page.getByTestId('page-frontmatter-field-key-0').fill('owner');
    await page.getByTestId('page-frontmatter-field-value-0').fill('Alice');
    await page.getByTestId('page-details-save').click();
    await expect(page.getByTestId('page-details')).toBeHidden();
    await ready(page);
    expect(await raw()).toBe(initial + ' today');
    expect(await read()).toMatchObject({ tags: ['release'], properties: { owner: 'Alice' } });
    expect(await revisions()).toBe(before + 2);

    await append(page, ' again');
    await ready(page);
    expect(await raw()).toBe(initial + ' today again');
    await details(page);
    await expect(page.getByTestId('page-frontmatter-field-value-0')).toHaveValue('Alice');
    const dialog = page.getByTestId('page-details');
    await dialog.locator('.page-frontmatter-panel__chip-remove').click();
    await tag.fill('rele');
    await dialog.getByTestId('tag-suggestion-metadata-release').click();
    await expect(dialog.locator('.page-frontmatter-panel__chip')).toContainText('release');
    const renamed = slug + '-new';
    await page.getByTestId('edit-page-metadata-dialog-address-toggle').click();
    await page.getByTestId('edit-page-metadata-dialog-slug-input').fill(renamed);
    await page.getByTestId('edit-page-metadata-dialog-title-input').fill('New operations');
    await page.getByTestId('page-details-save').click();
    await expect(page).toHaveURL((url) => url.pathname === toAppPath('/' + renamed));
    await ready(page);
    expect(await raw()).toBe(initial + ' today again');
    await append(page, '!');
    await ready(page);
    await page.reload();
    await ready(page);
    expect(await raw()).toBe(initial + ' today again!');
    expect(await read()).toMatchObject({
      slug: renamed,
      title: 'New operations',
      tags: ['release'],
      properties: { owner: 'Alice' },
    });
    expect(await revisions()).toBe(before + 5);
  });

  test('an intervening remote edit is never overwritten by an open details form', async ({
    page,
  }) => {
    const { api, read, raw, slug } = await fixture(page);
    await details(page);
    await page.getByTestId('page-frontmatter-add-field').click();
    await page.getByTestId('page-frontmatter-field-key-0').fill('owner');
    await page.getByTestId('page-frontmatter-field-value-0').fill('Alice');
    const { version, title } = await read();
    expectOk(
      await browserFetch(page, api, {
        method: 'PUT',
        body: { version, title, slug, tags: ['remote'], content: initial + ' elsewhere' },
      }),
      'change elsewhere',
    );
    await page.getByTestId('page-details-save').click();
    await expect(page.getByTestId('page-details').getByRole('alert')).toBeVisible();
    await expect(page.getByTestId('page-frontmatter-field-value-0')).toHaveValue('Alice');
    expect((await read()).tags).toEqual(['remote']);
    expect(await raw()).toBe(initial + ' elsewhere');
  });
});
