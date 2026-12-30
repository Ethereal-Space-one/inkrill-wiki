import { getRestoreStatus, type RestoreStatus } from '@/lib/api/restore'
import { useRestoreStore } from '@/stores/restore'
import { useSnapshotStore } from '@/stores/snapshot'
import { useUserSettingsStore } from '@/stores/userSettings'
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import SnapshotSettings from './SnapshotSettings'

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}))

vi.mock('@/lib/api/restore', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api/restore')>()),
  getRestoreStatus: vi.fn(),
}))

const needsIntervention: RestoreStatus = {
  running: false,
  phase: null,
  done: true,
  needsIntervention: true,
  requiresLogin: true,
}

beforeEach(() => {
  vi.resetAllMocks()
  useSnapshotStore.setState({
    statusError: '',
    listFailed: false,
    loadStatus: vi.fn(async () => {}),
    loadList: vi.fn(async () => {}),
  })
})

afterEach(() => {
  // Unmount before reinstating live API actions; effects must not leak into the next test.
  cleanup()
  useSnapshotStore.setState(useSnapshotStore.getInitialState(), true)
  useRestoreStore.setState(useRestoreStore.getInitialState(), true)
  useUserSettingsStore.setState(useUserSettingsStore.getInitialState(), true)
})

it('distinguishes same-minute and same-second backups in the list and both confirmations', () => {
  vi.mocked(getRestoreStatus).mockResolvedValue({
    running: false,
    phase: null,
    done: false,
  })
  useUserSettingsStore.setState({ dateFormat: 'iso', timeFormat: '24h' })
  const date = new Date('2026-12-10T15:20:32')
  const chosen = 'snapshot-20261210-072732-2'
  const remove = vi.fn()
  const trigger = vi.fn()
  useSnapshotStore.setState({
    enabled: true,
    remove,
    snapshots: [
      { id: chosen, createdAt: date.toISOString(), sizeBytes: 1024 },
      {
        id: 'snapshot-20261210-072732',
        createdAt: date.toISOString(),
        sizeBytes: 1024,
      },
      {
        id: 'snapshot-20261210-072731',
        createdAt: new Date(date.getTime() - 1000).toISOString(),
        sizeBytes: 1024,
      },
    ],
  })
  useRestoreStore.setState({ trigger })
  render(<SnapshotSettings />)

  const row = screen.getByRole('group', { name: chosen })
  expect(within(row).getByText(chosen)).toBeVisible()
  expect(screen.getByText('snapshot-20261210-072732')).toBeVisible()
  expect(screen.getByText(/15:20:31/)).toBeVisible()
  const stamp = row.querySelector('time')!
  expect(stamp).toHaveAttribute('datetime', date.toISOString())
  expect(stamp).toHaveTextContent(/2026-12-10 15:20:32 UTC[+-]\d\d:\d\d/)
  for (const name of ['Restore', 'Delete']) {
    fireEvent.click(within(row).getByRole('button', { name }))
    const dialog = screen.getByRole('alertdialog')
    expect(within(dialog).getByText(chosen)).toBeVisible()
    expect(dialog.querySelector('time')?.textContent).toBe(stamp.textContent)
    expect(within(dialog).getByText(/KiB/)).toBeVisible()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
  }
  expect(trigger).not.toHaveBeenCalled()
  expect(remove).not.toHaveBeenCalled()
})

it('uses the preferred clock and avoids presenting an invalid metadata timestamp', () => {
  vi.mocked(getRestoreStatus).mockResolvedValue({
    running: false,
    phase: null,
    done: false,
  })
  useUserSettingsStore.setState({ dateFormat: 'dmy_dot', timeFormat: '12h' })
  const createdAt = '2026-10-17T15:03:07'
  useSnapshotStore.setState({
    enabled: true,
    lastSnapshotAt: createdAt,
    snapshots: [
      { id: 'healthy', createdAt, sizeBytes: 1024 },
      {
        id: 'unreadable',
        createdAt: '0001-01-01T00:00:00Z',
        sizeBytes: 0,
        archiveIssue: 'metadata',
      },
    ],
  })
  render(<SnapshotSettings />)
  expect(screen.getAllByText(/17\.10\.2026 3:03:07 PM/)).toHaveLength(2)
  const invalid = screen.getByRole('group', { name: 'unreadable' })
  expect(within(invalid).getByText('unreadable')).toBeVisible()
  expect(invalid.querySelector('time')).toBeNull()
  expect(
    within(invalid).getByRole('button', { name: 'Restore' }),
  ).toBeDisabled()
})

