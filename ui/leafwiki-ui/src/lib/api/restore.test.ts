import { afterEach, expect, it, vi } from 'vitest'
import { fetchWithAuth } from './auth'
import {
  getRestoreStatus,
  triggerRestore,
  triggerRestoreFromUpload,
} from './restore'

vi.mock('./auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./auth')>()),
  fetchWithAuth: vi.fn(),
}))

afterEach(() => {
  vi.resetAllMocks()
  vi.unstubAllGlobals()
})

it('returns the status token from both accepted restore requests', async () => {
  vi.mocked(fetchWithAuth)
    .mockResolvedValueOnce({ ok: true, statusToken: 'snapshot-receipt' })
    .mockResolvedValueOnce({ ok: true, statusToken: 'upload-receipt' })
  const file = new File(['backup'], 'snapshot.zip')

  await expect(triggerRestore('snapshot id')).resolves.toBe('snapshot-receipt')
  await expect(triggerRestoreFromUpload(file)).resolves.toBe('upload-receipt')
  expect(fetchWithAuth).toHaveBeenNthCalledWith(
    1,
    '/api/admin/restore/snapshot%20id',
    {
      method: 'POST',
    },
  )
  const upload = vi.mocked(fetchWithAuth).mock.calls[1]
  expect(upload[0]).toBe('/api/admin/restore/upload')
  expect((upload[1]?.body as FormData).get('file')).toBe(file)
})

it('polls the scoped progress route without credentials or auth refresh', async () => {
  const status = {
    running: false,
    phase: null,
    done: true,
    requiresLogin: true,
  }
  const fetchStub = vi.fn(async () => Response.json(status))
  vi.stubGlobal('fetch', fetchStub)

  await expect(getRestoreStatus('job-receipt')).resolves.toEqual(status)

  expect(fetchWithAuth).not.toHaveBeenCalled()
  expect(fetchStub).toHaveBeenCalledWith(
    expect.stringMatching(/\/api\/admin\/restore\/progress$/),
    {
      cache: 'no-store',
      credentials: 'omit',
      headers: { 'X-InkRill-Restore-Token': 'job-receipt' },
    },
  )
})

it('uses the ordinary admin status route if the server did not return a token', async () => {
  const status = { running: true, phase: 'validating', done: false }
  vi.mocked(fetchWithAuth).mockResolvedValue(status)

  await expect(getRestoreStatus()).resolves.toEqual(status)
  expect(fetchWithAuth).toHaveBeenCalledWith('/api/admin/restore/status')
})
