import { Page, expect, test } from '@playwright/test';
import {
  createPageViaApi,
  loggedIn,
  setAlwaysShowToc,
  uploadAttachmentViaApi,
} from '../helpers/apiContext';
import LoginPage from '../pages/LoginPage';
import EditPage from '../pages/EditPage';
import ViewPage from '../pages/ViewPage';
import { toAppPath } from '../pages/appPath';

// The right-hand page panel lists the page's headings, its highlights and its
// attachments as separate sections (ADR-0021). These cover how they combine
// with the instance-wide "always show TOC" setting.

const user = process.env.E2E_ADMIN_USER || 'admin';
const password = process.env.E2E_ADMIN_PASSWORD || 'admin';
const fileName = 'notes.txt';
const inline = process.env.E2E_INLINE_EDITING === '1' && process.env.E2E_COLLABORATION === '1';

async function openPanelPage(page: Page, slug: string) {
  await page.goto(toAppPath('/' + slug));
  if (inline) {
    // The first frame is the reader. Verify the mounted editor instead.
    await expect(page.getByTestId('live-status')).toHaveAttribute('data-status', 'saved', {
      timeout: 12000,
    });
    await expect(page.locator('article .live-editor')).toBeVisible();
  }
}

// A page with one heading below the title: too few for the TOC by default.
async function createShortPageWithAttachment(prefix: string) {
  const api = await loggedIn();
  const slug = `${prefix}-${Date.now()}`;
  const id = await createPageViaApi(api, {
    title: 'Panel Page',
    slug,
    content: '# Panel Page\n\n## Only Section\n\nText.\n',
  });
  await uploadAttachmentViaApi(api, id, fileName);
  await api.dispose();
  return slug;
}

test.afterEach(async () => {
  await setAlwaysShowToc(false);
});

test('attachments keep the side panel open when the TOC is hidden', async ({ page }) => {
  const slug = await createShortPageWithAttachment('panel-attachments-only');

  await new LoginPage(page).loginViaApi(user, password);
  await new ViewPage(page).expectUserLoggedIn();
  await openPanelPage(page, slug);
  await expect(page.locator(inline ? 'article .live-editor h1' : 'article>h1')).toHaveText(
    'Panel Page',
  );

  const panel = page.getByTestId('toc-side-panel');
  await expect(panel).toBeVisible();
  // Titled after the attachments, no headings and no second section header.
  await expect(panel.getByText('On this page')).toHaveCount(0);
  await expect(panel.getByText('Attached Media')).toHaveCount(1);
  await expect(panel.locator('[data-testid^="toc-entry-"]')).toHaveCount(0);

  const link = page.getByTestId(`toc-download-${fileName}`);
  await expect(link).toHaveAttribute('download', fileName);
  await expect(link).toHaveAttribute('title', fileName);
  await expect(link).toHaveAttribute('href', new RegExp(`/assets/.+/${fileName}$`));
});

test('the side panel lists headings first, then the attachments under their own header', async ({
  page,
}) => {
  const slug = await createShortPageWithAttachment('panel-both');
  await setAlwaysShowToc(true);

  await new LoginPage(page).loginViaApi(user, password);
  await new ViewPage(page).expectUserLoggedIn();
  await openPanelPage(page, slug);
  await expect(page.locator(inline ? 'article .live-editor h1' : 'article>h1')).toHaveText(
    'Panel Page',
  );

  const panel = page.getByTestId('toc-side-panel');
  await expect(panel.getByText('On this page')).toHaveCount(1);
  const list = page.getByTestId('toc-side-panel-list');
  // Order: headings, the "Attached Media" header, then the download.
  await expect(list.locator('li')).toHaveText([
    'Panel Page',
    'Only Section',
    'Attached Media',
    fileName,
  ]);
  await expect(page.getByTestId('toc-entry-only-section')).toBeVisible();
});

