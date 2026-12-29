import { inlineCommand } from '../helpers/inlineCommand';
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
  await inlineCommand(page, 'link');
  await page.locator('#link-url').fill('https://example.org/docs');
  await expect(page.getByTestId('link-destination-kind')).toHaveText('External link');
  await expect(page.locator('#link-page-options')).toHaveCount(0);
  await page.locator('#link-url').press('Enter');
  const link = body.locator('[data-inline-link]');
  await expect(link).toHaveText('复核');
  await expect.poll(read).toContain('https://example.org/docs');
  const formatted = await read();
  expect(formatted).toContain('**');
  await expect(page.getByTestId('live-selection-tools')).toHaveCount(0);
  await inlineCommand(page, 'clear');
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
  await inlineCommand(page, 'link');
  await expect(page.locator('#link-url')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('#link-url')).toBeHidden();
  await expect(body).toBeFocused();
  await expect.poll(() => page.evaluate(() => getSelection()?.toString())).toBe('复核');
  expect(await read()).toBe('请复核');
  await inlineCommand(page, 'link');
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
  await page.getByTestId('toolbar-overflow-button').click();
  await page.getByTestId('live-find-menu-item').click();
  await page.getByTestId('live-find-query').fill('Needle');
  await expect(cell).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

test('the block picker reflects the current format and keeps advanced headings reachable', async ({
  page,
}) => {
  const { body, read } = await fixture(page, '## Review');
  await placeCaret(body.locator('h2'));

  const current = page.getByTestId('live-command-block');
  await expect(current).toHaveText('Heading 2');
  await expect(page.getByTestId('live-command-heading5')).toBeHidden();
  await expect(page.getByTestId('live-command-bold')).toBeInViewport();
  await current.click();
  await page.getByTestId('live-command-heading5').click();
  await expect(body.locator('h5')).toHaveText('Review');
  await expect.poll(read).toBe('##### Review');
  await expect(current).toHaveText('Heading 5');
  await current.click();
  await page.getByTestId('live-command-paragraph').click();
  await expect.poll(read).toBe('Review');
});

test('pending and cancelled commands never reach a peer, the file or the revision list', async ({
  page,
}) => {
  const { body, slug, read } = await fixture(page, '');
  const { id } = expectOk(
    await browserFetch<{ id: string }>(page, pageByPathUrl(slug)),
    'read page',
  );
  const revisions = async () =>
    expectOk(
      await browserFetch<{ revisions: { id: string }[] }>(
        page,
        toAppPath('/api/pages/' + id + '/revisions'),
      ),
      'read revisions',
    ).revisions.map((r) => r.id);
  const before = await revisions();
  const peer = await page.context().newPage();
  try {
    await peer.goto(page.url());
    await expect(peer.getByTestId('live-status')).toHaveAttribute('data-status', 'saved');
    const remote = peer.locator('article .live-editor');
    await expect(remote).toHaveAttribute('contenteditable', 'true');
    await body.locator('p').first().click();
    await page.keyboard.type('/h2');
    const query = page.getByTestId('live-slash-query');
    await expect(query).toHaveValue('h2');
    // Hold the query past the 650 ms autosave interval.
    await page.waitForTimeout(1000);
    await expect(query).toBeFocused();
    await expect(remote).not.toContainText('/');
    expect(await read()).toBe('');
    expect(await revisions()).toEqual(before);
    await page.keyboard.press('Escape');
    await expect(query).toBeHidden();
    await expect(body).toBeFocused();
    await page.keyboard.press('ControlOrMeta+s');
    await expect(page.getByTestId('live-status')).toHaveAttribute('data-status', 'saved');
    expect(await revisions()).toEqual(before);
    await page.keyboard.insertText('/h4');
    await page.getByRole('option', { name: 'Heading 4' }).click();
    await page.keyboard.insertText('Review');
    await expect.poll(read).toBe('#### Review');
    await expect(remote.locator('h4')).toHaveText('Review');
    await expect(remote).not.toContainText('/');
  } finally {
    await peer.close();
  }
});

test('ordinary paths, code and division signs remain text', async ({ page }) => {
  const { body, read } = await fixture(page, '8\n\n```\npath\n```');
  await placeCaret(body.locator('pre code'));
  await page.keyboard.press('Enter');
  await page.keyboard.type('/h2');
  await expect(body.locator('pre')).toContainText('/h2');
  await placeCaret(body.locator('p').first());
  await page.keyboard.type('/2');
  await page.keyboard.press('Enter');
  await page.keyboard.type('/tmp/file.md');
  await expect(page.getByTestId('live-slash-query')).toBeHidden();
  await expect.poll(read).toContain('8/2\n\n/tmp/file.md');
  expect(await read()).toContain('path\n/h2');
});

for (const width of [320, 1280]) {
  test(
    'selection tools leave nearby tasks and table text visible at ' + width,
    async ({ page }) => {
      await page.setViewportSize({ width, height: 660 });
      const { body } = await fixture(
        page,
        '- [x] 整理反馈\n- [ ] 时间复核\n- [ ] 安排交接\n\n|名称|状态|\n|---|---|\n|甲|待复核|',
      );
      const tools = page.getByTestId('live-toolbar');
      await expect(page.getByTestId('live-selection-tools')).toHaveCount(0);
      for (const line of [body.locator('li p').nth(1), body.locator('td p').last()]) {
        await selectLastTwo(page, line);
        await expect(tools).toBeInViewport({ ratio: 0.99 });
        await expect
          .poll(() =>
            tools.evaluate((panel) => {
              const controls = panel.getBoundingClientRect();
              const range = document.createRange();
              return Array.from(
                document.querySelectorAll('article .live-editor :is(li, td, th) p'),
              ).every((el) => {
                range.selectNodeContents(el);
                const text = range.getBoundingClientRect();
                return (
                  controls.top >= text.bottom ||
                  controls.bottom <= text.top ||
                  controls.left >= text.right ||
                  controls.right <= text.left
                );
              });
            }),
          )
          .toBe(true);
      }
    },
  );
}

