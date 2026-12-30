import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { csrfHeader, loggedIn } from '../helpers/apiContext';
import LoginPage from '../pages/LoginPage';
import { toAppPath } from '../pages/appPath';

for (const role of ['viewer', 'editor'] as const) {
  test('an empty library offers a safe next step for the ' + role, async ({ page }) => {
    const admin = await loggedIn();
    const username = role + randomUUID().slice(0, 8);
    const password = 'Test-' + randomUUID();
    try {
      const created = await admin.post('/api/users', {
        headers: await csrfHeader(admin),
        data: {
          username,
          email: username + '@example.org',
          role,
          password,
        },
      });
      expect(created.ok()).toBeTruthy();
    } finally {
      await admin.dispose();
    }
    let state: 'empty' | 'failed' | 'real' = 'empty';
    // The server seeds a welcome page. Simulate the empty tree without
    // deleting any pages created by the other tests on this worker.
    await page.route('**/api/tree', async (route) => {
      if (state === 'real') return route.continue();
      if (state === 'failed') return route.fulfill({ status: 503, json: { error: 'offline' } });
      return route.fulfill({
        json: { id: 'root', kind: 'section', path: '', title: '', children: [] },
      });
    });
    await page.setViewportSize({ width: 320, height: 740 });
    await new LoginPage(page).loginViaApi(username, password);
    const start = page.getByTestId('library-start');
    const action = start.getByRole('button');
    await expect(start.getByRole('heading')).toHaveText('No documents yet');
    await expect(action).toHaveCount(1);
    if (role === 'editor') {
      await expect(action).toHaveText('Create your first document');
      await action.click();
      await expect(page.getByTestId('add-page-title-input')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(action).toBeFocused();
    } else {
      await expect(action).toHaveText('Refresh list');
      state = 'failed';
      await action.click();
      await expect(start.getByRole('heading')).toHaveText('Could not load the document tree');
      await expect(page.getByTestId('tree-view-action-button-add')).toHaveCount(0);
      state = 'real';
      await action.click();
      await expect(start).toHaveCount(0);
      await expect(page.locator('article')).toBeVisible();
    }
  });
}

test('personal favorites and site pins distinguish duplicate titles and survive folding', async ({
  page,
}) => {
  const username = process.env.E2E_ADMIN_USER || 'admin';
  await new LoginPage(page).loginViaApi(username, process.env.E2E_ADMIN_PASSWORD || 'admin');
  const headers = await csrfHeader(page.request);
  const stamp = randomUUID().slice(0, 8);
  const paths = ['warehouse-' + stamp, 'finance-' + stamp];
  for (const slug of paths) {
    const res = await page.request.post(toAppPath('/api/pages'), {
      headers,
      data: { kind: 'page', parentId: null, title: '报销 SOP ' + stamp, slug },
    });
    expect(res.ok()).toBeTruthy();
    const { id, version } = await res.json();
    expect(
      (
        await page.request.put(toAppPath('/api/pages/' + id + '/pin'), {
          headers,
          data: { version, pinned: true },
        })
      ).ok(),
    ).toBeTruthy();
    expect(
      (await page.request.put(toAppPath('/api/pages/' + id + '/favorite'), { headers })).ok(),
    ).toBeTruthy();
  }
  await page.goto(toAppPath('/' + paths[0]));
  const nav = page.getByTestId('sidebar');
  const tree = nav.locator('.tree-view__nodes .tree-node__link');
  await expect(tree.first()).toBeVisible();
  const order = await tree.allTextContents();
  const currentRow = nav.locator('.tree-view__nodes .tree-node--active');
  await expect(currentRow).toHaveCount(1);
  await expect(currentRow).not.toHaveCSS('box-shadow', 'none');
  for (const [id, label] of [
    ['pinned-section', 'Pinned for everyone'],
    ['favorites-section', 'My favorites'],
  ]) {
    const group = page.getByTestId(id);
    const active = group.locator('a[aria-current="page"]');
    await expect(active).toContainText(paths[0]);
    await expect(active).toHaveAttribute('href', toAppPath('/' + paths[0]));
    const shortcut = group
      .locator('[data-testid="pinned-page-item"], [data-testid="favorite-item"]')
      .filter({ has: page.locator('a[aria-current="page"]') });
    await expect(shortcut).toHaveCSS('box-shadow', 'none');
    await expect(shortcut).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(group).toContainText(paths[1]);
    const toggle = nav.getByRole('button', { name: label, exact: true });
    await toggle.press('Enter');
    await expect(group).toBeHidden();
    await toggle.press('Space');
    await expect(active).toBeVisible();
    expect(await tree.allTextContents()).toEqual(order);
  }
  await page
    .getByTestId('favorites-section')
    .getByRole('link')
    .filter({ hasText: paths[1] })
    .click();
  await expect(page.getByTestId('pinned-section').locator('a[aria-current="page"]')).toContainText(
    paths[1],
  );
});