test('the dropdown below the panel breakpoint lists the same sections', async ({ page }) => {
  const slug = await createShortPageWithAttachment('panel-dropdown');
  await setAlwaysShowToc(true);

  await page.setViewportSize({ width: 1024, height: 800 });
  await new LoginPage(page).loginViaApi(user, password);
  await new ViewPage(page).expectUserLoggedIn();
  await openPanelPage(page, slug);
  await expect(page.locator(inline ? 'article .live-editor h1' : 'article>h1')).toHaveText(
    'Panel Page',
  );
  await expect(page.getByTestId('toc-side-panel')).toBeHidden();

  await page.getByRole('button', { name: 'On this page' }).click();
  const menu = page.getByRole('menu');
  await expect(menu.getByText('Attached Media')).toBeVisible();
  await expect(menu.getByTestId(`toc-dropdown-download-${fileName}`)).toHaveAttribute(
    'download',
    fileName,
  );

  await menu.getByTestId('toc-dropdown-entry-only-section').click();
  await expect(page).toHaveURL(/#only-section$/);
});

// Two highlights, the second one far enough down that it starts off screen.
// `==` inside code never becomes a highlight. Without the heading the page has
// no headings at all, so no TOC whatever "always show TOC" is set to.
async function createHighlightsPage(
  prefix: string,
  { withAttachment = false, withHeading = true } = {},
) {
  const api = await loggedIn();
  const slug = `${prefix}-${Date.now()}`;
  const filler = Array.from({ length: 60 }, (_, i) => `Filler paragraph ${i}.`).join('\n\n');
  const id = await createPageViaApi(api, {
    title: 'Highlights Page',
    slug,
    content: [
      ...(withHeading ? ['# Highlights Page'] : []),
      'Intro with ==first mark== and `==not a mark==` code.',
      filler,
      'Near the end, a =r=second mark== in red.',
    ].join('\n\n'),
  });
  if (withAttachment) await uploadAttachmentViaApi(api, id, fileName);
  await api.dispose();
  return slug;
}

test('a page with only highlights shows the panel titled "Highlights"', async ({ page }) => {
  const slug = await createHighlightsPage('panel-highlights-only', { withHeading: false });

  await new LoginPage(page).loginViaApi(user, password);
  await new ViewPage(page).expectUserLoggedIn();
  await openPanelPage(page, slug);
  await expect(page.locator('article mark', { hasText: 'first mark' })).toBeVisible();

  const panel = page.getByTestId('toc-side-panel');
  await expect(panel).toBeVisible();
  await expect(panel.getByText('Highlights', { exact: true })).toHaveCount(1);
  await expect(panel.getByText('On this page')).toHaveCount(0);
  await expect(page.getByTestId('toc-side-panel-list').locator('li')).toHaveText([
    'first mark',
    'second mark',
  ]);

  const urlBefore = page.url();
  const mark = page.locator('article mark', { hasText: 'second mark' });
  await expect(mark).not.toBeInViewport();
  await page.getByTestId('toc-highlight-1').click();
  await expect(mark).toBeInViewport();
  expect(page.url()).toBe(urlBefore);
});

test('the side panel lists headings, then highlights, then attachments', async ({ page }) => {
  const slug = await createHighlightsPage('panel-all-sections', { withAttachment: true });
  await setAlwaysShowToc(true);

  await new LoginPage(page).loginViaApi(user, password);
  await new ViewPage(page).expectUserLoggedIn();
  await openPanelPage(page, slug);
  await expect(page.locator(inline ? 'article .live-editor h1' : 'article>h1')).toHaveText(
    'Highlights Page',
  );

  await expect(page.getByTestId('toc-side-panel-list').locator('li')).toHaveText([
    'Highlights Page',
    'Highlights',
    'first mark',
    'second mark',
    'Attached Media',
    fileName,
  ]);
});

const highlightLabels = (page: Page) => page.locator('[data-testid^="toc-highlight-"]');

async function createPage(prefix: string, title: string, content: string) {
  const api = await loggedIn();
  const slug = `${prefix}-${Date.now()}`;
  await createPageViaApi(api, { title, slug, content });
  await api.dispose();
  return slug;
}

test('the highlights follow in-app navigation between pages', async ({ page }) => {
  const target = await createPage('panel-nav-target', 'Nav Target', 'Only ==target mark== here.');
  const source = await createPage(
    'panel-nav-source',
    'Nav Source',
    `==source one== and ==source two==, then [go](/${target}).`,
  );
  const plain = await createPage('panel-nav-plain', 'Nav Plain', 'No highlights.');

  await new LoginPage(page).loginViaApi(user, password);
  await new ViewPage(page).expectUserLoggedIn();
  await openPanelPage(page, source);
  await expect(highlightLabels(page)).toHaveText(['source one', 'source two']);

  if (inline) {
    await page.locator('article [data-inline-link]', { hasText: 'go' }).click();
    await page.getByTestId('live-link-tools').getByRole('link').click();
  } else {
    await page.locator('article a', { hasText: 'go' }).click();
  }
  await expect(page).toHaveURL(new RegExp(`/${target}$`));
  await expect(highlightLabels(page)).toHaveText(['target mark']);

  await page.goBack();
  await expect(highlightLabels(page)).toHaveText(['source one', 'source two']);

  // An empty outline releases the right pane but keeps history in the subheader.
  await page.evaluate(
    (path) => {
      window.history.pushState({}, '', path);
      window.dispatchEvent(new PopStateEvent('popstate'));
    },
    toAppPath(`/${plain}`),
  );
  await expect(page.locator('article')).toContainText('No highlights.');
  await expect(page.getByTestId('toc-side-panel-list').locator('li')).toHaveCount(0);
  await expect(page.getByTestId('toc-side-panel')).toHaveCount(0);
  await expect(page.getByTestId('toc-dropdown-version-history')).toBeVisible();
});

test('a highlight added in the editor shows up after saving', async ({ page }) => {
  const slug = await createPage('panel-edit', 'Edit Highlights', 'Start ==before==.');

  await new LoginPage(page).loginViaApi(user, password);
  const viewPage = new ViewPage(page);
  await viewPage.expectUserLoggedIn();
  await openPanelPage(page, slug);
  await expect(highlightLabels(page)).toHaveText(['before']);

  if (inline) {
    await page.getByTestId('toolbar-overflow-button').click();
    await page.getByTestId('live-source-menu-item').click();
    const source = page.getByTestId('live-source');
    await source.locator('.cm-line').last().click();
    await page.keyboard.press('End');
    await page.keyboard.insertText('\n\nThen ==after==.');
    await page.getByTestId('live-source-apply').click();
    await expect(source).toBeHidden();
    await expect(page.getByTestId('live-status')).toHaveAttribute('data-status', 'saved');
  } else {
    await viewPage.clickEditPageButton();
    const editPage = new EditPage(page);
    await page.locator('.cm-editor').click();
    await page.keyboard.press('ControlOrMeta+End');
    await editPage.writeContent('\n\nThen ==after==.');
    await editPage.savePage();
    await editPage.closeEditor();
  }

  await expect(highlightLabels(page)).toHaveText(['before', 'after']);
});

test('clicking highlights after async content (math, mermaid, image) hits the right mark', async ({
  page,
}) => {
  const filler = Array.from({ length: 40 }, (_, i) => `Filler ${i}.`).join('\n\n');
  const longText = 'very long highlight '.repeat(20).trim();
  const slug = await createPage(
    'panel-async',
    'Async Highlights',
    [
      '==top mark==',
      '$$\n\\int_0^1 x^2 \\, dx\n$$',
      '```mermaid\ngraph TD; A-->B; B-->C; C-->D;\n```',
      '![img](https://example.invalid/missing.png)',
      filler,
      `==${longText}==`,
      filler,
      ':::collapsed Closed block\nInside ==hidden mark==\n:::',
      '==bottom mark==',
    ].join('\n\n'),
  );

  await new LoginPage(page).loginViaApi(user, password);
  await new ViewPage(page).expectUserLoggedIn();
  await openPanelPage(page, slug);
  await expect(page.locator('article svg').first()).toBeVisible();
  await expect(highlightLabels(page)).toHaveText([
    'top mark',
    longText,
    'hidden mark',
    'bottom mark',
  ]);

  // Long labels are truncated with the full text in the tooltip.
  const longEntry = page.getByTestId('toc-highlight-1');
  await expect(longEntry).toHaveAttribute('title', longText);
  const box = await longEntry.boundingBox();
  const panelBox = await page.getByTestId('toc-side-panel').boundingBox();
  expect(box!.width).toBeLessThanOrEqual(panelBox!.width);

  await page.getByTestId('toc-highlight-3').click();
  await expect(page.locator('article mark', { hasText: 'bottom mark' })).toBeInViewport();

  await page.getByTestId('toc-highlight-1').click();
  await expect(page.locator('article mark', { hasText: 'very long' })).toBeInViewport();

  // A mark inside a closed collapsible: the click opens it and scrolls the
  // mark into view, without errors or a URL change.
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const urlBefore = page.url();
  const details = page.locator('article details', { hasText: 'hidden mark' });
  if (inline) {
    // Switching a protected block to source and back changes the visible
    // highlights without editing the document.
    const block = page.locator('article .live-protected', { hasText: 'hidden mark' });
    const toggle = block.getByTestId('live-toggle-block');
    await block.hover();
    await toggle.click();
    await expect(highlightLabels(page)).toHaveText(['top mark', longText, 'bottom mark']);
    await page.getByTestId('toc-highlight-2').click();
    await expect(page.locator('article mark', { hasText: 'bottom mark' })).toBeInViewport();
    await block.hover();
    await toggle.click();
    await expect(highlightLabels(page)).toHaveText([
      'top mark',
      longText,
      'hidden mark',
      'bottom mark',
    ]);
  }
  await expect(details).not.toHaveAttribute('open');
  await page.getByTestId('toc-highlight-2').click();
  await expect(details).toHaveAttribute('open');
  await expect(page.locator('article mark', { hasText: 'hidden mark' })).toBeInViewport();
  expect(page.url()).toBe(urlBefore);
  expect(errors).toEqual([]);
});

test('the dropdown below the panel breakpoint lists the highlights and scrolls to them', async ({
  page,
}) => {
  const slug = await createHighlightsPage('panel-highlights-dropdown', { withHeading: false });

  await page.setViewportSize({ width: 1024, height: 800 });
  await new LoginPage(page).loginViaApi(user, password);
  await new ViewPage(page).expectUserLoggedIn();
  await openPanelPage(page, slug);
  await expect(page.locator('article mark', { hasText: 'first mark' })).toBeVisible();
  await expect(page.getByTestId('toc-side-panel')).toBeHidden();

  await page.getByRole('button', { name: 'Highlights', exact: true }).click();
  const menu = page.getByRole('menu');
  await expect(menu.locator('[data-testid^="toc-dropdown-highlight-"]')).toHaveText([
    'first mark',
    'second mark',
  ]);

  const mark = page.locator('article mark', { hasText: 'second mark' });
  await expect(mark).not.toBeInViewport();
  await menu.getByTestId('toc-dropdown-highlight-1').click();
  await expect(mark).toBeInViewport();
});

test('history alone leaves the reading column free and returns keyboard focus', async ({
  page,
}) => {
  const slug = await createPage('reader-plain', 'Plain page', '# Plain page\n\nA short page.');
  await page.setViewportSize({ width: 1280, height: 820 });
  await new LoginPage(page).loginViaApi(user, password);
  await new ViewPage(page).expectUserLoggedIn();
  await openPanelPage(page, slug);
  await expect(page.locator(inline ? 'article .live-editor h1' : 'article>h1')).toHaveText(
    'Plain page',
  );
  await expect(page.getByTestId('sidebar-toggle-button')).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByTestId('toc-side-panel')).toHaveCount(0);
  await expect.poll(() => page.locator('article').evaluate((node) => node.clientWidth)).toBe(680);

  const history = page.getByTestId('toc-dropdown-version-history');
  const drawer = page.getByTestId('page-history-drawer');
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 820 });
    await history.press('Enter');
    await expect(drawer).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(drawer).toBeHidden();
    await expect(history).toBeFocused();
  }
});

