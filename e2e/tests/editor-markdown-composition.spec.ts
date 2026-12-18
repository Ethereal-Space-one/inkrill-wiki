import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { browserFetch, createPage, expectOk, pageByPathUrl } from '../helpers/api';
import { loginEditor } from '../helpers/visualEditor';
import { toAppPath } from '../pages/appPath';

test('Markdown autosave excludes IME candidates from page content and revisions', async ({
  page,
  browserName,
}) => {
  test.skip(
    browserName !== 'chromium',
    'Native composition requires the Chromium DevTools protocol',
  );
  await loginEditor(page);
  const settings = '/api/user-settings';
  const { autoSave } = expectOk(
    await browserFetch<{ autoSave: boolean }>(page, settings),
    'read automatic save preference',
  );
  const setAutoSave = async (value: boolean) => {
    expectOk(
      await browserFetch(page, settings, { method: 'PUT', body: { autoSave: value } }),
      'set automatic save preference',
    );
  };
  const slug = `markdown-ime-${randomUUID()}`;
  const stored = async () =>
    expectOk(
      await browserFetch<{ id: string; content: string }>(page, pageByPathUrl(slug)),
      'read page',
    );
  const cdp = await page.context().newCDPSession(page);
  const compose = (text: string) =>
    cdp.send('Input.imeSetComposition', {
      text,
      selectionStart: text.length,
      selectionEnd: text.length,
    });

  try {
    await setAutoSave(true);
    await createPage(page, { title: 'Markdown composition', slug, content: '甲乙' });
    const { id } = await stored();
    const history = `/api/pages/${id}/revisions`;
    const revisions = async () =>
      expectOk(await browserFetch<{ revisions: { id: string }[] }>(page, history), 'list revisions')
        .revisions;
    const previous = new Set((await revisions()).map((revision) => revision.id));
    await page.clock.install();
    await page.goto(toAppPath(`/e/${slug}`));
    if (process.env.E2E_VISUAL_EDITOR === '1') {
      await page.getByRole('tab', { name: 'Markdown', exact: true }).click();
    }
    const editor = page.locator('.cm-content');
    await expect(editor).toHaveText('甲乙');
    await editor.focus();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowRight');

    // Leave a pending autosave, then cross the two-second debounce during IME.
    await page.keyboard.insertText('先');
    await compose('g');
    await compose('gai');
    await expect(editor).toHaveText('甲先gai乙');
    await page.clock.fastForward(2500);
    await expect.poll(async () => (await stored()).content).toBe('甲先乙');
    await compose('');
    await expect(editor).toHaveText('甲先乙');

    await compose('gai');
    await expect(editor).toHaveText('甲先gai乙');
    await page.clock.fastForward(2500);
    expect((await stored()).content).toBe('甲先乙');
    // The page can be readable before its revision is recorded. Wait for the
    // save of the committed text to finish before listing the new revisions.
    const [savedResponse] = await Promise.all([
      page.waitForResponse(
        (response) =>
          response.request().method() === 'PUT' &&
          new URL(response.url()).pathname === toAppPath(`/api/pages/${id}`) &&
          response.request().postDataJSON().content === '甲先改乙',
        { timeout: 10000 },
      ),
      cdp.send('Input.insertText', { text: '改' }),
    ]);
    expect(savedResponse.ok()).toBe(true);
    await expect(editor).toHaveText('甲先改乙');
    await expect.poll(async () => (await stored()).content, { timeout: 10000 }).toBe('甲先改乙');

    const saved = (await revisions()).filter((revision) => !previous.has(revision.id));
    const snapshots = await Promise.all(
      saved.map(
        async (revision) =>
          expectOk(
            await browserFetch<{ content: string }>(page, `${history}/${revision.id}`),
            'read saved revision',
          ).content,
      ),
    );
    expect(snapshots).toEqual(['甲先改乙', '甲先乙']);
  } finally {
    await cdp.detach();
    await setAutoSave(autoSave);
  }
});
