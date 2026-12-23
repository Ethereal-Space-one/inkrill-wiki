import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { adminUser, csrfHeader } from '../helpers/apiContext';
import { loginEditor } from '../helpers/visualEditor';
import { toAppPath } from '../pages/appPath';

const users = toAppPath('/api/users');

test('a confirmed account appears immediately and list retries never repeat the write', async ({
  page,
}) => {
  await loginEditor(page);
  await page.goto(toAppPath('/settings/users'));
  await expect(
    page.getByRole('cell', { name: adminUser, exact: true }).and(page.locator('td:first-child')),
  ).toBeVisible();
  const name = 'created' + randomUUID().slice(0, 8);
  const email = name + '@example.org';
  const requests: string[] = [];
  let release!: () => void;
  const paused = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/api/users', async (route) => {
    const method = route.request().method();
    requests.push(method);
    if (method === 'GET' && requests.length <= 3) {
      await paused;
      return route.fulfill({ status: 503, json: { message: 'List unavailable' } });
    }
    await route.continue();
  });
  await page.getByRole('button', { name: 'New User' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.locator('[name="username"]').fill(name);
  await dialog.locator('[name="email"]').fill(email);
  await dialog.locator('[name="new-password"]').fill(randomUUID());
  const created = page.waitForResponse(
    (r) => new URL(r.url()).pathname === users && r.request().method() === 'POST',
  );
  await page.getByTestId('user-form-dialog-button-confirm').click();
  const response = await created;
  expect(response.status()).toBe(201);
  const { id } = await response.json();
  const row = page.getByRole('cell', { name, exact: true });
  const warning = page.getByTestId('user-list-warning');
  const retry = page.getByTestId('user-list-retry');
  try {
    try {
      await expect(dialog).toBeHidden();
      await expect(row).toBeVisible();
      await expect(page.getByText('User saved successfully', { exact: true })).toBeVisible();
    } finally {
      release();
    }
    await expect(warning).toBeVisible();
    await expect(row).toBeVisible();
    await retry.click();
    await expect(retry).toBeEnabled();
    await expect(warning).toBeVisible();
    await retry.click();
    await expect(warning).toBeHidden();
    await expect(row).toHaveCount(1);
    expect(requests).toEqual(['POST', 'GET', 'GET', 'GET']);
    const all = (await (await page.request.get(users)).json()) as {
      username: string;
      id: string;
    }[];
    expect(all.filter((u) => u.username === name).map((u) => u.id)).toEqual([id]);
  } finally {
    const removed = await page.request.delete(users + '/' + id, {
      headers: await csrfHeader(page.request),
    });
    expect(removed.status()).toBe(204);
  }
});

test('a rejected creation keeps the form open and does not report a refresh failure', async ({
  page,
}) => {
  await loginEditor(page);
  await page.goto(toAppPath('/settings/users'));
  await expect(
    page.getByRole('cell', { name: adminUser, exact: true }).and(page.locator('td:first-child')),
  ).toBeVisible();
  const methods: string[] = [];
  await page.route('**/api/users', (route) => {
    methods.push(route.request().method());
    return route.fulfill({ status: 400, json: { message: 'Creation rejected' } });
  });
  await page.getByRole('button', { name: 'New User' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.locator('[name="username"]').fill('rejected');
  await dialog.locator('[name="email"]').fill('rejected@example.org');
  await dialog.locator('[name="new-password"]').fill(randomUUID());
  const save = page.getByTestId('user-form-dialog-button-confirm');
  await save.click();
  await expect(page.getByText('Creation rejected', { exact: true })).toBeVisible();
  await expect(dialog).toBeVisible();
  await expect(save).toBeEnabled();
  await expect(page.getByTestId('user-list-warning')).toHaveCount(0);
  await expect(page.getByRole('cell', { name: 'rejected', exact: true })).toHaveCount(0);
  expect(methods).toEqual(['POST']);
});
