import { beforeEach, describe, expect, it, vi } from 'vitest'
import { RestoreStatusUnconfirmedError, useRestoreStore } from './restore'

vi.mock('@/lib/api/restore', () => ({
  triggerRestore: vi.fn(),
  triggerRestoreFromUpload: vi.fn(),
  getRestoreStatus: vi.fn(),
  triggerSelfRestart: vi.fn(),
}))
vi.mock('@/lib/api/resync', () => ({
  getResyncStatus: vi.fn(),
}))
vi.mock('@/lib/sleep', () => ({ sleep: vi.fn(async () => {}) }))

import { ApiError } from '@/lib/api/auth'
import * as restoreAPI from '@/lib/api/restore'
import * as resyncAPI from '@/lib/api/resync'

const initialState = useRestoreStore.getState()

describe('useRestoreStore', () => {
  beforeEach(() => {
    useRestoreStore.setState(initialState, true)
    vi.resetAllMocks()
  })

  it('trigger(id) polls status until done, then the resync tail, and clears isLoading', async () => {
    ;(restoreAPI.triggerRestore as ReturnType<typeof vi.fn>).mockResolvedValue(
      undefined,
    )
    ;(
      restoreAPI.getRestoreStatus as ReturnType<typeof vi.fn>
    ).mockResolvedValueOnce({ running: true, phase: 'swapping', done: false })
    ;(
      restoreAPI.getRestoreStatus as ReturnType<typeof vi.fn>
    ).mockResolvedValueOnce({ running: true, phase: null, done: true })
    ;(
      resyncAPI.getResyncStatus as ReturnType<typeof vi.fn>
    ).mockResolvedValueOnce({ running: true, phase: 'search', done: true })

    await useRestoreStore.getState().trigger('snapshot-1')

    expect(restoreAPI.triggerRestore).toHaveBeenCalledWith('snapshot-1')
    const state = useRestoreStore.getState()
    expect(state.isLoading).toBe(false)
    expect(state.needsIntervention).toBe(false)
    expect(state.resyncConfirmed).toBe(true)
  })

  it('triggerUpload(file) drives the same phase/resync-tail transitions as trigger(id)', async () => {
    const file = new File(['zip-bytes'], 'backup.zip')
    ;(
      restoreAPI.triggerRestoreFromUpload as ReturnType<typeof vi.fn>
    ).mockResolvedValue(undefined)
    ;(
      restoreAPI.getRestoreStatus as ReturnType<typeof vi.fn>
    ).mockResolvedValueOnce({ running: true, phase: 'validating', done: false })
    ;(
      restoreAPI.getRestoreStatus as ReturnType<typeof vi.fn>
    ).mockResolvedValueOnce({ running: true, phase: null, done: true })
    ;(
      resyncAPI.getResyncStatus as ReturnType<typeof vi.fn>
    ).mockResolvedValueOnce({ running: true, phase: 'search', done: true })

    await useRestoreStore.getState().triggerUpload(file)

    expect(restoreAPI.triggerRestoreFromUpload).toHaveBeenCalledWith(file)
    const state = useRestoreStore.getState()
    expect(state.isLoading).toBe(false)
    expect(state.needsIntervention).toBe(false)
    expect(state.resyncConfirmed).toBe(true)
  })

  it('triggerUpload(file) surfaces needsIntervention the same way trigger(id) does', async () => {
    const file = new File(['zip-bytes'], 'backup.zip')
    ;(
      restoreAPI.triggerRestoreFromUpload as ReturnType<typeof vi.fn>
    ).mockResolvedValue(undefined)
    ;(
      restoreAPI.getRestoreStatus as ReturnType<typeof vi.fn>
    ).mockResolvedValueOnce({
      running: false,
      phase: null,
      done: true,
      needsIntervention: true,
    })

    await useRestoreStore.getState().triggerUpload(file)

    const state = useRestoreStore.getState()
    expect(state.isLoading).toBe(false)
    expect(state.needsIntervention).toBe(true)
  })

  it('triggerUpload(file) rethrows and resets isLoading when the upload call itself fails', async () => {
    const file = new File(['zip-bytes'], 'backup.zip')
    const uploadError = new Error('upload failed')
    ;(
      restoreAPI.triggerRestoreFromUpload as ReturnType<typeof vi.fn>
    ).mockRejectedValue(uploadError)

    await expect(
      useRestoreStore.getState().triggerUpload(file),
    ).rejects.toThrow('upload failed')

    expect(useRestoreStore.getState().isLoading).toBe(false)
    expect(restoreAPI.getRestoreStatus).not.toHaveBeenCalled()
  })

  it('uses the scoped token until a successful restore requires sign-in and skips the authenticated tail', async () => {
    vi.mocked(restoreAPI.triggerRestore).mockResolvedValue('status-receipt')
    vi.mocked(restoreAPI.getRestoreStatus)
      .mockResolvedValueOnce({ running: true, phase: 'swapping', done: false })
      .mockResolvedValueOnce({ running: true, phase: 'search', done: false })
      .mockResolvedValueOnce({
        running: false,
        phase: null,
        done: true,
        requiresLogin: true,
        indexingIncomplete: true,
      })

    const phases: Array<string | null> = []
    const unsubscribe = useRestoreStore.subscribe(({ phase }) =>
      phases.push(phase),
    )
    await useRestoreStore.getState().trigger('snapshot-1').finally(unsubscribe)

    expect(restoreAPI.getRestoreStatus).toHaveBeenNthCalledWith(
      1,
      'status-receipt',
    )
    expect(restoreAPI.getRestoreStatus).toHaveBeenNthCalledWith(
      2,
      'status-receipt',
    )
    expect(restoreAPI.getRestoreStatus).toHaveBeenCalledTimes(3)
    expect(phases).toEqual(expect.arrayContaining(['swapping', 'search']))
    expect(resyncAPI.getResyncStatus).not.toHaveBeenCalled()
    expect(useRestoreStore.getState()).toMatchObject({
      requiresLogin: true,
      resyncConfirmed: false,
      isLoading: false,
    })
  })

  it('signals sign-in and surfaces a terminal failure after sessions were revoked', async () => {
    vi.mocked(restoreAPI.triggerRestoreFromUpload).mockResolvedValue(
      'upload-receipt',
    )
    vi.mocked(restoreAPI.getRestoreStatus).mockResolvedValue({
      running: false,
      phase: null,
      done: true,
      requiresLogin: true,
      needsIntervention: true,
      error: 'Restore did not complete',
    })

    await expect(
      useRestoreStore
        .getState()
        .triggerUpload(new File(['snapshot'], 'backup.zip')),
    ).rejects.toThrow('Restore did not complete')

    expect(restoreAPI.getRestoreStatus).toHaveBeenCalledWith('upload-receipt')
    expect(resyncAPI.getResyncStatus).not.toHaveBeenCalled()
    expect(useRestoreStore.getState()).toMatchObject({
      requiresLogin: true,
      isLoading: false,
    })
  })

  it('classifies loss of the authenticated fallback as unconfirmed and asks for sign-in', async () => {
    vi.mocked(restoreAPI.triggerRestore).mockResolvedValue(undefined)
    vi.mocked(restoreAPI.getRestoreStatus).mockRejectedValue(
      new ApiError('Unauthorized', 401),
    )

    await expect(
      useRestoreStore.getState().trigger('snapshot-1'),
    ).rejects.toBeInstanceOf(RestoreStatusUnconfirmedError)

    expect(restoreAPI.getRestoreStatus).toHaveBeenCalledOnce()
    expect(restoreAPI.getRestoreStatus).toHaveBeenCalledWith(undefined)
    expect(useRestoreStore.getState()).toMatchObject({
      requiresLogin: true,
      isLoading: false,
    })
  })

  it('does not mistake inaccessible token progress for a restore failure or a confirmed login requirement', async () => {
    vi.mocked(restoreAPI.triggerRestore).mockResolvedValue('expired-receipt')
    vi.mocked(restoreAPI.getRestoreStatus).mockRejectedValue(
      new ApiError('Unauthorized', 401),
    )

    await expect(
      useRestoreStore.getState().trigger('snapshot-1'),
    ).rejects.toBeInstanceOf(RestoreStatusUnconfirmedError)

    expect(restoreAPI.getRestoreStatus).toHaveBeenCalledTimes(3)
    expect(useRestoreStore.getState()).toMatchObject({
      requiresLogin: false,
      isLoading: false,
    })
  })
})
