import { beforeEach, describe, expect, it, vi } from 'vitest'

const fetchBackupStatus = vi.fn()
const fetchBackupConfig = vi.fn()
const saveBackupConfig = vi.fn()
const triggerBackupPush = vi.fn()

vi.mock('@/lib/api/backup', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api/backup')>()),
  fetchBackupStatus: () => fetchBackupStatus(),
  fetchBackupConfig: () => fetchBackupConfig(),
  saveBackupConfig: () => saveBackupConfig(),
  triggerBackupPush: () => triggerBackupPush(),
}))

import { useBackupStore } from './backup'

describe('backup store conflictKind', () => {
  beforeEach(() => {
    fetchBackupStatus.mockReset()
    useBackupStore.setState({ conflictKind: null, needsIntervention: false })
  })

  it.each([
    {
      name: 'diverged',
      status: { conflictKind: 'diverged' },
      want: 'diverged',
    },
    {
      name: 'fileConflict',
      status: { conflictKind: 'fileConflict' },
      want: 'fileConflict',
    },
    // The server omits conflictKind once the conflict is resolved
    // (omitempty); a stale kind must not survive the reload.
    { name: 'omitted after resolution', status: {}, want: null },
    { name: 'no status at all', status: undefined, want: null },
  ])('maps $name to $want', async ({ status, want }) => {
    useBackupStore.setState({ conflictKind: 'diverged' })
    fetchBackupStatus.mockResolvedValue({ enabled: true, status })
    await useBackupStore.getState().loadStatus()
    expect(useBackupStore.getState().conflictKind).toBe(want)
  })
})

it('discards the last failed push when a new sync is accepted', () => {
  useBackupStore.setState({
    lastError: 'old failure',
    lastBackupAt: '2026-01-11T00:00:00Z',
  })
  useBackupStore.getState().startPolling()
  expect(useBackupStore.getState()).toMatchObject({
    isPolling: true,
    pollingFromAt: '2026-01-11T00:00:00Z',
    lastError: '',
  })
  useBackupStore.setState(useBackupStore.getInitialState(), true)
})

describe('manual backup retry', () => {
  const failed = { lastBackupAt: 'before', lastError: 'network unavailable' }
  beforeEach(() => {
    useBackupStore.setState(useBackupStore.getInitialState(), true)
    useBackupStore.setState({ enabled: true, ...failed })
    fetchBackupStatus.mockReset()
    triggerBackupPush.mockReset().mockResolvedValue(undefined)
  })

  it.each([
    { name: 'new successful push', lastBackupAt: 'after', lastError: '' },
    { name: 'same error again', ...failed },
  ])(
    'ignores pending results until the $name',
    async ({ lastBackupAt, lastError }) => {
      const { triggerPush, loadStatus } = useBackupStore.getState()
      await triggerPush()
      for (const previous of [failed, { lastBackupAt: 'scheduled' }]) {
        fetchBackupStatus.mockResolvedValueOnce({
          enabled: true,
          status: { ...previous, manualPending: true },
        })
        await loadStatus()
        expect(useBackupStore.getState()).toMatchObject({
          lastBackupAt: 'before',
          lastError: '',
          isPolling: true,
          statusError: '',
        })
      }
      fetchBackupStatus.mockResolvedValueOnce({
        enabled: true,
        status: { lastBackupAt, lastError },
      })
      await loadStatus()
      expect(useBackupStore.getState()).toMatchObject({
        lastBackupAt,
        lastError,
      })
    },
  )

  it('keeps the last result and does not poll when the trigger fails', async () => {
    triggerBackupPush.mockRejectedValueOnce(new Error('offline'))
    await expect(useBackupStore.getState().triggerPush()).rejects.toThrow(
      'offline',
    )
    expect(useBackupStore.getState()).toMatchObject({
      ...failed,
      isPolling: false,
    })
    expect(fetchBackupStatus).not.toHaveBeenCalled()
  })

  it('reports a status read failure separately and accepts a later refresh', async () => {
    const { triggerPush, loadStatus, stopPolling } = useBackupStore.getState()
    await triggerPush()
    fetchBackupStatus.mockRejectedValueOnce(new Error('offline'))
    await loadStatus()
    expect(useBackupStore.getState().statusError).toBeTruthy()
    expect(useBackupStore.getState().lastError).toBe('')
    stopPolling()
    fetchBackupStatus.mockResolvedValueOnce({
      enabled: true,
      status: { lastBackupAt: 'after' },
    })
    await loadStatus()
    expect(useBackupStore.getState()).toMatchObject({
      lastBackupAt: 'after',
      statusError: '',
      isLoading: false,
    })
  })

  it('ignores stale responses from before the push and coalesces slow polls', async () => {
    const { triggerPush, loadStatus } = useBackupStore.getState()
    let stale!: (value: unknown) => void
    let slow!: (value: unknown) => void
    fetchBackupStatus
      .mockReturnValueOnce(
        new Promise((resolve) => {
          stale = resolve
        }),
      )
      .mockReturnValueOnce(
        new Promise((resolve) => {
          slow = resolve
        }),
      )
    const before = loadStatus()
    await triggerPush()
    const poll = loadStatus()
    stale({ enabled: true, status: failed })
    await before
    await loadStatus()
    expect(fetchBackupStatus).toHaveBeenCalledTimes(2)
    expect(useBackupStore.getState().lastError).toBe('')
    slow({ enabled: true, status: { lastBackupAt: 'after' } })
    await poll
    expect(useBackupStore.getState().lastBackupAt).toBe('after')
  })
})

it.each(['success', 'error'])(
  'ignores a late config %s from a previous visit',
  async (result) => {
    useBackupStore.setState(useBackupStore.getInitialState(), true)
    const current = {
      remoteUrl: 'https://example.invalid/current.git',
      branch: 'main',
    }
    let finish!: () => void
    fetchBackupConfig
      .mockImplementationOnce(
        () =>
          new Promise((resolve, reject) => {
            finish = () => {
              if (result === 'error') reject(new Error('stale'))
              else
                resolve({
                  available: true,
                  config: { remoteUrl: 'https://example.invalid/stale.git' },
                })
            }
          }),
      )
      .mockResolvedValueOnce({ available: true, config: current })
    const earlier = useBackupStore.getState().loadConfig()
    await useBackupStore.getState().loadConfig()
    finish()
    await earlier
    expect(useBackupStore.getState()).toMatchObject({
      config: current,
      configLoading: false,
      configError: '',
    })
  },
)

it('keeps the saved target if a configuration read started before the save finished', async () => {
  useBackupStore.setState(useBackupStore.getInitialState(), true)
  const target = {
    remoteUrl: 'https://example.invalid/current.git',
    branch: 'release',
  }
  let finish!: () => void
  fetchBackupConfig.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = () =>
          resolve({
            available: true,
            config: { remoteUrl: 'https://example.invalid/stale.git' },
          })
      }),
  )
  saveBackupConfig.mockResolvedValueOnce({ available: true, config: target })
  fetchBackupStatus.mockResolvedValueOnce({ enabled: true })
  const { loadConfig, saveConfig } = useBackupStore.getState()
  const saving = saveConfig({
    ...target,
    path: '',
    authorName: '',
    authorEmail: '',
    sshKey: '',
    sshKeyPath: '',
    sshKnownHostsPath: '',
    httpUsername: '',
    httpPassword: '',
    intervalMinutes: 60,
  })
  const pending = loadConfig()
  await saving
  finish()
  await pending
  expect(useBackupStore.getState()).toMatchObject({
    config: target,
    configLoading: false,
    configError: '',
  })
})
