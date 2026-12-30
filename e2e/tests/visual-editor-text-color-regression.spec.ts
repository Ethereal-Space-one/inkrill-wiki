import { randomUUID } from 'node:crypto';
import test, { type Locator, type Page, expect } from '@playwright/test';
import { browserFetch, createPage, expectOk, pageByPathUrl } from '../helpers/api';
import { loginEditor, openFixture, placeCaret, source, visualName } from '../helpers/visualEditor';
import { toAppPath } from '../pages/appPath';

const colorLabel = /^(Text color|字体颜色)$/;
const hexLabel = /^(Hex color|十六进制色值)$/;
const applyLabel = /^(Apply|应用)$/;
const defaultLabel = /^(Default color|默认颜色)$/;
const colorMark = 'span[data-visual-text-color]';

async function openColor(page: Page) {
  await page.getByRole('toolbar').getByRole('button', { name: colorLabel }).click();
  const dialog = page.getByRole('dialog', { name: colorLabel });
  await expect(dialog).toBeVisible();
  return dialog;
}

async function applyColor(dialog: Locator, color: string) {
  await dialog.getByRole('textbox', { name: hexLabel }).fill(color);
  await dialog.getByRole('button', { name: applyLabel }).click();
  await expect(dialog).toBeHidden();
}

async function resetColor(dialog: Locator) {
  await dialog.getByRole('button', { name: defaultLabel }).click();
  await expect(dialog).toBeHidden();
}

async function selectContents(editor: Locator, start: string, end = start) {
  await editor.evaluate(
    (root, { start, end }) => {
      const first = root.querySelector(start);
      const last = root.querySelector(end);
      if (!first || !last) throw new Error('Missing the text to select');
      (root as HTMLElement).focus();
      const range = document.createRange();
      range.setStart(first, 0);
      range.setEnd(last, last.childNodes.length);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
      return new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      });
    },
    { start, end },
  );
}

