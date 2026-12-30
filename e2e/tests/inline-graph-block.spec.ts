import { randomUUID } from 'node:crypto';
import { type Page, expect, test } from '@playwright/test';
import { browserFetch, createPage, expectOk, pageByPathUrl } from '../helpers/api';
import { loginEditor, openLineMenu, placeCaret } from '../helpers/visualEditor';
import { toAppPath } from '../pages/appPath';

test.skip(
  process.env.E2E_INLINE_EDITING !== '1' || process.env.E2E_COLLABORATION !== '1',
  'Enable inline editing and collaboration',
);

const original = '开场\n\n议题\n\n尾声';
function article(lines: string[]) {
  return ['开场', '议题', ['```mermaid', ...lines, '```'].join('\n'), '尾声'].join('\n\n');
}

async function fixture(page: Page, content = original) {
  await loginEditor(page);
  const slug = 'graph-' + randomUUID();
  await createPage(page, { title: '项目讨论', slug, content });
  await page.goto(toAppPath('/' + slug));
  const doc = page.locator('article .live-editor');
  const ready = async () => {
    await expect(doc).toHaveAttribute('contenteditable', 'true');
    await expect(page.getByTestId('live-status')).toHaveAttribute('data-status', 'saved');
  };
  await ready();
  const read = async () =>
    expectOk(await browserFetch<{ content: string }>(page, pageByPathUrl(slug)), 'read').content;
  const save = async (expected: string) => {
    await page.keyboard.press('ControlOrMeta+s');
    await expect.poll(read).toBe(expected);
    await ready();
  };
  const reopen = async () => {
    await page.reload();
    await ready();
  };
  const dialog = page.getByTestId('diagram-dialog');
  const field = (id: string) => dialog.getByTestId('graph-' + id);
  const nodes = field('node');
  const preview = dialog.getByTestId('diagram-preview');
  const apply = dialog.getByTestId('structured-apply');
  const block = doc.locator('[data-protected-kind="mermaid"]');
  const edit = async () => {
    await block.hover();
    await block.getByTestId('live-edit-structured').click();
    await expect(dialog).toBeVisible();
  };
  const add = async (kind: string) => {
    await placeCaret(doc.locator(':scope > p').first());
    const menu = await openLineMenu(page, doc.locator(':scope > p').nth(1));
    await menu.getByTestId('live-insert-' + kind).click();
    await expect(dialog).toBeVisible();
    await expect(nodes).toHaveCount(3);
  };
  return { doc, dialog, nodes, field, preview, apply, block, add, edit, read, save, reopen };
}

test('mind map branches move together, survive reopening and remain readable without the SVG', async ({
  page,
}) => {
  const { doc, dialog, nodes, field, preview, apply, block, add, edit, read, save, reopen } =
    await fixture(page);
  await add('mindmap');
  await nodes.first().fill('未提交');
  await dialog.getByTestId('structured-cancel').click();
  await expect(dialog).toBeHidden();
  expect(await read()).toBe(original);
  await add('mindmap');
  await nodes.first().fill('阅读');
  await nodes.nth(1).fill('书目');
  await nodes.nth(2).fill('分享');
  await nodes.nth(1).click();
  await field('add').click();
  await expect(nodes.nth(2)).toBeFocused();
  await expect(apply).toBeDisabled();
  await nodes.nth(2).fill('散文');
  await nodes.nth(1).click();
  await field('down').click();
  await expect(nodes.nth(2)).toBeFocused();
  await expect(nodes.nth(3)).toHaveValue('散文');
  await field('indent').click();
  await expect(apply).toBeEnabled();
  await expect(preview.locator('svg').first()).toBeVisible();
  await expect(preview).toContainText('散文');
  await apply.click();
  const inserted = article([
    'mindmap',
    '  %% inkrill-mindmap-v1',
    '  n1("阅读")',
    '    n3["分享"]',
    '      n2["书目"]',
    '        n4["散文"]',
  ]);
  await save(inserted);
  await placeCaret(doc.locator(':scope > p').last());
  await page.keyboard.press('ControlOrMeta+z');
  await save(original);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await save(inserted);
  await reopen();
  await expect(block.getByTestId('live-block-preview')).toContainText('书目');
  await block.hover();
  await block.getByTestId('live-toggle-block').click();
  await expect(block.locator('.live-block-literal')).toContainText('散文');
  await edit();
  await nodes.nth(2).click();
  await field('outdent').click();
  await expect(nodes.nth(2)).toBeFocused();
  await field('remove').click();
  await field('confirm').click();
  await expect(nodes).toHaveCount(3);
  await expect(nodes.nth(2)).toHaveValue('散文');
  await apply.click();
  await save(
    article([
      'mindmap',
      '  %% inkrill-mindmap-v1',
      '  n1("阅读")',
      '    n3["分享"]',
      '    n4["散文"]',
    ]),
  );
});

test('editing flowchart direction, endpoints, labels and shapes retains stable node identities', async ({
  page,
}) => {
  const { dialog, nodes, field, preview, apply, add, edit, save, reopen } = await fixture(page);
  await add('flowchart');
  await field('direction-TB').click();
  await nodes.first().fill('提交');
  await nodes.nth(1).fill('通过？');
  await nodes.nth(2).fill('归档');
  await field('shape').nth(1).selectOption('decision');
  await field('label').nth(1).fill('是');
  await field('add').click();
  await expect(nodes.nth(3)).toBeFocused();
  await nodes.nth(3).fill('修改');
  await field('add-edge').click();
  await expect(field('to').nth(2)).toBeFocused();
  await field('from').nth(2).selectOption('2');
  await field('to').nth(2).selectOption('4');
  await field('label').nth(2).fill('否');
  await expect(apply).toBeEnabled();
  await expect(preview).toContainText('修改');
  await apply.click();
  const lines = [
    'flowchart TB',
    '  %% inkrill-flowchart-v1',
    '  n1("提交")',
    '  n2{"通过？"}',
    '  n3("归档")',
    '  n4["修改"]',
    '  n1 --> n2',
    '  n2 -->|"是"| n3',
    '  n2 -->|"否"| n4',
  ];
  await save(article(lines));
  await reopen();
  await edit();
  await expect(field('direction-TB')).toHaveAttribute('aria-pressed', 'true');
  await expect(field('shape').nth(1)).toHaveValue('decision');
  await expect(field('to').nth(2)).toHaveValue('4');
  await expect(field('label').nth(2)).toHaveValue('否');
  await page.setViewportSize({ width: 320, height: 650 });
  await expect
    .poll(() => dialog.evaluate((el) => el.scrollWidth - el.clientWidth))
    .toBeLessThanOrEqual(1);
  await field('remove-edge').nth(1).click();
  await nodes.nth(2).click();
  await field('remove').click();
  await expect(nodes).toHaveCount(3);
  await apply.click();
  await save(article(lines.filter((_, index) => index !== 4 && index !== 7)));
});

test('an annotated Mermaid file with custom styles stays in the full source editor', async ({
  page,
}) => {
  const lines = [
    'flowchart LR',
    '  %% inkrill-flowchart-v1',
    '  n1("开始")',
    '  n2("结束")',
    '  n1 --> n2',
    '  style n2 fill:#fff',
  ];
  const { dialog, edit, nodes, read } = await fixture(page, article(lines));
  await edit();
  await expect(nodes).toHaveCount(0);
  await expect(dialog.getByTestId('diagram-code')).toHaveValue(lines.join('\n'));
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  expect(await read()).toBe(article(lines));
});
