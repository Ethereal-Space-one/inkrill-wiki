import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { browserFetch, createPage, expectOk, pageByPathUrl } from '../helpers/api';
import { loginEditor } from '../helpers/visualEditor';
import { toAppPath } from '../pages/appPath';

test.skip(
  process.env.E2E_INLINE_EDITING !== '1' || process.env.E2E_COLLABORATION !== '1',
  'Enable inline editing and collaboration',
);

test('restores a smart table with a long source line from history and continues editing', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loginEditor(page);
  const slug = 'sheet-history-' + randomUUID();
  const literal = '会场安排 ``` [[资料]]';
  const sheet = {
    kind: 'smartsheet',
    version: 1,
    id: 'agenda',
    title: '会议记录',
    fields: [{ id: 'name', name: '事项', type: 'text', options: [] }],
    rows: Array.from({ length: 100 }, (_, i) => ({
      id: 'r' + i,
      cells: { name: i === 0 ? literal : '记录'.repeat(360) },
    })),
    views: [{ id: 'list', name: '清单', kind: 'grid', groupBy: '', filters: [], sorts: [] }],
    defaultView: 'list',
  };
  const source = [
    '# 议程',
    '',
    '```inkrill-smartsheet',
    JSON.stringify(sheet),
    '```',
    '',
    '## 附录',
    '',
    '保留说明',
  ].join('\n');
  expect(JSON.stringify(sheet).length).toBeGreaterThan(65536);
  await createPage(page, { slug, title: '工作记录', content: source });
  await page.goto(toAppPath('/' + slug));
  const read = async () =>
    expectOk(await browserFetch<{ content: string }>(page, pageByPathUrl(slug)), 'read').content;
  const preview = page.locator('article .live-editor').getByTestId('smart-sheet');
  const first = preview.getByTestId('smart-cell').first();
  const apply = async (value: string) => {
    await first.click();
    await page.getByTestId('sheet-cell').first().fill(value);
    await page.getByTestId('sheet-save').click();
    await page.keyboard.press('ControlOrMeta+s');
    await expect.poll(async () => (await read()) === source.replace(literal, value)).toBe(true);
    await expect(page.getByTestId('live-status')).toHaveAttribute('data-status', 'saved');
  };
  await expect(first).toHaveText(literal);
  await apply('修改议程');
  await page.getByTestId('toolbar-overflow-button').click();
  await page.getByTestId('page-history-menu-item').click();
  const panel = page.getByTestId('page-history-drawer');
  await panel.locator('button[data-testid^="history-sidebar-revision-"]').nth(1).click();
  await panel.getByTestId('page-history-drawer-restore').click();
  await page.getByTestId('restore-revision-dialog-button-confirm').click();
  await expect.poll(async () => (await read()) === source).toBe(true);
  await page.keyboard.press('Escape');
  await expect(first).toHaveText(literal);
  await apply('恢复后修改');
  await page.reload();
  await expect(first).toHaveText('恢复后修改');
});
