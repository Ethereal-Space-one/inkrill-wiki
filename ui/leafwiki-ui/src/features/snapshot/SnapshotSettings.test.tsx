import { getRestoreStatus, type RestoreStatus } from '@/lib/api/restore'
import { useRestoreStore } from '@/stores/restore'
import { useSnapshotStore } from '@/stores/snapshot'
import { act, render, screen } from '@testing-library/react'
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
    loadStatus: vi.fn(async () => {}),
    loadList: vi.fn(async () => {}),
  })
})

afterEach(() => {
  useSnapshotStore.setState(useSnapshotStore.getInitialState(), true)
  useRestoreStore.setState(useRestoreStore.getInitialState(), true)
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
