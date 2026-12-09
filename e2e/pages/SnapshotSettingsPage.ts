import { Page } from '@playwright/test';
import { toAppPath } from './appPath';

export default class SnapshotSettingsPage {
  constructor(private page: Page) {}

  async goto() {
    await this.page.goto(toAppPath('/settings/snapshots'));
    await this.page
      .getByRole('heading', { name: 'Full Backup', level: 1 })
      .waitFor({ state: 'visible' });
  }

  private snapshotRows() {
    return this.page.locator('.settings__preview', {
      has: this.page.getByRole('link', { name: 'Download' }),
    });
  }

  // Triggers a manual backup and waits for a new row to appear in the
  // snapshot list. The store awaits the create-backup request and reloads
  // the list before the button's own click handler returns, so no separate
  // "still running" state needs to be waited out here.
  async createBackup() {
    const before = await this.snapshotRows().count();
    await this.page.getByRole('button', { name: 'Create backup now' }).click();
    await this.snapshotRows().nth(before).waitFor({ state: 'visible' });
  }

  async downloadLatest() {
    const url = await this.snapshotRows()
      .first()
      .getByRole('link', { name: 'Download' })
      .getAttribute('href');
    if (!url) throw new Error('The latest backup has no download URL');
    const response = await this.page.request.get(url);
    if (!response.ok()) throw new Error(`Backup download failed: HTTP ${response.status()}`);
    return response.body();
  }

  // Restores the most recently created snapshot (the list's first row) and
  // confirms the destructive AlertDialog. Restoring invalidates every
  // session including the caller's own, so wait for the sign-in page and the
  // restore result before the caller signs back in.
  async restoreLatest() {
    const row = this.snapshotRows().first();
    await row.getByRole('button', { name: 'Restore', exact: true }).click();
    await this.confirmAndWaitForLogin();
  }

  async restoreFromUpload(archive: Buffer) {
    const section = this.page.locator('.settings__section', {
      has: this.page.getByRole('heading', { name: 'Restore from Uploaded Backup' }),
    });
    await section.locator('input[type=file]').setInputFiles({
      name: 'backup.zip',
      mimeType: 'application/zip',
      buffer: archive,
    });
    await section.getByRole('button', { name: 'Restore', exact: true }).click();
    await this.confirmAndWaitForLogin();
  }

  private async confirmAndWaitForLogin() {
    const confirmDialog = this.page.getByRole('alertdialog');

    await Promise.all([
      this.page.waitForURL((url) => url.pathname === toAppPath('/login'), { timeout: 60_000 }),
      confirmDialog.getByRole('button', { name: 'Restore', exact: true }).click(),
    ]);
    await this.page
      .getByText('Restore complete. Sign in with an account from the restored backup.')
      .waitFor();
  }
}
