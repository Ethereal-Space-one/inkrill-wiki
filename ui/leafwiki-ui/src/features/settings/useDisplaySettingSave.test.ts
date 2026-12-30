import { ApiLocalizedError } from '@/lib/api/errors'
import { useConfigStore } from '@/stores/config'
import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useDisplaySettingSave } from './useDisplaySettingSave'

const updatePageDisplay = vi.fn()
const messages = { saved: 'Saved', failed: 'Could not save' }

beforeEach(() => {
  vi.clearAllMocks()
  useConfigStore.setState({ updatePageDisplay })
})

describe('useDisplaySettingSave', () => {
  it('saves the patch and returns a transient success message', async () => {
    updatePageDisplay.mockResolvedValueOnce(undefined)
    const { result } = renderHook(() => useDisplaySettingSave(messages))

    await act(() => result.current.save({ showSubpageCount: true }))

    expect(updatePageDisplay).toHaveBeenCalledWith({ showSubpageCount: true })
    expect(result.current.saved).toBe('Saved')
    expect(result.current.error).toBe('')
    expect(result.current.saving).toBe(false)
  })

  it('clears a stale success on retry, keeps errors until retry and expires the new confirmation', async () => {
    vi.useFakeTimers()
    try {
      const { result } = renderHook(() => useDisplaySettingSave(messages))
      const save = () =>
        act(() => result.current.save({ showSubpageCount: true }))
      await save()
      expect(result.current.saved).toBe('Saved')
      updatePageDisplay.mockRejectedValueOnce(new Error('offline'))
      await save()
      act(() => vi.advanceTimersByTime(4000))
      expect(result.current.error).toBe('offline')
      expect(result.current.saved).toBe('')
      await save()
      expect(result.current.error).toBe('')
      expect(result.current.saved).toBe('Saved')
      act(() => vi.advanceTimersByTime(3000))
      expect(result.current.saved).toBe('')
    } finally {
      vi.useRealTimers()
    }
  })

  it.each([
    {
      name: 'a translated server error',
      err: new ApiLocalizedError({
        code: 'page_display_invalid_content_width',
        message: 'Invalid page content width',
        template: 'invalid page content width',
        args: ['huge'],
      }),
      want: expect.stringContaining('Invalid page width'),
    },
    { name: 'a plain error', err: new Error('boom'), want: 'boom' },
    { name: 'a non-error value', err: 'nope', want: 'Could not save' },
  ])('returns $name through mapApiError', async ({ err, want }) => {
    updatePageDisplay.mockRejectedValueOnce(err)
    const { result } = renderHook(() => useDisplaySettingSave(messages))

    await act(() => result.current.save({ contentWidth: 'huge' as never }))

    expect(result.current.error).toEqual(want)
    expect(result.current.saved).toBe('')
    expect(result.current.saving).toBe(false)
  })

  it.each([
    { outcome: 'succeeds', settle: (r: Deferred) => r.resolve(undefined) },
    { outcome: 'fails', settle: (r: Deferred) => r.reject(new Error('boom')) },
  ])(
    'is saving while the request runs and resets when it $outcome',
    async ({ settle }) => {
      const pending = deferred()
      updatePageDisplay.mockReturnValueOnce(pending.promise)
      const { result } = renderHook(() => useDisplaySettingSave(messages))

      let saved: Promise<void> = Promise.resolve()
      act(() => {
        saved = result.current.save({ alwaysShowToc: true })
      })
      expect(result.current.saving).toBe(true)

      await act(async () => {
        settle(pending)
        await saved
      })
      expect(result.current.saving).toBe(false)
    },
  )
})

type Deferred = {
  promise: Promise<unknown>
  resolve: (v: unknown) => void
  reject: (e: unknown) => void
}

function deferred(): Deferred {
  let resolve: (v: unknown) => void = () => {}
  let reject: (e: unknown) => void = () => {}
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}
