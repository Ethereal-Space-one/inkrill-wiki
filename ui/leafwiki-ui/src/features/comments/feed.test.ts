import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useFeed } from './feed'
import { ApiError } from '@/lib/api/auth'

vi.mock('../editor/editorSession', () => ({
  sessionMatches: (id: string) => id === 'author',
}))
vi.mock('@/lib/api/auth', () => ({
  ApiError: class extends Error {
    status: number
    constructor(message: string, status: number) {
      super(message)
      this.status = status
    }
  },
}))

const first = { userId: 'author', revision: 1 }
const latest = { ...first, revision: 2 }

describe('discussion refresh', () => {
  afterEach(() => {
    vi.useRealTimers()
  })
  it('allows slower responses to finish and schedules the next refresh from completion', async () => {
    vi.useFakeTimers()
    const load = vi.fn(
      () =>
        new Promise<typeof first>((resolve) =>
          setTimeout(() => resolve(first), 7000),
        ),
    )
    const { result, unmount } = renderHook(() => useFeed('author', load, 6000))
    await act(() => vi.advanceTimersByTimeAsync(7100))
    expect(load).toHaveBeenCalledTimes(1)
    expect(result.current.data).toEqual(first)
    await act(() => vi.advanceTimersByTimeAsync(6000))
    expect(load).toHaveBeenCalledTimes(2)
    unmount()
    await act(() => vi.advanceTimersByTimeAsync(20000))
    expect(load).toHaveBeenCalledTimes(2)
  })
  it('keeps the write result when an older read finishes afterwards', async () => {
    let resolve!: (value: typeof first) => void
    const load = () =>
      new Promise<typeof first>((r) => {
        resolve = r
      })
    const { result } = renderHook(() => useFeed('author', load, 6000))
    act(() => result.current.apply(latest))
    await act(async () => resolve(first))
    expect(result.current.data).toEqual(latest)
  })
  it('drops prior data on an access change and rejects cross-account results', async () => {
    const load = vi.fn<() => Promise<typeof first>>().mockResolvedValue(first)
    const { result } = renderHook(() => useFeed('author', load, 6000))
    await act(async () => {
      await result.current.refresh()
    })
    expect(result.current.data).toEqual(first)
    load.mockRejectedValueOnce(new ApiError('revoked', 403))
    await act(async () => {
      await result.current.refresh()
    })
    expect(result.current.data).toBeUndefined()
    expect(result.current.error).toBe('discussion.denied')
    act(() => result.current.apply({ ...first, userId: 'someone else' }))
    expect(result.current.data).toBeUndefined()
  })
})