it('shows the offline restore command even when there are no saved backups', () => {
  vi.mocked(getRestoreStatus).mockResolvedValue({
    running: false,
    phase: null,
    done: false,
  })
  useSnapshotStore.setState({ enabled: true, snapshots: [] })
  render(<SnapshotSettings />)

  expect(screen.getByText('No backups yet.')).toBeVisible()
  expect(
    screen.getByText(
      /stop the service and keep a copy of the current data directory/,
    ),
  ).toBeVisible()
  expect(
    screen.getByText('./inkrill --data-dir ./data restore-snapshot backup.zip'),
  ).toBeVisible()
  expect(screen.getByText('.\\inkrill.exe')).toBeVisible()
})

it('offers the restart action after the administrator signs back in', async () => {
  vi.mocked(getRestoreStatus).mockResolvedValue(needsIntervention)
  render(<SnapshotSettings />)

  expect(
    await screen.findByRole('button', { name: 'Restart server now' }),
  ).toBeEnabled()
  expect(getRestoreStatus).toHaveBeenCalledWith()
})

it('ignores an older intervention result if a new restore has started', async () => {
  let complete: (status: RestoreStatus) => void = () => {}
  vi.mocked(getRestoreStatus).mockImplementation(
    () => new Promise((resolve) => (complete = resolve)),
  )
  render(<SnapshotSettings />)

  await act(async () => {
    useRestoreStore.setState({ isLoading: true, phase: 'validating' })
    complete(needsIntervention)
  })

  expect(
    screen.queryByRole('button', { name: 'Restart server now' }),
  ).toBeNull()
  expect(screen.getByText('Validating backup')).toBeVisible()
})

it('keeps an unavailable record visible without offering its ZIP or restore action', () => {
  vi.mocked(getRestoreStatus).mockResolvedValue({
    running: false,
    phase: null,
    done: false,
  })
  useSnapshotStore.setState({
    enabled: true,
    snapshots: [
      {
        id: 'snapshot-missing',
        createdAt: '2026-12-10T10:05:01Z',
        sizeBytes: 20,
        archiveIssue: 'missing',
      },
      { id: 'snapshot-ok', createdAt: '2026-12-10T10:05:00Z', sizeBytes: 10 },
    ],
  })
  render(<SnapshotSettings />)
  const bad = screen.getByText('ZIP file missing').closest('.settings__preview')
  expect(bad?.querySelector('a')).toBeNull()
  expect(screen.getByRole('button', { name: 'Download' })).toBeDisabled()
  expect(screen.getByRole('link', { name: 'Download' })).toHaveAttribute(
    'href',
    expect.stringContaining('/snapshot/snapshot-ok/download'),
  )
  const restores = screen.getAllByRole('button', { name: 'Restore' })
  expect(restores[0]).toBeDisabled()
  expect(restores[1]).toBeEnabled()
})

it('does not confuse a failed list with an empty list', () => {
  vi.mocked(getRestoreStatus).mockResolvedValue({
    running: false,
    phase: null,
    done: false,
  })
  useSnapshotStore.setState({ enabled: true, listFailed: true })
  render(<SnapshotSettings />)
  expect(screen.getByRole('alert')).toHaveTextContent(/Backup list unavailable/)
  expect(screen.queryByText('No backups yet.')).toBeNull()
  expect(screen.getByRole('button', { name: 'Refresh list' })).toBeEnabled()
})