test('a hidden sidebar skips Tab and reopening search restores the query and focus', async ({
  page,
}) => {
  const slug = await createPage('reader-focus', 'Reader', '# Reader\n\nA short page.');
  await new LoginPage(page).loginViaApi(user, password);
  await new ViewPage(page).expectUserLoggedIn();
  await openPanelPage(page, slug);
  await expect(page.locator(inline ? 'article .live-editor h1' : 'article>h1')).toHaveText(
    'Reader',
  );

  const toggle = page.getByTestId('sidebar-toggle-button');
  const sidebar = page.locator('#sidebar-container');
  await toggle.press('Enter');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(sidebar).toHaveJSProperty('inert', true);
  // Tab backwards from the first action after the sidebar, across its DOM boundary.
  await page.locator('.page-viewer__favorite-toggle').focus();
  await page.keyboard.press('Shift+Tab');
  await expect(sidebar.locator(':focus')).toHaveCount(0);

  const input = page.getByTestId('search-input');
  await toggle.press('ControlOrMeta+Shift+f');
  await expect(input).toBeFocused();
  await input.fill('Reader');
  await toggle.press('Enter');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.press('ControlOrMeta+Shift+f');
  await expect(input).toBeFocused();
  await expect(input).toHaveValue('Reader');

  await page.setViewportSize({ width: 390, height: 820 });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(toggle).toBeFocused();
});

