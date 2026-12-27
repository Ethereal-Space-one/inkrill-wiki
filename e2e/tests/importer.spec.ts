import path from 'path';
import test, { expect } from '@playwright/test';
import { browserFetch, expectOk, pageByPathUrl } from '../helpers/api';
import EditPage from '../pages/EditPage';
import ImporterPage from '../pages/ImporterPage';
import { toAppPath } from '../pages/appPath';
import LoginPage from '../pages/LoginPage';
import ViewPage from '../pages/ViewPage';

const user = process.env.E2E_ADMIN_USER || 'admin';
const password = process.env.E2E_ADMIN_PASSWORD || 'admin';
const importZipPath = path.resolve(__dirname, '../../internal/importer/fixtures/fixture-1.zip');
const importZipFileName = 'fixture-1.zip';
const importMetadataZipPath = path.resolve(
  __dirname,
  '../../internal/importer/fixtures/import-metadata.zip',
);
const importMetadataZipFileName = 'import-metadata.zip';
const importedMetadataPagePath = '/imported-metadata-page';

async function expectViewerPropertyRow(
  page: import('@playwright/test').Page,
  key: string,
  value: string,
) {
  const row = page
    .locator('.page-metadata__prop-row')
    .filter({
      has: page.locator('.page-metadata__prop-key', { hasText: key }),
    })
    .filter({
      has: page.locator('.page-metadata__prop-value', { hasText: value }),
    });
  await expect(row).toBeVisible();
}

type ImportedPage = {
  content: string;
  frontmatterFields: { path: string[]; type: string; value: string; editable: boolean }[];
};

