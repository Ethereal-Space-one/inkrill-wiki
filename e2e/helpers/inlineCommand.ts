import { type Page, expect } from '@playwright/test';

// A selection exposes word formatting directly. With a caret the same menu
// is keyboard-accessible, without moving the insertion point to a new line.
export async function openInlineMenu(page: Page) {
  const toolbar = page.getByTestId('live-selection-toolbar');
  if (
    await page.evaluate(() => {
      const s = getSelection();
      return s && (!s.isCollapsed || !!s.focusNode?.parentElement?.closest('table'));
    })
  ) {
    await toolbar.getByTestId('live-commands').click();
  } else {
    await page.locator('article .live-editor').focus();
    await page.keyboard.press('Alt+F10');
  }
  const menu = page.getByTestId('live-command-menu');
  await expect(menu).toBeVisible();
  return menu;
}

export async function inlineCommand(page: Page, name: string) {
  const id = 'live-command-' + name;
  if (
    [
      'bold',
      'italic',
      'strikethrough',
      'inlineCode',
      'link',
      'clear',
      'applyColor',
      'color',
    ].includes(name) &&
    (await page.evaluate(() => getSelection()?.isCollapsed === false))
  ) {
    await page.getByTestId('live-selection-toolbar').getByTestId(id).click();
  } else {
    const menu = await openInlineMenu(page);
    await menu.getByTestId(id).click();
  }
}