async function markerPalette(root: Locator) {
  const marks = root.locator('mark.flexible-marker');
  await expect(marks).toHaveCount(27);
  const palette = await marks.evaluateAll((elements) => {
    // Compare rendered sRGB values, including colors authored in OKLCH.
    const context = document.createElement('canvas').getContext('2d')!;
    const pixel = (color: string) => {
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
      return [...context.getImageData(0, 0, 1, 1).data.slice(0, 3)];
    };
    const luminance = (rgb: number[]) => {
      const [r, g, b] = rgb.map((value) => {
        const c = value / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return r * 0.2126 + g * 0.7152 + b * 0.0722;
    };
    return elements.map((el) => {
      const style = getComputedStyle(el);
      const rgb = pixel(style.backgroundColor);
      const a = luminance(rgb);
      const b = luminance(pixel(style.color));
      return {
        label: el.textContent,
        rgb,
        contrast: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05),
      };
    });
  });
  for (const { label, contrast } of palette) {
    expect(contrast, 'highlight contrast for ' + label).toBeGreaterThanOrEqual(4.5);
  }
  return palette.map(({ rgb }) => rgb.join(','));
}

test.describe('Visual editor text color regression', () => {
  test.skip(process.env.E2E_VISUAL_EDITOR !== '1', 'Start the server with visual editing enabled');

  test.beforeEach(async ({ page }) => {
    await loginEditor(page);
    expectOk(
      await browserFetch(page, '/api/user-settings', { method: 'PUT', body: { autoSave: false } }),
      'disable autosave',
    );
  });

  for (const colorScheme of ['light', 'dark'] as const) {
    test(
      'distinguishes Markdown highlights in all four views, ' + colorScheme,
      async ({ page }) => {
        await page.emulateMedia({ colorScheme });
        const codes = ['', ...'abcdefghijklmnopqrstuvwxyz'];
        const markdown = codes
          .map((code) => '=' + code + '=' + (code || 'default') + '==')
          .join(' / ');
        const { editor, slug } = await openFixture(page, markdown);
        await expect
          .poll(() => page.locator('html').evaluate((html) => html.classList.contains('dark')))
          .toBe(colorScheme === 'dark');
        const palette = await markerPalette(editor);
        expect(new Set(palette).size).toBe(codes.length);
        expect(await source(page)).toBe(markdown);
        expect(await markerPalette(page.locator('.markdown-editor__preview'))).toEqual(palette);
        await page.goto(toAppPath('/' + slug));
        expect(await markerPalette(page.locator('.page-viewer__content'))).toEqual(palette);
        await page.goto(toAppPath('/history/' + slug));
        await page
          .locator('button[data-testid^="history-sidebar-revision-"]', {
            has: page.locator('[data-testid^="history-sidebar-revision-current-badge-"]'),
          })
          .click();
        expect(await markerPalette(page.locator('.page-history__preview-body'))).toEqual(palette);
      },
    );
  }

  test('keyboard color presets keep the selection on cancel and apply only once confirmed', async ({
    page,
  }) => {
    const initial = '**Review** again';
    const { editor } = await openFixture(page, initial);
    await selectContents(editor, 'strong');
    const selection = () => page.evaluate(() => getSelection()?.toString());
    const dialog = await openColor(page);
    const swatches = dialog.getByRole('radio');
    await expect(swatches).toHaveCount(10);
    await expect(swatches.first()).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(swatches.nth(1)).toBeChecked();
    await expect(dialog.getByRole('textbox', { name: hexLabel })).toHaveValue('#5f6570');
    await page.keyboard.press('Escape');
    await expect(editor).toBeFocused();
    await expect.poll(selection).toBe('Review');
    await expect(editor.locator(colorMark)).toHaveCount(0);

    const reopened = await openColor(page);
    await reopened.getByRole('radio', { name: /^(Blue|蓝色)$/ }).check();
    await expect(editor.locator(colorMark)).toHaveCount(0);
    await reopened.getByRole('button', { name: applyLabel }).click();
    await expect(editor).toBeFocused();
    await expect(editor.locator(colorMark)).toHaveText('Review');
    await expect.poll(selection).toBe('Review');
    await resetColor(await openColor(page));
    await expect(editor).toBeFocused();
    await expect.poll(selection).toBe('Review');
    expect((await source(page)).trim()).toBe(initial);
  });

  test('E06 applies and replaces custom color across a link and formatting, with mode and save persistence', async ({
    page,
  }) => {
    const linkedSlug = `text-color-link-${randomUUID()}`;
    await createPage(page, { title: 'Color link target', slug: linkedSlug });
    const destination = `/${linkedSlug}`;
    const initial = `Before [**review**](${destination} "keep title") and *note* then \`command\` after.\n\nNeighbor`;
    const { editor, slug } = await openFixture(page, initial);
    const review = editor.getByText('review', { exact: true });
    const note = editor.getByText('note', { exact: true });
    const code = editor.locator('code').getByText('command', { exact: true });
    const link = editor.locator('a[data-visual-link]');
    const selection = () => page.evaluate(() => window.getSelection()?.toString());
    await selectContents(editor, 'strong', 'code');
    await expect.poll(selection).toBe('review and note then command');

    const defaultDialog = await openColor(page);
    await expect(defaultDialog.getByRole('textbox', { name: hexLabel })).toHaveValue('');
    await applyColor(defaultDialog, '#1A2B3C');
    await expect(editor).toBeFocused();
    await expect.poll(selection).toBe('review and note then command');
    await expect(review).toHaveCSS('color', 'rgb(26, 43, 60)');
    await expect(note).toHaveCSS('color', 'rgb(26, 43, 60)');

    const invalidDialog = await openColor(page);
    const hex = invalidDialog.getByRole('textbox', { name: hexLabel });
    await expect(hex).toHaveValue('#1a2b3c');
    await hex.fill('#gg00zz');
    await expect(invalidDialog.getByRole('button', { name: applyLabel })).toBeDisabled();
    await hex.press('Escape');
    await expect(invalidDialog).toBeHidden();
    await expect(review).toHaveCSS('color', 'rgb(26, 43, 60)');

    const replaceDialog = await openColor(page);
    const picker = replaceDialog.locator('input[type=color]');
    await expect(picker).toHaveValue('#1a2b3c');
    await picker.fill('#0078a8');
    await expect(replaceDialog.getByRole('textbox', { name: hexLabel })).toHaveValue('#0078a8');
    await replaceDialog.getByRole('button', { name: applyLabel }).click();
    await expect(replaceDialog).toBeHidden();
    await expect(review).toHaveCSS('color', 'rgb(0, 120, 168)');
    await expect(note).toHaveCSS('color', 'rgb(0, 120, 168)');
    await expect(code).toHaveCSS('color', 'rgb(0, 120, 168)');
    await expect(link).toHaveAttribute('title', 'keep title');
    await expect(link.locator('strong')).toHaveText('review');
    await expect(editor.locator('em')).toHaveText('note');
    await expect(editor.locator(':scope > p').last().locator(colorMark)).toHaveCount(0);

    const coloredMarkdown = await source(page);
    expect(coloredMarkdown).toMatch(/<span style="color:\s*#0078a8;?">/);
    expect(coloredMarkdown).not.toContain('#1a2b3c');
    expect(coloredMarkdown).toContain(`(${destination} "keep title")`);
    expect(coloredMarkdown).toMatch(/\n\nNeighbor$/);
    await page.getByRole('tab', { name: visualName }).click();
    await expect(review).toHaveCSS('color', 'rgb(0, 120, 168)');
    await page
      .getByRole('toolbar')
      .getByRole('button', { name: /^(Undo|撤销)$/ })
      .click();
    await expect(review).toHaveCSS('color', 'rgb(26, 43, 60)');
    await page
      .getByRole('toolbar')
      .getByRole('button', { name: /^(Redo|重做)$/ })
      .click();
    await expect(review).toHaveCSS('color', 'rgb(0, 120, 168)');

    const save = page.getByTestId('save-page-button');
    await save.click();
    await expect(save).toBeDisabled();
    await expect
      .poll(async () => {
        const stored = await browserFetch<{ content: string }>(page, pageByPathUrl(slug));
        return expectOk(stored, 'read saved color').content;
      })
      .toBe(coloredMarkdown);

    await page.goto(toAppPath(`/${slug}`));
    const reader = page.locator('.page-viewer__content');
    const readerLink = reader.getByRole('link', { name: 'review' });
    await expect(readerLink).toHaveAttribute('href', toAppPath(destination));
    await expect(readerLink).toHaveAttribute('title', 'keep title');
    await expect(readerLink.locator('strong')).toHaveText('review');
    await expect(reader.getByText('review', { exact: true })).toHaveCSS(
      'color',
      'rgb(0, 120, 168)',
    );
    await expect(reader.getByText('note', { exact: true })).toHaveCSS('color', 'rgb(0, 120, 168)');
    await expect(reader.locator('code.inline-code')).toHaveCSS('color', 'rgb(0, 120, 168)');

    await page.goto(toAppPath(`/e/${slug}`));
    await page.getByRole('tab', { name: visualName }).click();
    await expect(review).toHaveCSS('color', 'rgb(0, 120, 168)');
    await expect(note).toHaveCSS('color', 'rgb(0, 120, 168)');
    await expect(code).toHaveCSS('color', 'rgb(0, 120, 168)');
  });

  test('E02 changes the next typed text at the caret and restores default color in a selection', async ({
    page,
  }) => {
    const { editor } = await openFixture(page, 'Start');
    const line = editor.locator(':scope > p');
    const colored = line.locator(colorMark);
    await placeCaret(line);
    await applyColor(await openColor(page), '#5345c8');
    await expect(editor).toBeFocused();
    await page.keyboard.insertText(' colorful');
    await expect(colored).toHaveText('colorful');
    await expect(colored).toHaveCSS('color', 'rgb(83, 69, 200)');

    await resetColor(await openColor(page));
    await expect(editor).toBeFocused();
    await page.keyboard.insertText(' neutral');
    await expect(colored).toHaveText('colorful');
    await expect(line).toHaveText('Start colorful neutral');
    expect(await source(page)).toContain('#5345c8');

    await page.getByRole('tab', { name: visualName }).click();
    await selectContents(editor, colorMark);
    await resetColor(await openColor(page));
    await expect(colored).toHaveCount(0);
    await expect(line).toHaveText('Start colorful neutral');
    expect(await source(page)).toBe('Start colorful neutral');
  });
});
