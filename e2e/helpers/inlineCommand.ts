import { type Page, expect } from '@playwright/test';

// The same command lives either on the fixed strip or in its overflow, never both.
export async function inlineCommand(page: Page, name: string) {
  const tool = page.getByTestId('live-command-' + name);
  await expect(page.getByTestId('live-toolbar')).toBeVisible();
  if (!(await tool.isVisible())) {
    const block = page.getByTestId('live-command-block');
    if (/^(paragraph|heading[1-6])$/.test(name) && (await block.isVisible())) await block.click();
    else await page.getByTestId('live-commands').click();
  }
  await tool.click();
}