test.describe('touch command query', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 320, height: 640 } });
  test('a slash typed immediately below a lone title uses the tapped paragraph', async ({
    page,
  }) => {
    const { body, read } = await fixture(page, '# Weekly');
    await body.locator('p').first().tap();
    // Do not wait for selectionchange. The native caret already moved.
    await page.keyboard.insertText('/');
    await expect(page.getByTestId('live-slash-query')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(body.locator('p')).toHaveText('');
    await expect.poll(read).toBe('# Weekly');
    await page.keyboard.insertText('Feedback');
    await expect.poll(read).toBe('# Weekly\n\nFeedback');
  });

  test('the visible query accepts taps above a short keyboard and keeps literal text on request', async ({
    page,
  }) => {
    const { body, read } = await fixture(page, '');
    await body.locator('p').first().tap();
    await page.setViewportSize({ width: 320, height: 310 });
    await expect(page.getByTestId('live-toolbar')).toBeInViewport();
    await page.keyboard.insertText('/h2');
    const option = page.getByRole('option', { name: 'Heading 2' });
    await expect(option).toBeInViewport({ ratio: 0.99 });
    await option.tap();
    await page.keyboard.insertText('Notes');
    await expect(body.locator('h2')).toHaveText('Notes');
    await page.keyboard.press('Enter');
    await page.keyboard.insertText('/');
    const literal = page.getByTestId('live-slash-literal');
    await expect(literal).toBeInViewport({ ratio: 0.99 });
    await literal.tap();
    await expect.poll(read).toBe('## Notes\n\n/');
  });
});

test('color presets fit a narrow screen and do not write before confirmation', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 656 });
  const original = '请**复核**';
  const { body, read } = await fixture(page, original);
  await selectLastTwo(page, body.locator('p'));
  const dialog = page.getByRole('dialog', { name: 'Text color' });
  const open = async () => {
    await page.getByTestId('live-commands').click();
    await page.getByTestId('live-command-color').click();
    await expect(dialog).toBeVisible();
  };
  const blue = dialog.getByRole('radio', { name: 'Blue' });
  const selected = () => page.evaluate(() => getSelection()?.toString());
  await open();
  await expect(dialog.getByRole('radio').first()).toBeFocused();
  await expect(dialog.getByRole('button', { name: 'Default color' })).toBeInViewport();
  await blue.check();
  await expect(dialog.getByRole('textbox', { name: 'Hex color' })).toHaveValue('#245acc');
  await expect(dialog.getByRole('button', { name: 'Apply' })).toBeInViewport();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(body).toBeFocused();
  await expect.poll(selected).toBe('复核');
  expect(await read()).toBe(original);
  await open();
  await blue.check();
  await dialog.getByRole('button', { name: 'Apply' }).click();
  await expect(body).toBeFocused();
  await expect.poll(selected).toBe('复核');
  await expect(body.locator('[data-visual-text-color="#245acc"]')).toHaveText('复核');
  await expect.poll(read).toContain('#245acc');
  await open();
  await expect(blue).toBeFocused();
  await dialog.getByRole('button', { name: 'Default color' }).click();
  await expect(body).toBeFocused();
  await expect.poll(selected).toBe('复核');
  await expect.poll(read).toBe(original);
});

test('a single desktop strip keeps commands and active formatting stable through autosave', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1716, height: 1156 });
  const original = '# Weekly\n\n请复核';
  const { body, read } = await fixture(page, original);
  const strip = page.getByTestId('live-toolbar');
  const button = (action: string) => strip.getByTestId('live-command-' + action);
  await button('table').click();
  await expect(page.getByText('Click in the document to choose a position first.')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await read()).toBe(original);
  await selectLastTwo(page, body.locator('p'));
  const boxes = () =>
    strip.locator('button').evaluateAll((els) =>
      els.map((el) => {
        const { x, y, width } = el.getBoundingClientRect();
        return [el.dataset.testid, x, y, width];
      }),
    );
  const before = await boxes();
  expect(new Set(before.map((b) => b[2])).size).toBe(1);
  for (const key of [
    'undo',
    'redo',
    'heading1',
    'heading2',
    'heading3',
    'bold',
    'italic',
    'strikethrough',
    'inlineCode',
    'applyColor',
    'color',
    'clear',
    'bulletList',
    'orderedList',
    'taskList',
    'quote',
    'link',
    'image',
    'attachment',
    'table',
  ]) {
    await expect(button(key)).toBeInViewport({ ratio: 1 });
  }
  await button('bold').click();
  await expect(button('bold')).toHaveAttribute('aria-pressed', 'true');
  expect(await boxes()).toEqual(before);
  await button('color').click();
  const dialog = page.getByRole('dialog', { name: 'Text color' });
  await dialog.getByRole('radio', { name: 'Blue' }).check();
  await dialog.getByRole('button', { name: 'Apply' }).click();
  await expect.poll(read).toContain('#245acc');
  await button('clear').click();
  await expect.poll(read).toBe(original);
  await button('applyColor').click();
  await expect(body.locator('[data-visual-text-color="#245acc"]')).toHaveText('复核');
  await expect.poll(read).toContain('#245acc');
  await button('undo').click();
  await expect.poll(read).toBe(original);
  expect(await boxes()).toEqual(before);
  await expect(page.getByTestId('live-selection-tools')).toHaveCount(0);
});
