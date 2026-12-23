import { randomUUID } from 'node:crypto';
import { type Page, expect, test } from '@playwright/test';
import { browserFetch, createPage, expectOk, pageByPathUrl } from '../helpers/api';
import { loginEditor, placeCaret, typeChineseCharacter } from '../helpers/visualEditor';
import { toAppPath } from '../pages/appPath';

async function documentForTyping(page: Page, content = '') {
  const slug = 'inline-typing-' + randomUUID();
  await createPage(page, { slug, title: slug, content });
  await page.goto(toAppPath('/' + slug));
  const body = page.locator('article .live-editor');
  const ready = async () => {
    await expect(page.getByTestId('live-status')).toHaveAttribute('data-status', 'saved', {
      timeout: 12000,
    });
    await expect(body).toHaveAttribute('contenteditable', 'true');
  };
  await ready();
  const saved = async () => {
    await ready();
    return expectOk(
      await browserFetch<{ content: string }>(page, pageByPathUrl(slug)),
      'saved document',
    ).content;
  };
  return { body, ready, saved, slug };
}

test.describe('inline document typing', () => {
  test.skip(
    process.env.E2E_INLINE_EDITING !== '1' || process.env.E2E_COLLABORATION !== '1',
    'Enable inline editing and collaboration',
  );
  test.beforeEach(async ({ page }) => {
    await loginEditor(page);
  });

  test('starts headings and tasks with Markdown, preserves literal undo and continues Chinese typing', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const { body, ready, saved } = await documentForTyping(page);
    await placeCaret(body.locator('p').first());
    await page.keyboard.type('## ');
    await expect(body.locator('h2')).toBeVisible();
    await page.keyboard.press('ControlOrMeta+z');
    await expect(body.locator('h2')).toHaveCount(0);
    await expect(body.locator('p').first()).toHaveText('##');
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect(body.locator('h2')).toBeVisible();
    await typeChineseCharacter(page);
    await page.keyboard.insertText('动');
    await page.keyboard.press('Enter');
    await page.keyboard.type('- [x] ');
    await page.keyboard.insertText('已检查');
    await page.keyboard.press('Enter');
    await page.keyboard.insertText('未检查');
    await expect(body.getByRole('checkbox').first()).toBeChecked();
    await expect(body.getByRole('checkbox').last()).not.toBeChecked();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await page.keyboard.insertText('结语');
    expect(await saved()).toBe('## 改动\n\n- [x] 已检查\n- [ ] 未检查\n\n结语');
    await page.reload();
    await ready();
    await expect(body.locator('h2')).toHaveText('改动');
    await expect(body.getByRole('checkbox')).toHaveCount(2);
    await expect(body.locator(':scope > p').last()).toHaveText('结语');
  });

  test('continues a quote, splits a line and exits a fenced code block without opening a second editor', async ({
    page,
  }) => {
    const { body, ready, saved } = await documentForTyping(page);
    await placeCaret(body.locator('p').first());
    await page.keyboard.type('> ');
    await page.keyboard.insertText('开头');
    await page.keyboard.press('Shift+Enter');
    await page.keyboard.insertText('下一行');
    await expect(body.locator('blockquote p')).toHaveCount(1);
    await expect(body.locator('blockquote p br')).toHaveCount(1);
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await page.keyboard.type('---');
    await page.keyboard.press('Enter');
    await expect(body.locator('hr')).toHaveCount(1);
    await page.keyboard.type('~~~ts');
    await page.keyboard.press('Enter');
    await page.keyboard.type('# code');
    await page.keyboard.press('Shift+Enter');
    await page.keyboard.type('const n = 2');
    await page.keyboard.press('ControlOrMeta+Enter');
    await page.keyboard.insertText('尾注');
    const source = await saved();
    expect(source).toContain('ts\n# code\nconst n = 2');
    await page.reload();
    await ready();
    await expect(body.locator('blockquote p br')).toHaveCount(1);
    await expect(body.locator('hr')).toHaveCount(1);
    await expect(body.locator('pre code')).toHaveText('# code\nconst n = 2');
    await expect(body.locator(':scope > p').last()).toHaveText('尾注');
  });

  test('splits and rejoins a middle paragraph without rewriting long Markdown or its revisions', async ({
    page,
  }) => {
    const gap = '\r\n\r\n';
    const original = Array.from({ length: 41 }, (_, i) => {
      const number = String(i + 1).padStart(3, '0');
      return [
        '## 第' + number + '节日常巡查',
        '核对记录' + number + '原始值',
        '检查__温度__和[运输安排](#巡检)，保留原始记录。',
        '| 项目 | 数值 |\r\n| :--- | ---: |\r\n| 批次 | ' + number + ' |',
        '~~~js\r\nconst section = ' + (i + 1) + '\r\n~~~',
      ].join(gap);
    }).join(gap);
    const { body, ready, saved, slug } = await documentForTyping(page, original);
    const { id } = expectOk(await browserFetch<{ id: string }>(page, pageByPathUrl(slug)), 'page');
    const pageUrl = toAppPath('/api/pages/' + id);
    const revisions = pageUrl + '/revisions/';
    const checkSaved = async (expected: string) => {
      // The reading route normalizes line endings. The room and revisions
      // expose the exact stored Markdown, including every original CRLF.
      expect(await saved()).toBe(expected.replaceAll('\r\n', '\n'));
      const room = expectOk(
        await browserFetch<{ page: { content: string } }>(page, pageUrl + '/collaboration'),
        'stored Markdown',
      );
      expect(room.page.content).toBe(expected);
      const latest = expectOk(
        await browserFetch<{ id: string }>(page, revisions + 'latest'),
        'latest',
      );
      const revision = expectOk(
        await browserFetch<{ content: string }>(page, revisions + latest.id),
        'revision',
      );
      expect(revision.content).toBe(expected);
    };

    // Edit first so rejoining cannot simply restore the initial document.
    const left = '核对记录021';
    const right = '原始值';
    const split = original.replace(left + right, left + '更新' + gap + right);
    const joined = original.replace(left + right, left + '更新' + right);
    await placeCaret(body.getByText(left + right, { exact: true }), left.length);
    await page.keyboard.insertText('更新');
    await page.keyboard.press('Enter');
    await expect(body.getByText(right, { exact: true })).toBeVisible();
    await expect(body.locator(':scope > h2 + p[data-block-spacing]')).toHaveCount(41);
    await expect(body.getByText(right, { exact: true })).not.toHaveAttribute('data-block-spacing');
    await checkSaved(split);
    await page.keyboard.press('Backspace');
    await expect(body.getByText(right, { exact: true })).toHaveCount(0);
    await checkSaved(joined);
    await page.keyboard.press('ControlOrMeta+z');
    await checkSaved(split);
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await checkSaved(joined);
    await page.reload();
    await ready();
    await expect(body.getByText(left + '更新' + right, { exact: true })).toBeVisible();
    await expect(body.locator('table')).toHaveCount(41);
    await checkSaved(joined);
  });

  test('writes a hard break within a table without changing adjacent Markdown or rows', async ({
    page,
  }) => {
    const { body, ready, saved } = await documentForTyping(
      page,
      '|名称 |  备注 |\n|:---|---:|\n| __茶__ | A与B |',
    );
    await placeCaret(body.locator('td p').last(), 1);
    await page.keyboard.press('Shift+Enter');
    await page.keyboard.insertText('甲');
    expect(await saved()).toBe('|名称 |  备注 |\n|:---|---:|\n| __茶__ | A<br>甲与B |');
    await page.reload();
    await ready();
    await expect(body.locator('tbody td p br')).toHaveCount(1);
    await expect(body.locator('tr')).toHaveCount(2);
  });
});
