import { getRestoreStatus, type RestoreStatus } from '@/lib/api/restore'
import { useRestoreStore } from '@/stores/restore'
import { useSnapshotStore } from '@/stores/snapshot'
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import SnapshotSettings from './SnapshotSettings'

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
