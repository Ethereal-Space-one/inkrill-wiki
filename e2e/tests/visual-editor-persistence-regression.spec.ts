import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test, { type Locator, type Page, expect } from '@playwright/test';
import { browserFetch, expectOk, pageByPathUrl } from '../helpers/api';
import { loginEditor, openFixture, placeCaret, source, visualName } from '../helpers/visualEditor';
import { toAppPath } from '../pages/appPath';

type StoredPage = { id: string; content: string };
type Revision = { id: string; type: string };
type Snapshot = { content: string; assets: { name: string }[] };
type Upload = string | { name: string; mimeType: string; buffer: Buffer };

const visualEditor = '.ProseMirror';
const readingPane = '.page-viewer__content';
const imageFixture = path.resolve(__dirname, '../assets/upload-test.png');
const imageName = path.basename(imageFixture);

async function storedPage(page: Page, slug: string) {
  return expectOk(await browserFetch<StoredPage>(page, pageByPathUrl(slug)), 'read saved page');
}

async function revisions(page: Page, pageId: string) {
  return expectOk(
    await browserFetch<{ revisions: Revision[] }>(page, `/api/pages/${pageId}/revisions`),
    'list revisions',
  ).revisions;
}

async function snapshot(page: Page, pageId: string, revisionId: string) {
  return expectOk(
    await browserFetch<Snapshot>(page, `/api/pages/${pageId}/revisions/${revisionId}`),
    'read revision',
  );
}

async function upload(page: Page, command: 'image' | 'attachment', file: Upload) {
  await page.keyboard.insertText(`/${command}`);
  const name = command === 'image' ? /^(Image|图片)$/ : /^(Attachment|附件)$/;
  await page.getByRole('option', { name }).click();
  const picker = page.getByRole('dialog');
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    picker.getByTestId('asset-upload-dropzone').click(),
  ]);
  await chooser.setFiles(file);
  await expect(picker).toBeHidden();
  await expect(page.locator(visualEditor)).toBeFocused();
}

async function save(page: Page, slug: string, expected: string) {
  const button = page.getByTestId('save-page-button');
  await expect(button).toBeEnabled();
  await button.click();
  await expect.poll(async () => (await storedPage(page, slug)).content).toBe(expected);
  await expect(button).toBeDisabled();
}

async function reopenEditor(page: Page, slug: string) {
  await page.goto(toAppPath(`/e/${slug}`));
  await page.getByRole('tab', { name: visualName }).click();
  const editor = page.locator(visualEditor);
  await expect(editor).toBeVisible();
  return editor;
}

async function openHistory(page: Page) {
  await page
    .getByTestId(/^toc-(dropdown-)?version-history$/)
    .filter({ visible: true })
    .click();
  const drawer = page.getByTestId('page-history-drawer');
  await expect(drawer).toBeVisible();
  return drawer;
}

async function expectImagePath(image: Locator, assetPath: string) {
  await expect
    .poll(() => image.evaluate((element: HTMLImageElement) => new URL(element.src).pathname))
    .toBe(toAppPath(assetPath));
}

async function setAutoSave(page: Page, autoSave: boolean) {
  expectOk(
    await browserFetch(page, '/api/user-settings', { method: 'PUT', body: { autoSave } }),
    'set automatic save preference',
  );
}

