import '@/lib/i18n'
import { avatarUrl } from '@/lib/api/avatar'
import { useAvatarStore } from '@/stores/avatar'
import { useSessionStore } from '@/stores/session'
import { act, cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { AvatarPanel } from './AvatarPanel'

const user = {
  id: 'a',
  username: 'Al',
  email: 'a@example.com',
  role: 'viewer' as const,
  totpEnabled: false,
}
const remove = { name: 'Remove profile picture' }
const retry = { name: /could not check profile picture/i }
const request = vi.fn<typeof fetch>()

class PreviewImage extends EventTarget {
  complete = true
  naturalWidth = 0
}

beforeEach(() => {
  useSessionStore.setState({ user })
  useAvatarStore.setState({ avatarVersion: 1 })
  vi.stubGlobal('fetch', request)
  // A complete image with no decoded pixels triggers Radix's error fallback.
  vi.stubGlobal('Image', PreviewImage)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  request.mockReset()
  useAvatarStore.setState(useAvatarStore.getInitialState())
  useSessionStore.setState({ user: null })
})

it('does not request extra metadata when the preview loads', () => {
  vi.stubGlobal(
    'Image',
    class extends PreviewImage {
      naturalWidth = 64
    },
  )
  render(<AvatarPanel />)
  expect(screen.getByText(user.username)).toBeVisible()
  expect(screen.getByText('Viewer')).toBeVisible()
  expect(screen.getByRole('button', remove)).toBeEnabled()
  expect(request).not.toHaveBeenCalled()
})

it('offers removal if the file exists even when the preview fails', async () => {
  request.mockResolvedValue(new Response(null, { status: 200 }))
  render(<AvatarPanel />)
  expect(await screen.findByRole('button', remove)).toBeEnabled()
  expect(request).toHaveBeenCalledWith(
    avatarUrl(user.id, 1),
    expect.objectContaining({ method: 'HEAD', cache: 'no-store' }),
  )
  expect(screen.queryByRole('button', retry)).not.toBeInTheDocument()
})

it('hides removal on a confirmed 404 and ignores a late response for another account', async () => {
  let resolve!: (response: Response) => void
  request.mockReturnValueOnce(
    new Promise((done) => {
      resolve = done
    }),
  )
  request.mockResolvedValueOnce(new Response(null, { status: 404 }))
  render(<AvatarPanel />)
  const signal = request.mock.calls[0][1]?.signal
  await act(async () => {
    useSessionStore.setState({ user: { ...user, id: 'b' } })
  })
  expect(signal?.aborted).toBe(true)
  expect(request.mock.calls[1][0]).toBe(avatarUrl('b', 1))
  await act(async () => resolve(new Response(null, { status: 200 })))
  expect(screen.queryByRole('button', remove)).not.toBeInTheDocument()
  expect(screen.queryByRole('button', retry)).not.toBeInTheDocument()
})

it('retries inconclusive checks and clears the result on the next avatar version', async () => {
  const keyboard = userEvent.setup()
  request.mockRejectedValueOnce(new TypeError('offline'))
  request.mockResolvedValueOnce(new Response(null, { status: 503 }))
  request.mockResolvedValueOnce(new Response(null, { status: 200 }))
  request.mockResolvedValueOnce(new Response(null, { status: 404 }))
  render(<AvatarPanel />)
  await keyboard.click(await screen.findByRole('button', retry))
  expect(screen.queryByRole('button', remove)).not.toBeInTheDocument()
  await keyboard.click(await screen.findByRole('button', retry))
  expect(await screen.findByRole('button', remove)).toBeEnabled()
  await act(async () => {
    useAvatarStore.setState({ avatarVersion: 2 })
  })
  expect(request.mock.calls[3][0]).toBe(avatarUrl(user.id, 2))
  expect(screen.queryByRole('button', remove)).not.toBeInTheDocument()
  expect(screen.queryByRole('button', retry)).not.toBeInTheDocument()
})