it('blocks destructive actions for an issue from a newer server', () => {
  vi.mocked(getRestoreStatus).mockResolvedValue({
    running: false,
    phase: null,
    done: false,
  })
  useSnapshotStore.setState({
    enabled: true,
    snapshots: [
      {
        id: 'snapshot-future',
        createdAt: '2026-12-10T10:05:01Z',
        sizeBytes: 20,
        // @ts-expect-error A newer API can add issue codes the client does not know yet.
        archiveIssue: 'future_issue',
      },
    ],
  })
  render(<SnapshotSettings />)
  expect(screen.getByText('ZIP file cannot be opened')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Download' })).toBeDisabled()
  expect(screen.getByRole('button', { name: 'Delete' })).toBeDisabled()
  expect(screen.getAllByRole('button', { name: 'Restore' })[0]).toBeDisabled()
})

it('offers status retry rather than calling the feature disabled when status is unavailable', async () => {
  vi.mocked(getRestoreStatus).mockResolvedValue({
    running: false,
    phase: null,
    done: false,
  })
  const loadStatus = vi.fn(async () => {})
  useSnapshotStore.setState({
    loadStatus,
    enabled: false,
    statusError: 'offline',
  })
  render(<SnapshotSettings />)
  expect(screen.getByRole('alert')).toHaveTextContent('offline')
  expect(screen.queryByText('Disabled')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Retry status check' }))
  expect(loadStatus).toHaveBeenCalledTimes(2)
  await waitFor(() =>
    expect(useSnapshotStore.getState().loadList).toHaveBeenCalledTimes(2),
  )
})

it('confirms a completed backup with a new timestamp', async () => {
  vi.mocked(getRestoreStatus).mockResolvedValue({
    running: false,
    phase: null,
    done: false,
  })
  useSnapshotStore.setState({
    enabled: true,
    lastSnapshotAt: '2026-08-09T12:00:00Z',
    triggerNow: async () => {
      useSnapshotStore.setState({ lastSnapshotAt: '2026-08-09T13:00:00Z' })
    },
  })
  render(<SnapshotSettings />)
  fireEvent.click(screen.getByRole('button', { name: 'Create backup now' }))
  await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1))
  expect(toast.warning).not.toHaveBeenCalled()
})

it.each(['failed', 'unconfirmed', 'unchanged'])(
  'does not report success for an accepted job that ended %s',
  async (outcome) => {
    vi.mocked(getRestoreStatus).mockResolvedValue({
      running: false,
      phase: null,
      done: false,
    })
    useSnapshotStore.setState({
      enabled: true,
      lastSnapshotAt: '2026-08-09T12:00:00Z',
      triggerNow: async () => {
        useSnapshotStore.setState({
          isRunning: outcome === 'unconfirmed',
          lastError: outcome === 'failed' ? 'disk full' : '',
        })
      },
    })
    render(<SnapshotSettings />)
    fireEvent.click(screen.getByRole('button', { name: 'Create backup now' }))
    await waitFor(() =>
      expect(
        outcome === 'failed' ? toast.error : toast.warning,
      ).toHaveBeenCalledTimes(1),
    )
    expect(toast.success).not.toHaveBeenCalled()
  },
)

it('shows one heading with the backup status and describes the scope of both types of restore', () => {
  vi.mocked(getRestoreStatus).mockResolvedValue({
    running: false,
    phase: null,
    done: false,
  })
  useSnapshotStore.setState({
    enabled: true,
    retentionCount: 4,
    snapshots: [
      { id: 'archive-June', sizeBytes: 20, createdAt: '2026-06-01T00:00:00Z' },
    ],
  })
  render(<SnapshotSettings />)
  expect(
    screen.getByRole('heading', { name: 'Full Backup' }).parentElement,
  ).toHaveTextContent('Enabled')
  expect(screen.getByText('Keeping the 4 most recent backups')).toBeVisible()
  expect(
    screen.getByRole('button', { name: 'Create backup now' }),
  ).toHaveAccessibleDescription(/accounts and TOTP secrets/)
  expect(screen.getByRole('group', { name: 'archive-June' })).toBeVisible()
  const actions = screen.getAllByRole('button', { name: 'Restore' })
  expect(actions).toHaveLength(2)
  for (const action of actions) {
    expect(action).toHaveAccessibleDescription(
      /without a comments database clears current comments and notifications/,
    )
    expect(action).toHaveAccessibleDescription(/Existing sign-in sessions end/)
  }
})

it('clears the uploaded backup without restoring and returns focus to the file chooser', () => {
  vi.mocked(getRestoreStatus).mockResolvedValue({
    running: false,
    phase: null,
    done: false,
  })
  useSnapshotStore.setState({ enabled: true })
  const triggerUpload = vi.fn()
  useRestoreStore.setState({ triggerUpload })
  const { container } = render(<SnapshotSettings />)
  const chooser = screen.getByRole('button', { name: 'Select ZIP File' })
  const restore = screen.getByRole('button', { name: 'Restore' })
  fireEvent.change(container.querySelector('input[type="file"]')!, {
    target: { files: [new File(['archive'], 'backup.zip')] },
  })
  expect(chooser).toHaveAccessibleDescription(/backup.zip.*7 B/)
  expect(restore).toBeEnabled()
  fireEvent.click(screen.getByRole('button', { name: 'Clear selection' }))
  expect(chooser).toHaveFocus()
  expect(restore).toBeDisabled()
  expect(triggerUpload).not.toHaveBeenCalled()
})
