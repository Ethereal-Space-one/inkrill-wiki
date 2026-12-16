import { randomUUID } from 'node:crypto';
import { type Locator, type Page, expect } from '@playwright/test';
import LoginPage from '../pages/LoginPage';
import { toAppPath } from '../pages/appPath';
import { createPage } from './api';

const user = process.env.E2E_ADMIN_USER || 'admin';
const password = process.env.E2E_ADMIN_PASSWORD || 'admin';
export const visualName = /^(Visual|可视化)$/;
export const markdownName = 'Markdown';
export const visualContent = '.ProseMirror';

export async function openFixture(page: Page, content: string) {
  const slug = `visual-editor-${randomUUID()}`;
  await createPage(page, { title: 'Visual editor regression', slug, content });
  await page.goto(toAppPath(`/e/${slug}`));
  await page.getByRole('tab', { name: visualName }).click();
  const editor = page.locator(visualContent);
  await expect(editor).toBeVisible();
  return { editor, slug };
}

export async function source(page: Page) {
  await page.getByRole('tab', { name: markdownName, exact: true }).click();
  const lines = page.locator('.cm-content .cm-line');
  await expect(lines.first()).toBeVisible();
  return (await lines.allTextContents()).join('\n');
}

export async function placeCaret(line: Locator, placement: number | 'end' = 'end') {
  await line.scrollIntoViewIfNeeded();
  await line.evaluate((node, position) => {
    const editor = node.closest<HTMLElement>('[contenteditable=true]');
    if (!editor) throw new Error('Missing editable parent');
    editor.focus({ preventScroll: true });
    const range = document.createRange();
    if (position === 'end') {
      range.selectNodeContents(node);
      range.collapse(false);
    } else {
      range.setStart(node.firstChild ?? node, position);
      range.collapse(true);
    }
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    return new Promise<void>((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    });
  }, placement);
}

export async function openLineMenu(page: Page, line: Locator) {
  await line.scrollIntoViewIfNeeded();
  const bounds = await line.boundingBox();
  if (!bounds) throw new Error('Missing visual line');
  await page.mouse.move(bounds.x + 4, bounds.y + Math.min(10, bounds.height / 2));
  await page.getByTestId('visual-line-handle').click();
  return page.getByTestId('visual-line-menu');
}

export async function loginEditor(page: Page) {
  await new LoginPage(page).loginViaApi(user, password);
}

// Chromium exposes the native candidate sequence. Exercise the same committed
// Chinese character with ordinary text input on the other browser engines.
export async function typeChineseCharacter(page: Page) {
  if (page.context().browser()?.browserType().name() !== 'chromium') {
    await page.keyboard.insertText('改');
    return;
  }
  const cdp = await page.context().newCDPSession(page);
  try {
    for (const text of ['g', 'ga', 'gai']) {
      await cdp.send('Input.imeSetComposition', {
        text,
        selectionStart: text.length,
        selectionEnd: text.length,
      });
      await page.evaluate(
        () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())),
      );
    }
    await cdp.send('Input.insertText', { text: '改' });
  } finally {
    await cdp.detach();
  }
}