test.describe('Importer', () => {
  test.beforeEach(async ({ page }) => {
    const loginPage = new LoginPage(page);
    await loginPage.loginViaApi(user, password);

    const viewPage = new ViewPage(page);
    await viewPage.expectUserLoggedIn();
  });

  test('create-and-clear-import-plan-from-zip', async ({ page }) => {
    const importerPage = new ImporterPage(page);
    await importerPage.goto();
    await importerPage.clearImportPlanIfPresent();

    await importerPage.uploadZip(importZipPath, importZipFileName);
    await importerPage.createImportPlan();

    await importerPage.expectPlanStatus('Planned');
    await importerPage.expectPlanItemCount(3);
    await expect(page.locator('.importer dl dd')).toHaveCount(3);
    await expect(page.locator('.importer tbody tr').first()).toBeInViewport();
    await expect(page.getByRole('cell', { name: 'Page', exact: true }).first()).toBeVisible();
    await importerPage.expectPlanContainsSourcePath('home.md');
    await importerPage.expectPlanContainsSourcePath('features/index.md');
    await importerPage.expectPlanContainsSourcePath('features/mermaind.md');

    await importerPage.clearImportPlan();
  });

  test('planning omissions remain visible alongside successful imports after reload', async ({
    page,
  }) => {
    const importerPage = new ImporterPage(page);
    await importerPage.goto();
    await importerPage.clearImportPlanIfPresent();
    const zip = path.resolve(__dirname, '../../internal/importer/fixtures/import-partial.zip');
    await importerPage.uploadZip(zip, 'import-partial.zip');
    await page.getByRole('button', { name: 'Preview import plan' }).click();
    const warning = page.locator('.importer [role="alert"]');
    await expect(warning).toContainText('!!!/a.md');
    await expect(warning).toContainText('Invalid page path');
    await importerPage.expectPlanItemCount(1);
    await importerPage.executeImportPlan();
    const summary = page.locator('.importer [role="status"]');
    await expect(summary).toContainText('excluded from the import plan');
    await page.reload();
    await expect(summary).toContainText('excluded from the import plan');
    await expect(warning).toContainText('!!!/a.md');
    const open = page.getByRole('link', { name: 'Open page ok', exact: true });
    await expect(open).toHaveAttribute('href', toAppPath('/ok'));
    await importerPage.startNewImport();
  });

  test('conflicting destinations block import before the first write', async ({ page }) => {
    const importerPage = new ImporterPage(page);
    await importerPage.goto();
    await importerPage.clearImportPlanIfPresent();
    const zip = path.resolve(__dirname, '../../internal/importer/fixtures/import-conflict.zip');
    await importerPage.uploadZip(zip, 'import-conflict.zip');
    await page.getByRole('button', { name: 'Preview import plan' }).click();
    const warning = page.locator('.importer [role="alert"]');
    await expect(warning).toContainText('Review Page.md');
    await expect(warning).toContainText('review-page.md');
    await expect(warning.locator('code')).toHaveText('review-page');
    await expect(page.getByRole('button', { name: /^Confirm import/ })).toBeDisabled();
    const execution = await browserFetch(page, '/api/import/execute', { method: 'POST' });
    expect(execution.status).toBe(409);
    expect((await browserFetch(page, pageByPathUrl('review-page'))).status).toBe(404);
    await importerPage.clearImportPlan();
    await expect(page.getByRole('button', { name: 'Preview import plan' })).toBeDisabled();
  });

  test('a reviewed plan can rename a page and skip the other colliding file', async ({ page }) => {
    const importerPage = new ImporterPage(page);
    await importerPage.goto();
    await importerPage.clearImportPlanIfPresent();
    const zip = path.resolve(__dirname, '../../internal/importer/fixtures/import-conflict.zip');
    await importerPage.uploadZip(zip, 'import-conflict.zip');
    await page.getByRole('button', { name: 'Preview import plan' }).click();
    const slug = page.getByRole('textbox', { name: 'Page slug for Review Page.md', exact: true });
    await slug.fill('../invalid');
    await expect(page.getByRole('button', { name: /^Confirm import/ })).toBeDisabled();
    const renamed = 'review-renamed-' + Date.now();
    await slug.fill(renamed);
    await expect(page.getByRole('button', { name: 'Confirm import of 2 pages' })).toBeEnabled();
    await page.getByRole('checkbox', { name: 'Skip review-page.md', exact: true }).check();
    await expect(
      page.getByRole('button', { name: 'Confirm import of 1 page', exact: true }),
    ).toBeEnabled();
    await importerPage.executeImportPlan();
    expect((await browserFetch(page, pageByPathUrl(renamed))).status).toBe(200);
    expect((await browserFetch(page, pageByPathUrl('review-page'))).status).toBe(404);
    const current = expectOk(
      await browserFetch<{ execution_result: { imported_count: number; skipped_count: number } }>(
        page,
        '/api/import/plan',
      ),
      'read completed import',
    );
    expect(current.execution_result).toMatchObject({ imported_count: 1, skipped_count: 1 });
    const skipped = page.getByRole('row').filter({ hasText: 'review-page.md' });
    await expect(skipped).toContainText('Skipped during review');
    await expect(skipped.getByRole('link')).toHaveCount(0);
    const imported = page.getByRole('row').filter({ hasText: 'Review Page.md' });
    await expect(imported.getByRole('cell', { name: renamed, exact: true })).toBeVisible();
    const open = imported.getByRole('link', { name: 'Open page ' + renamed });
    await expect(open).toHaveAttribute('href', toAppPath('/' + renamed));
    await open.click();
    await expect(page.locator('.page-viewer__content')).toContainText('First body');
    await page.goBack();
    await expect(open).toBeVisible();
    await expect(page.getByText(/Imported pages and attachments are kept/)).toBeVisible();
    // The library root immediately redirects to its first document. Verify
    // the settled destination, not the transient URL between renders.
    const tree = expectOk(
      await browserFetch<{ children: { id: string; path: string }[] }>(page, '/api/tree'),
      'read library after import',
    );
    const first = tree.children[0];
    await importerPage.closeAndClear();
    await expect(page).toHaveURL(
      (url) => decodeURIComponent(url.pathname) === toAppPath('/' + first.path),
    );
    await expect(page.getByTestId('tree-node-link-' + first.id)).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect((await browserFetch(page, pageByPathUrl(renamed))).status).toBe(200);
  });

  test('can-start-a-new-import-after-successful-import', async ({ page }) => {
    const importerPage = new ImporterPage(page);
    await importerPage.goto();
    await importerPage.clearImportPlanIfPresent();

    await importerPage.uploadZip(importZipPath, importZipFileName);
    await importerPage.createImportPlan();
    await importerPage.executeImportPlan();

    await importerPage.startNewImport();
  });

  test('close-and-clear-removes-completed-import-state', async ({ page }) => {
    const importerPage = new ImporterPage(page);
    await importerPage.goto();
    await importerPage.clearImportPlanIfPresent();

    await importerPage.uploadZip(importZipPath, importZipFileName);
    await importerPage.createImportPlan();
    await importerPage.executeImportPlan();

    await importerPage.closeAndClear();
    await importerPage.goto();
    await importerPage.expectNoStoredPlan();
  });

  test('editing an imported property preserves typed and nested YAML', async ({ page }) => {
    const importerPage = new ImporterPage(page);
    await importerPage.goto();
    await importerPage.clearImportPlanIfPresent();

    await importerPage.uploadZip(importMetadataZipPath, importMetadataZipFileName);
    await importerPage.createImportPlan();
    await importerPage.executeImportPlan();

    const viewPage = new ViewPage(page);
    await viewPage.goto(importedMetadataPagePath);
    const inline = process.env.E2E_INLINE_EDITING === '1';
    if (inline) await page.getByTestId('document-info').click();

    await expect(
      page.locator('.page-metadata__tag-chip').filter({ hasText: 'imported-e2e-tag' }),
    ).toBeVisible();
    await expect(
      page.locator('.page-metadata__tag-chip').filter({ hasText: 'docs-import' }),
    ).toBeVisible();

    const propsToggle = page.locator('.page-metadata__props-toggle');
    await propsToggle.waitFor({ state: 'visible' });
    await propsToggle.click();

    await expectViewerPropertyRow(page, 'status', 'published');
    await expectViewerPropertyRow(page, 'owner', 'importer-e2e');

    const url = pageByPathUrl(importedMetadataPagePath.slice(1));
    const before = expectOk(await browserFetch<ImportedPage>(page, url), 'load imported page');
    expect(before.frontmatterFields).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: ['workflow', 'policy', 'owner'], value: 'nested-owner' }),
        expect.objectContaining({ path: ['workflow.policy.owner'], value: 'literal-owner' }),
        expect.objectContaining({ path: ['workflow', 'policy', 'approved'], type: 'boolean' }),
        expect.objectContaining({
          path: ['workflow', 'policy', 'sequence'],
          type: 'number',
          value: '9007199254740993',
        }),
        expect.objectContaining({
          path: ['workflow', 'policy', 'review_days'],
          type: 'list',
          editable: false,
        }),
      ]),
    );

    if (inline) await page.keyboard.press('Escape');
    const editPage = new EditPage(page);
    if (inline) {
      await expect(page.getByTestId('live-status')).toHaveAttribute('data-status', 'saved');
      await page.getByTestId('toolbar-overflow-button').click();
      await page.getByTestId('live-details-menu-item').click();
      await expect(page.getByTestId('page-frontmatter-protected')).toBeVisible();
      const integer = page.locator(
        'input[data-testid^="page-frontmatter-field-value-"][value="9007199254740993"]',
      );
      await integer.fill('invalid');
      await page.getByTestId('page-details-save').click();
      await expect(
        page.locator('[data-testid^="page-frontmatter-field-value-"][aria-invalid=true]'),
      ).toBeFocused();
      expect(expectOk(await browserFetch<ImportedPage>(page, url), 'check invalid edit')).toEqual(
        before,
      );
      await page
        .locator('[data-testid^="page-frontmatter-field-value-"][aria-invalid=true]')
        .fill('9007199254740993');
    } else {
      await viewPage.clickEditPageButton();
      await editPage.openFrontmatterPanel();
    }

    await expect(
      page.locator('.page-frontmatter-panel__chip').filter({ hasText: 'imported-e2e-tag' }),
    ).toBeVisible();
    await expect(
      page.locator('.page-frontmatter-panel__chip').filter({ hasText: 'docs-import' }),
    ).toBeVisible();

    const owner = page.locator(
      'input[data-testid^="page-frontmatter-field-value-"][value="importer-e2e"]',
    );
    await owner.fill('Chen');
    if (inline) {
      await page.getByTestId('page-details-save').click();
      await expect(page.getByTestId('page-details')).toBeHidden();
    } else {
      await editPage.savePage();
      await editPage.closeEditor();
    }

    const after = expectOk(await browserFetch<ImportedPage>(page, url), 'reload edited page');
    expect(after.content).toBe(before.content);
    expect(after.frontmatterFields).toEqual(
      before.frontmatterFields.map((field) =>
        field.path.length === 1 && field.path[0] === 'owner' ? { ...field, value: 'Chen' } : field,
      ),
    );
  });
});
