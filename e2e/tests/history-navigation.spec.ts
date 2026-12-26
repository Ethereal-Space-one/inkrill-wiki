import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import {
  adminPassword,
  adminUser,
  createPageViaApi,
  csrfHeader,
  uploadAttachmentViaApi,
} from '../helpers/apiContext';
import LoginPage from '../pages/LoginPage';
import { toAppPath } from '../pages/appPath';

for (const [width, height] of [
  [320, 568],
  [390, 844],
  [1280, 800],
]) {
  test(
    'history opens on the first edit and steps through distant changes at ' + width + 'px',
    async ({ page }) => {
      await page.setViewportSize({ width, height });
      await new LoginPage(page).loginViaApi(adminUser, adminPassword);
      const slug = 'compare-' + randomUUID().slice(0, 8);
      const title = '评审纪要';
      const makeBody = (value: string) =>
        [
          'First paragraph',
          ...Array.from({ length: 80 }, (_, i) => 'Unchanged line ' + i),
          value + ' A',
          'Unchanged in the middle',
          value + ' B',
          'End',
        ].join('\n');
      const id = await createPageViaApi(page.request, { title, slug, content: makeBody('before') });
      await uploadAttachmentViaApi(page.request, id, 'agenda.txt');
      const url = toAppPath('/api/pages/' + id);
      const current = await (await page.request.get(url)).json();
      expect(
        (
          await page.request.put(url, {
            headers: await csrfHeader(page.request),
            data: { title, slug, version: current.version, content: makeBody('after') },
          })
        ).ok(),
      ).toBeTruthy();
      // Reproduce a click after the editor mounts but before the first live
      // snapshot. No retry click should be needed for a clean document.
      let release: (() => void) | undefined;
      if (
        width === 1280 &&
        process.env.E2E_INLINE_EDITING === '1' &&
        process.env.E2E_COLLABORATION === '1'
      ) {
        const ready = new Promise<void>((resolve) => {
          release = resolve;
        });
        await page.routeWebSocket(/\/live\?/, (client) => {
          const server = client.connectToServer();
          server.onMessage(async (message) => {
            await ready;
            client.send(message);
          });
        });
      }
      await page.goto(toAppPath('/' + slug));
      // This page has an attachment, so history lives in the attachments
      // menu on narrow screens or in the right-hand panel on desktop.
      if (width < 1280) {
        await page.getByRole('button', { name: 'Attached Media', exact: true }).click();
        await page.getByTestId('toc-dropdown-version-history').click();
      } else {
        if (release) {
          await expect(page.locator('article .live-editor')).toBeVisible();
          await expect(page.getByTestId('live-status')).toHaveAttribute(
            'data-status',
            'connecting',
          );
        }
        await page.getByTestId('toc-version-history').click();
        release?.();
      }
      const drawer = page.getByTestId('page-history-drawer');
      const changed = drawer.locator('.page-history__diff-line--added .page-history__diff-content');
      await expect(changed).toHaveText('after A');
      await expect(changed).toBeInViewport({ ratio: 1 });
      await expect(drawer.getByTestId('page-history-drawer-current-badge')).toBeVisible();
      await expect(drawer.getByRole('button', { name: 'Previous → selected' })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      const next = drawer.getByTestId('history-next-change');
      await expect(next).toBeInViewport({ ratio: 1 });
      expect(
        await drawer.evaluate((node) => node.scrollWidth - node.clientWidth),
      ).toBeLessThanOrEqual(1);
      await expect(drawer.getByTestId('history-change-count')).toHaveText('1 / 2');
      await next.click();
      await expect(changed).toHaveText('after B');
      await expect(changed).toBeInViewport({ ratio: 1 });
      const full = drawer.getByTestId('history-toggle-full');
      await full.click();
      await expect(drawer.getByText('First paragraph', { exact: true })).toBeVisible();
      await expect(changed).toHaveCount(2);
      await full.click();
      await expect(changed).toHaveText('after B');
      await drawer.getByTestId('history-previous-change').click();
      await expect(changed).toHaveText('after A');
      if (width < 768) await drawer.getByRole('tab', { name: 'Revisions', exact: true }).click();
      const rows = drawer.locator('button[data-testid^="history-sidebar-revision-"]');
      await expect(rows.first()).toContainText('Text edited');
      await expect(rows.first()).toContainText(adminUser);
      await expect(rows.first().locator('time')).toHaveText(/\d{1,2}:\d\d:\d\d/);
      await expect(rows.nth(1)).toContainText('Assets updated');
      await expect(rows.nth(1)).toContainText('1 version ago');
      await expect(rows.last()).toContainText('Page created');
      await rows.nth(1).click();
      await expect(drawer.locator('.page-history__asset-name')).toHaveText('agenda.txt');
      await expect(drawer.locator('.page-history__asset-name')).toBeInViewport();
      await drawer.getByRole('button', { name: 'Selected → current' }).click();
      await expect(changed).toHaveText('after A');
      await drawer.getByTestId('page-history-drawer-restore').click();
      await expect(page.getByTestId('restore-revision-dialog-button-confirm')).toBeVisible();
      await page.getByTestId('restore-revision-dialog-button-cancel').click();
      expect((await (await page.request.get(url)).json()).content).toBe(makeBody('after'));
    },
  );
}
