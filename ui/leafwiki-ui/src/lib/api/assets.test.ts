import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockFetchWithAuth = vi.fn()
vi.mock('./auth', () => ({
  fetchWithAuth: (...args: unknown[]) => mockFetchWithAuth(...args),
}))

import { restoreRevision } from './revisions'
import {
  getAssets,
  getPageAttachments,
  invalidatePageAttachments,
  listPageAttachments,
  uploadAsset,
  watchPageAttachments,
} from './assets'

describe('listPageAttachments', () => {
  it('keeps all assets and normalizes URLs', () => {
    expect(
      listPageAttachments(['/assets/p1/notes.pdf', 'assets/p1/guide.docx']),
    ).toEqual([
      { name: 'notes.pdf', url: '/assets/p1/notes.pdf' },
      { name: 'guide.docx', url: '/assets/p1/guide.docx' },
    ])
  })

  it('keeps images and deduplicates URLs', () => {
    expect(
      listPageAttachments([
        '/assets/p1/photo.png',
        '/assets/p1/notes.pdf',
        'assets/p1/notes.pdf',
      ]),
    ).toEqual([
      { name: 'photo.png', url: '/assets/p1/photo.png' },
      { name: 'notes.pdf', url: '/assets/p1/notes.pdf' },
    ])
  })
})

const baseline = {
  version: 'v1',
  latestRevisionId: 'r2',
  assetManifestHash: 'current-hash',
}

describe('getPageAttachments — caching', () => {
  beforeEach(() => {
    mockFetchWithAuth.mockReset()
    invalidatePageAttachments('p1')
  })

  it('orders screenshots by their numeric suffix for the panel and picker', async () => {
    mockFetchWithAuth.mockResolvedValueOnce({
      files: ['clipboard-10.png', 'clipboard-2.png', 'clipboard-1.png'],
    })
    expect(await getAssets('p1')).toEqual([
      'clipboard-1.png',
      'clipboard-2.png',
      'clipboard-10.png',
    ])
  })

  it('fetches once and serves later reads from the cache', async () => {
    mockFetchWithAuth.mockResolvedValue({ files: ['/assets/p1/notes.pdf'] })

    const first = await getPageAttachments('p1')
    const second = await getPageAttachments('p1')

    expect(first).toEqual([{ name: 'notes.pdf', url: '/assets/p1/notes.pdf' }])
    expect(second).toBe(first)
    expect(mockFetchWithAuth).toHaveBeenCalledTimes(1)
  })

  it('deduplicates concurrent reads into a single request', async () => {
    mockFetchWithAuth.mockResolvedValue({ files: ['/assets/p1/notes.pdf'] })

    const [a, b] = await Promise.all([
      getPageAttachments('p1'),
      getPageAttachments('p1'),
    ])

    expect(a).toEqual(b)
    expect(mockFetchWithAuth).toHaveBeenCalledTimes(1)
  })

  it('refetches after a failed request instead of caching the failure', async () => {
    mockFetchWithAuth.mockRejectedValueOnce(new Error('boom'))
    await expect(getPageAttachments('p1')).rejects.toThrow('boom')

    mockFetchWithAuth.mockResolvedValue({ files: ['/assets/p1/notes.pdf'] })
    const files = await getPageAttachments('p1')

    expect(files).toEqual([{ name: 'notes.pdf', url: '/assets/p1/notes.pdf' }])
    expect(mockFetchWithAuth).toHaveBeenCalledTimes(2)
  })

  it('busts the cache when an asset is uploaded for the page', async () => {
    mockFetchWithAuth.mockResolvedValueOnce({ files: [] })
    expect(await getPageAttachments('p1')).toEqual([])

    mockFetchWithAuth.mockResolvedValueOnce({ file: '/assets/p1/notes.pdf' })
    await uploadAsset('p1', new File(['x'], 'notes.pdf'))

    mockFetchWithAuth.mockResolvedValueOnce({ files: ['/assets/p1/notes.pdf'] })
    expect(await getPageAttachments('p1')).toEqual([
      { name: 'notes.pdf', url: '/assets/p1/notes.pdf' },
    ])
  })

  it('updates a mounted list after a late upload and ignores stale and unrelated responses', async () => {
    let resolveOld!: (value: { files: string[] }) => void
    mockFetchWithAuth
      .mockImplementationOnce(
        () => new Promise((resolve) => (resolveOld = resolve)),
      )
      .mockResolvedValueOnce({ file: 'new.pdf' })
      .mockResolvedValueOnce({ files: ['new.pdf'] })
    const onChange = vi.fn()
    const stop = watchPageAttachments('p1', onChange)
    try {
      const old = getPageAttachments('p1')
      invalidatePageAttachments('p2')
      await uploadAsset('p1', new File(['x'], 'new.pdf'))
      await vi.waitFor(() =>
        expect(onChange).toHaveBeenCalledWith([
          { name: 'new.pdf', url: '/assets/new.pdf' },
        ]),
      )
      resolveOld({ files: ['before.pdf'] })
      await old
      await Promise.resolve()
      expect(onChange).toHaveBeenCalledTimes(1)
    } finally {
      stop()
    }
    invalidatePageAttachments('p1')
    expect(mockFetchWithAuth).toHaveBeenCalledTimes(3)
  })

  it('invalidates the list only after a successful restore', async () => {
    mockFetchWithAuth
      .mockResolvedValueOnce({ files: ['old.pdf'] })
      .mockRejectedValueOnce(new Error('conflict'))
      .mockResolvedValueOnce({ id: 'p1' })
      .mockResolvedValueOnce({ files: ['restored.pdf'] })
    const cached = await getPageAttachments('p1')
    await expect(restoreRevision('p1', 'r1', baseline)).rejects.toThrow(
      'conflict',
    )
    expect(await getPageAttachments('p1')).toBe(cached)
    await restoreRevision('p1', 'r1', baseline)
    expect(mockFetchWithAuth).toHaveBeenLastCalledWith(
      '/api/pages/p1/revisions/r1/restore',
      { method: 'POST', body: JSON.stringify(baseline) },
    )
    expect((await getPageAttachments('p1'))[0].name).toBe('restored.pdf')
  })

  it('does not let a superseded response replace or evict a fresh request', async () => {
    let old!: (value: { files: string[] }) => void
    let fresh!: (value: { files: string[] }) => void
    mockFetchWithAuth
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            old = resolve
          }),
      )
      .mockResolvedValueOnce({ id: 'p1' })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            fresh = resolve
          }),
      )
    const previous = getPageAttachments('p1')
    await restoreRevision('p1', 'r1', baseline)
    const current = getPageAttachments('p1')
    old({ files: ['old.pdf'] })
    await previous
    const shared = getPageAttachments('p1')
    fresh({ files: ['restored.pdf'] })
    expect(await shared).toBe(await current)
    expect((await shared)[0].name).toBe('restored.pdf')
    expect(mockFetchWithAuth).toHaveBeenCalledTimes(3)
  })
})