test.describe('Visual editor persistence regression', () => {
  test.skip(process.env.E2E_VISUAL_EDITOR !== '1', 'Start the server with visual editing enabled');

  test.beforeEach(async ({ page }) => {
    await loginEditor(page);
    await setAutoSave(page, false);
  });

  test('restoring a local draft drops redo from an unrelated cross-mode edit', async ({ page }) => {
    const base = '## 采购复盘\n\n- [x] 已验货\n\n正文';
    const { slug } = await openFixture(page, base);
    await source(page);
    const end = page.locator('.cm-content .cm-line').last();
    await placeCaret(end);
    await page.keyboard.insertText('，本地补记');
    await expect(page.getByTestId('save-page-button')).toBeEnabled();
    page.once('dialog', (dialog) => dialog.accept());
    await page.reload();

    const restore = page.getByTestId('restore-local-draft');
    await expect(restore).toBeVisible();
    await placeCaret(end);
    await page.keyboard.insertText('，临时试写');
    await page.getByRole('tab', { name: visualName }).click();
    const editor = page.locator(visualEditor);
    await expect(editor).toBeFocused();
    await page.keyboard.press('ControlOrMeta+z');
    await expect(restore).toBeVisible();
    const redo = page.getByRole('button', { name: /^(Redo|重做)$/ });
    await expect(redo).toBeEnabled();

    await restore.click();
    const body = editor.locator(':scope > p').last();
    await expect(body).toHaveText('正文，本地补记');
    await expect(redo).toBeDisabled();
    await placeCaret(body);
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect(body).toHaveText('正文，本地补记');
    await page.keyboard.insertText('，继续修改');
    await page.keyboard.press('ControlOrMeta+z');
    await expect(body).toHaveText('正文，本地补记');
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await save(page, slug, base + '，本地补记，继续修改');
    await page.reload();
    expect(await source(page)).toBe(base + '，本地补记，继续修改');
    await expect(restore).toHaveCount(0);
  });

  test('E05 visual image upload inserts a readable image that survives saving and reopening', async ({
    page,
  }) => {
    const initial = 'Image caption';
    const { editor, slug } = await openFixture(page, initial);
    const { id } = await storedPage(page, slug);
    const assetPath = `/assets/${id}/${imageName}`;

    await placeCaret(editor.getByText(initial, { exact: true }));
    await page.keyboard.press('Enter');
    await upload(page, 'image', imageFixture);
    const embedded = editor.getByRole('img', { name: imageName });
    await expectImagePath(embedded, assetPath);
    await expect
      .poll(() => embedded.evaluate((image: HTMLImageElement) => image.naturalWidth))
      .toBeGreaterThan(0);

    await save(page, slug, `${initial}\n\n![${imageName}](${assetPath})`);
    await page.goto(toAppPath(`/${slug}`));
    const shown = page.locator(readingPane).getByRole('img', { name: imageName });
    await expect(shown).toBeVisible();
    await expect
      .poll(() => shown.evaluate((image: HTMLImageElement) => image.naturalWidth))
      .toBeGreaterThan(0);
    const response = await page.request.get(toAppPath(assetPath));
    expect(response.status()).toBe(200);
    expect(await response.body()).toEqual(await readFile(imageFixture));
    const reopened = await reopenEditor(page, slug);
    await expectImagePath(reopened.getByRole('img', { name: imageName }), assetPath);
  });

  test('E07 editing a paragraph preserves protected content and imported Markdown after mode switches and save', async ({
    page,
  }) => {
    const initial = [
      'Draft paragraph',
      '## Imported heading ##',
      '> **Quoted** [relative](./nearby "link title")',
      '4. Parent\n   1. Nested\n5. Next',
      '| Name | Value |\n| :--- | ---: |\n| Item | Two |',
      '  ~~~mermaid\nflowchart LR\nA --> B\n~~~',
      '$$\nE = mc^2\n$$',
      'A <span data-example="source">raw element</span>',
      '[reference]: </attachments/plan.pdf> "Imported attachment"',
    ].join('\n\n');
    const { editor, slug } = await openFixture(page, initial);

    await expect(editor.locator('.visual-editor__protected[contenteditable="false"]')).toHaveCount(
      4,
    );
    await expect(editor.locator('a[data-visual-link]')).toHaveText('relative');
    await expect(editor.getByRole('table')).toBeVisible();
    expect(await source(page)).toBe(initial);

    await page.getByRole('tab', { name: visualName }).click();
    await placeCaret(editor.getByText('Draft paragraph', { exact: true }));
    await page.keyboard.insertText(' revised');
    const expected = initial.replace('Draft paragraph', 'Draft paragraph revised');
    expect(await source(page)).toBe(expected);
    await save(page, slug, expected);

    const reopened = await reopenEditor(page, slug);
    await expect(
      reopened.locator('.visual-editor__protected[contenteditable="false"]'),
    ).toHaveCount(4);
    await expect(reopened.locator('a[data-visual-link]')).toHaveAttribute('title', 'link title');
    expect(await source(page)).toBe(expected);
  });

  test('E08 two manual visual saves retain ordered revisions and show the line diff after reload', async ({
    page,
  }) => {
    const initial = '# Revision sample\n\nDraft line';
    const second = initial.replace('Draft line', 'Draft line reviewed');
    const latest = second.replace('Draft line reviewed', 'Draft line reviewed and approved');
    const { editor, slug } = await openFixture(page, initial);
    const { id } = await storedPage(page, slug);

    await placeCaret(editor.getByText('Draft line', { exact: true }));
    await page.keyboard.insertText(' reviewed');
    expect((await storedPage(page, slug)).content).toBe(initial);
    await save(page, slug, second);
    const firstSave = (await revisions(page, id))[0];

    await placeCaret(editor.getByText('Draft line reviewed', { exact: true }));
    await page.keyboard.insertText(' and approved');
    await save(page, slug, latest);
    const timeline = await revisions(page, id);
    expect(timeline[0].id).not.toBe(firstSave.id);
    expect(timeline[1].id).toBe(firstSave.id);
    expect((await snapshot(page, id, firstSave.id)).content).toBe(second);

    await page.goto(toAppPath(`/${slug}`));
    await page.reload();
    await expect(page.locator(readingPane)).toContainText('Draft line reviewed and approved');
    const drawer = await openHistory(page);
    await expect(
      drawer.getByTestId(`history-sidebar-revision-current-badge-${timeline[0].id}`),
    ).toBeVisible();
    await expect(
      drawer.locator('.page-history__diff-line--removed .page-history__diff-content'),
    ).toHaveText('Draft line reviewed');
    await expect(
      drawer.locator('.page-history__diff-line--added .page-history__diff-content'),
    ).toHaveText('Draft line reviewed and approved');

    await drawer.getByTestId(`history-sidebar-revision-${firstSave.id}`).click();
    await drawer.getByRole('tab', { name: /^(Raw Text|原始文本)$/ }).click();
    await expect(drawer.locator('.page-history__snapshot-content')).toHaveText(second);
  });

  test('E08 visual autosave persists an independent revision that survives editor reload', async ({
    page,
  }) => {
    await setAutoSave(page, true);
    try {
      const initial = 'Autosave fixture';
      const expected = `${initial} changed`;
      const { editor, slug } = await openFixture(page, initial);
      const { id } = await storedPage(page, slug);
      const previous = (await revisions(page, id))[0];

      await placeCaret(editor.getByText(initial, { exact: true }));
      await page.keyboard.insertText(' changed');
      await expect
        .poll(async () => (await storedPage(page, slug)).content, { timeout: 10000 })
        .toBe(expected);
      await expect.poll(async () => (await revisions(page, id))[0].id).not.toBe(previous.id);
      const automaticRevision = (await revisions(page, id))[0];
      expect((await snapshot(page, id, automaticRevision.id)).content).toBe(expected);

      await page.reload();
      await page.getByRole('tab', { name: visualName }).click();
      await expect(editor).toHaveText(expected);
      await expect(page.getByTestId('save-page-button')).toBeDisabled();
    } finally {
      await setAutoSave(page, false);
    }
  });

  test('E08 cancelling an unsaved exit retains the draft and confirming leaves the saved page intact', async ({
    page,
  }) => {
    const initial = 'Saved page';
    const { editor, slug } = await openFixture(page, initial);
    await placeCaret(editor.getByText(initial, { exact: true }));
    await page.keyboard.insertText(' with unsaved changes');
    await expect(page.getByTestId('save-page-button')).toBeEnabled();

    const closeEditor = page.getByTestId('close-editor-button');
    await closeEditor.click();
    await page.getByTestId('unsaved-changes-dialog-button-cancel').click();
    await expect(editor).toHaveText('Saved page with unsaved changes');
    expect((await storedPage(page, slug)).content).toBe(initial);

    await closeEditor.click();
    await page.getByTestId('unsaved-changes-dialog-button-confirm').click();
    await expect(page.locator(readingPane)).toHaveText(initial);
    expect((await storedPage(page, slug)).content).toBe(initial);
  });

  test('E08 restoring a revision recovers attachment bytes and the next visual save retains its manifest', async ({
    page,
  }) => {
    const body = 'Original version';
    const oldName = 'original-notes.txt';
    const newerName = 'revised-notes.txt';
    const oldBytes = Buffer.from('Attachment bytes from the original version\n');
    const newerBytes = Buffer.from('Different bytes from the latest version\n');
    const { editor, slug } = await openFixture(page, body);
    const { id } = await storedPage(page, slug);
    const oldPath = `/assets/${id}/${oldName}`;
    const newerPath = `/assets/${id}/${newerName}`;
    const oldMarkdown = `${body}\n\n[${oldName}](${oldPath})`;

    await placeCaret(editor.getByText(body, { exact: true }));
    await page.keyboard.press('Enter');
    await upload(page, 'attachment', {
      name: oldName,
      mimeType: 'text/plain',
      buffer: oldBytes,
    });
    await expect(editor.locator('a[data-visual-link]')).toHaveText(oldName);
    await save(page, slug, oldMarkdown);
    const originalRevision = (await revisions(page, id))[0];
    expect((await snapshot(page, id, originalRevision.id)).assets.map(({ name }) => name)).toEqual([
      oldName,
    ]);

    expectOk(
      await browserFetch(page, `/api/pages/${id}/assets/${oldName}`, { method: 'DELETE' }),
      'remove the old asset for the new revision',
    );
    const revised = await reopenEditor(page, slug);
    await placeCaret(revised.getByText(body, { exact: true }));
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.insertText('Revised version');
    await page.keyboard.press('Enter');
    await upload(page, 'attachment', {
      name: newerName,
      mimeType: 'text/plain',
      buffer: newerBytes,
    });
    await expect(revised.locator('a[data-visual-link]')).toHaveText(newerName);
    await save(page, slug, `Revised version\n\n[${newerName}](${newerPath})`);
    const newerRevision = (await revisions(page, id))[0];
    expect(newerRevision.id).not.toBe(originalRevision.id);

    await page.goto(toAppPath(`/${slug}`));
    await expect(page.locator(readingPane)).toContainText('Revised version');
    const drawer = await openHistory(page);
    await drawer.getByTestId(`history-sidebar-revision-${originalRevision.id}`).click();
    await drawer.getByRole('tab', { name: /^(Assets|附件)$/ }).click();
    await expect(drawer.getByText(oldName, { exact: true })).toBeVisible();
    const historicalAsset = await page.request.get(
      toAppPath(`/api/pages/${id}/revisions/${originalRevision.id}/assets/${oldName}`),
    );
    expect(historicalAsset.status()).toBe(200);
    expect(await historicalAsset.body()).toEqual(oldBytes);

    const restore = drawer.getByTestId('page-history-drawer-restore');
    await restore.click();
    await page.getByTestId('restore-revision-dialog-button-cancel').click();
    expect((await storedPage(page, slug)).content).toBe(
      `Revised version\n\n[${newerName}](${newerPath})`,
    );
    await restore.click();
    await page.getByTestId('restore-revision-dialog-button-confirm').click();
    await expect.poll(async () => (await storedPage(page, slug)).content).toBe(oldMarkdown);
    await expect.poll(async () => (await revisions(page, id))[0].type).toBe('restore');
    const restored = (await revisions(page, id))[0];
    expect(restored.type).toBe('restore');
    expect(restored.id).not.toBe(originalRevision.id);
    await expect(
      drawer.getByTestId(`history-sidebar-revision-current-badge-${restored.id}`),
    ).toBeVisible();
    const restoredFile = await page.request.get(toAppPath(oldPath));
    expect(restoredFile.status()).toBe(200);
    expect(await restoredFile.body()).toEqual(oldBytes);
    expect((await page.request.get(toAppPath(newerPath))).status()).toBe(404);

    const nextEditor = await reopenEditor(page, slug);
    await placeCaret(nextEditor.getByText(body, { exact: true }));
    await page.keyboard.insertText(' edited');
    await save(page, slug, oldMarkdown.replace(body, `${body} edited`));
    const finalRevision = (await revisions(page, id))[0];
    expect(finalRevision.id).not.toBe(restored.id);
    expect((await snapshot(page, id, finalRevision.id)).assets.map(({ name }) => name)).toEqual([
      oldName,
    ]);
  });
});