test('the sidebar divider supports keyboard and mouse resizing without losing the desktop width', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await new LoginPage(page).loginViaApi(user, password);
  await new ViewPage(page).expectUserLoggedIn();
  const divider = page.getByTestId('sidebar-resize-handle');
  const sidebar = page.locator('#sidebar-container');
  const toggle = page.getByTestId('sidebar-toggle-button');
  const renderedWidth = () => sidebar.evaluate((node) => node.clientWidth);

  await page.getByTestId('sidebar-tree-tab-button').press('Shift+Tab');
  await expect(page.getByTestId('knowledge-search')).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(sidebar.locator('.app-layout__logo-n-title a')).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(divider).toBeFocused();
  await expect(divider).toHaveCSS('outline-width', '2px');
  await expect(divider).toHaveAttribute('aria-valuemin', '220');
  await expect(divider).toHaveAttribute('aria-valuemax', '800');
  await page.keyboard.press('ArrowRight');
  await expect(divider).toHaveAttribute('aria-valuenow', '355');
  await page.reload();
  await expect.poll(renderedWidth).toBe(355);
  const rect = await divider.boundingBox();
  if (!rect) throw new Error('Sidebar divider is not visible');
  await page.mouse.move(rect.x + 2, rect.y + 100);
  await page.mouse.down();
  await page.mouse.move(rect.x + 22, rect.y + 100);
  await page.mouse.up();
  await expect(divider).toHaveAttribute('aria-valuenow', '375');

  await divider.press('Home');
  await expect.poll(renderedWidth).toBe(220);
  await divider.press('End');
  await expect.poll(renderedWidth).toBe(800);
  await page.setViewportSize({ width: 800, height: 820 });
  await expect(divider).toHaveAttribute('aria-valuemax', '480');
  await expect.poll(renderedWidth).toBe(480);
  await page.setViewportSize({ width: 1280, height: 820 });
  await expect.poll(renderedWidth).toBe(800);
  await divider.press('ArrowLeft');
  await expect(divider).toHaveAttribute('aria-valuenow', '790');
  await page.setViewportSize({ width: 390, height: 820 });
  await expect(divider).toHaveCount(0);
  await expect(toggle).toBeFocused();
  await toggle.press('Enter');
  await expect.poll(renderedWidth).toBe(320);
  await expect(divider).toHaveCount(0);
});

test('history returns to the visible menu or rail even if the viewport changed', async ({
  page,
}) => {
  const slug = await createPage('reader-sections', 'Reader', 'Text with ==one mark==.');
  await page.setViewportSize({ width: 390, height: 820 });
  await new LoginPage(page).loginViaApi(user, password);
  await new ViewPage(page).expectUserLoggedIn();
  await openPanelPage(page, slug);
  const trigger = page.getByRole('button', { name: 'Highlights', exact: true });
  const history = page.getByTestId('toc-version-history');
  const drawer = page.getByTestId('page-history-drawer');
  for (const width of [390, 1440]) {
    await trigger.click();
    await page.getByTestId('toc-dropdown-version-history').click();
    await expect(page.getByRole('menu')).toHaveCount(0);
    await expect(drawer.locator('h2').first()).toBeFocused();
    await page.setViewportSize({ width, height: 820 });
    await page.keyboard.press('Escape');
    await expect(drawer).toBeHidden();
    await expect(width === 390 ? trigger : history).toBeFocused();
  }

  await history.press('Enter');
  await expect(drawer).toBeVisible();
  await page.setViewportSize({ width: 390, height: 820 });
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
});
