import path from 'node:path';
import { type Locator, expect, test } from '@playwright/test';
import {
  adminPassword,
  adminUser,
  createPageViaApi,
  csrfHeader,
  uploadAttachmentViaApi,
} from '../helpers/apiContext';
import LoginPage from '../pages/LoginPage';
import { toAppPath } from '../pages/appPath';

const branding = toAppPath('/api/branding');
const display = toAppPath('/api/admin/settings/display');
const personal = toAppPath('/api/user-settings');
const icon = 'link[rel*="icon"]';

async function loadedImage(image: Locator) {
  await expect(image).toBeVisible();
  await expect
    .poll(() => image.evaluate((element: HTMLImageElement) => element.naturalWidth))
    .toBeGreaterThan(0);
}

test('a draft name stays local, saved branding reaches login and header, and deleting the logo preserves the icon', async ({
  page,
  browser,
}) => {
  await new LoginPage(page).loginViaApi(adminUser, adminPassword);
  const read = async () => (await page.request.get(branding)).json();
  const original = await read();
  test.skip(
    !!original.logoFile || !!original.faviconFile,
    'Requires an isolated site without custom assets',
  );
  const title = 'Reading Room ' + Date.now();
  const header = page.getByRole('link', { name: title, exact: true });
  const field = page.locator('#siteName');
  const save = page.getByRole('button', { name: 'Save Settings', exact: true });
  const preview = page.locator('output[for=siteName]');
  const logo = page.locator('.settings__preview-image');
  const favicon = page.locator('.settings__preview-favicon');
  const file = path.resolve(__dirname, '../assets/upload-test.png');
  const inputs = page.locator('.settings input[type=file]');
  const guest = await browser.newPage({ baseURL: new URL(page.url()).origin });
  const writes: string[] = [];
  page.on('request', (r) => {
    if (new URL(r.url()).pathname === branding && r.method() === 'PUT')
      writes.push(r.postDataJSON().siteName);
  });
  try {
    await page.setViewportSize({ width: 320, height: 840 });
    await page.goto(toAppPath('/settings/branding'));
    await expect(field).toHaveValue(original.siteName);
    await field.fill('   ');
    await expect(save).toBeDisabled();
    await expect(preview).toHaveText('—');
    await field.fill('Discard this draft');
    await expect(preview).toHaveText('Discard this draft');
    await page.setViewportSize({ width: 1365, height: 900 });
    await page.getByTestId('settings-nav-item-display').click();
    await expect(page.getByTestId('display-preview')).toBeVisible();
    await page.getByTestId('settings-nav-item-branding').click();
    await expect(field).toHaveValue('Discard this draft');
    await expect(preview).toHaveText('Discard this draft');
    await expect(page.getByTestId('branding-active-name')).toContainText(original.siteName);
    await page.getByRole('button', { name: 'Discard changes' }).click();
    await expect(field).toHaveValue(original.siteName);
    await page.setViewportSize({ width: 320, height: 840 });
    await field.fill('Reload clears drafts');
    await page.reload();
    await expect(field).toHaveValue(original.siteName);
    expect(writes).toEqual([]);
    await field.fill('  ' + title + '  ');
    await expect(preview).toHaveText(title);
    await expect(header).toHaveCount(0);
    await save.click();
    await expect(field).toHaveValue(title);
    expect(writes).toEqual([title]);
    await inputs.nth(0).setInputFiles(file);
    await loadedImage(logo);
    await inputs.nth(1).setInputFiles(file);
    await loadedImage(favicon);
    const saved = await read();
    expect(saved.logoFile).toBeTruthy();
    expect(saved.faviconFile).toBeTruthy();
    expect(saved.logoFile).not.toBe(saved.faviconFile);
    await page.setViewportSize({ width: 1365, height: 900 });
    await page.reload();
    await loadedImage(header.locator('img'));
    await expect(header.locator('img')).toHaveAttribute(
      'src',
      new RegExp('/branding/' + saved.logoFile),
    );
    await expect(page.locator(icon).first()).toHaveAttribute(
      'href',
      new RegExp('/branding/' + saved.faviconFile),
    );
    await new LoginPage(guest).goto();
    await guest.reload();
    await expect(guest.locator('h1.login__title')).toHaveText(title);
    await loadedImage(guest.getByRole('img', { name: title }));
    await expect(guest.locator(icon).first()).toHaveAttribute(
      'href',
      new RegExp('/branding/' + saved.faviconFile),
    );
    await page.getByRole('button', { name: 'Delete site logo' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete site logo' }).click();
    await expect(logo).toHaveCount(0);
    await page.reload();
    await loadedImage(favicon);
    expect(await read()).toMatchObject({
      siteName: title,
      logoFile: '',
      faviconFile: saved.faviconFile,
    });
    await page.getByRole('button', { name: 'Delete site icon' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete site icon' }).click();
    await expect(favicon).toHaveCount(0);
    await expect(page.locator(icon).first()).toHaveAttribute('href', /\/favicon\.svg/);
    await field.fill(original.siteName);
    await save.click();
    await expect(save).toBeDisabled();
    await expect
      .poll(read)
      .toMatchObject({ siteName: original.siteName, logoFile: '', faviconFile: '' });
  } finally {
    await guest.close();
    const current = await read();
    const headers = await csrfHeader(page.request);
    if (current.logoFile) await page.request.delete(branding + '/logo', { headers });
    if (current.faviconFile) await page.request.delete(branding + '/favicon', { headers });
    if (current.siteName !== original.siteName)
      await page.request.put(branding, { headers, data: { siteName: original.siteName } });
  }
});

test('the display preview follows confirmed page width and groups without changing personal preferences', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await new LoginPage(page).loginViaApi(adminUser, adminPassword);
  const { contentWidth, alwaysShowToc, showPanelHighlights, showPanelAttachments } = await (
    await page.request.get(toAppPath('/api/config'))
  ).json();
  const getPreferences = async () => (await page.request.get(personal)).json();
  const { autoSave } = await getPreferences();
  const put = async (url: string, data: object) => {
    expect(
      (await page.request.put(url, { headers: await csrfHeader(page.request), data })).ok(),
    ).toBeTruthy();
  };
  const slug = 'display-check-' + Date.now();
  const id = await createPageViaApi(page.request, {
    slug,
    title: 'Reading example',
    content: '# Reading example\n\nA paragraph with ==marked text==.',
  });
  await uploadAttachmentViaApi(page.request, id, 'example.txt');
  const preview = page.getByTestId('display-preview');
  const sample = preview.locator('[data-width]');
  const openExample = async (width: string) => {
    await page.goto(toAppPath('/' + slug));
    await expect(page.locator('.page-viewer')).toHaveAttribute('data-content-width', width);
  };
  const attachment = page.getByTestId('toc-side-panel').locator('[data-testid^="toc-download-"]');
  const article = page.locator('.page-viewer__content');
  try {
    await put(personal, { autoSave: false });
    const prefs = await getPreferences();
    expect(prefs.autoSave).toBe(false);
    await put(display, {
      contentWidth: 'default',
      alwaysShowToc: true,
      showPanelHighlights: true,
      showPanelAttachments: true,
    });
    await openExample('default');
    await expect(attachment).toHaveText(['example.txt']);
    const narrow = await article.evaluate((node) => node.clientWidth);
    await page.goto(toAppPath('/settings/display'));
    await expect(sample).toHaveAttribute('data-width', 'default');
    await expect(preview).toContainText('Personal preferences are unchanged');
    await expect(preview.getByText('Attached Media')).toBeVisible();
    const initial = await sample.evaluate((node) => node.clientWidth);
    const width = page.getByTestId('display-content-width-select');
    await width.click();
    await page.getByRole('option', { name: 'Wide', exact: true }).click();
    await expect(sample).toHaveAttribute('data-width', 'wide');
    // The width preview animates after the server confirms the new value.
    await expect.poll(() => sample.evaluate((node) => node.clientWidth)).toBeGreaterThan(initial);
    await page.getByTestId('display-panel-section-attachments-checkbox').click();
    await expect(preview.getByText('Attached Media')).toHaveCount(0);
    await expect(preview.getByText('Highlights')).toBeVisible();
    await page.reload();
    await expect(sample).toHaveAttribute('data-width', 'wide');
    await expect(preview.getByText('Attached Media')).toHaveCount(0);
    await openExample('wide');
    await expect(page.getByTestId('toc-side-panel')).toBeVisible();
    await expect(attachment).toHaveCount(0);
    await expect.poll(() => article.evaluate((node) => node.clientWidth)).toBeGreaterThan(narrow);
    expect(await getPreferences()).toEqual(prefs);
    await page.goto(toAppPath('/settings/account'));
    await expect(page.getByTestId('preferences-autosave-checkbox')).not.toBeChecked();
  } finally {
    await put(display, { contentWidth, alwaysShowToc, showPanelHighlights, showPanelAttachments });
    await put(personal, { autoSave });
  }
});

test('display confirmations stay beside each toggle and leave the next one usable', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await new LoginPage(page).loginViaApi(adminUser, adminPassword);
  const { showSubpageCount, showPanelAttachments } = await (
    await page.request.get(toAppPath('/api/config'))
  ).json();
  const subpages = page.getByTestId('display-subpage-count-checkbox');
  const attachments = page.getByTestId('display-panel-section-attachments-checkbox');
  const feedback = (box: Locator) =>
    page.locator('.settings__field').filter({ has: box }).getByRole('status');
  try {
    await page.goto(toAppPath('/settings/display'));
    await expect(attachments).toBeVisible();
    await page.locator('#scroll-container').evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    await subpages.click();
    await expect(feedback(subpages)).toContainText('Subpage count setting saved');
    await expect(page.locator('[data-sonner-toast]')).toHaveCount(0);
    await expect(attachments).toBeInViewport({ ratio: 1 });
    expect(
      await attachments.evaluate((box) => {
        const b = box.getBoundingClientRect();
        return box.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2));
      }),
    ).toBe(true);
    await attachments.click();
    await expect(feedback(attachments)).toContainText('Page panel setting saved');
    await page.reload();
    await expect(subpages).toBeChecked({ checked: !showSubpageCount });
    await expect(attachments).toBeChecked({ checked: !showPanelAttachments });
  } finally {
    const result = await page.request.put(display, {
      headers: await csrfHeader(page.request),
      data: { showSubpageCount, showPanelAttachments },
    });
    expect(result.ok()).toBe(true);
  }
});
