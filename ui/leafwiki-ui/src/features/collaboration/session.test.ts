import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { draftStore } from './draft'
import { mergeParagraphs } from './merge'
import { colorMembers, joinDocument, type LiveState } from './session'

const { apiFetch, editor } = vi.hoisted(() => ({
  apiFetch: vi.fn(),
  editor: vi.fn(),
}))
vi.mock('@/lib/api/auth', () => ({
  fetchWithAuth: apiFetch,
  ApiError: class extends Error {},
}))
vi.mock('./liveEditor', () => ({ openLiveEditor: editor }))

const original = {
  id: 'page',
  content: 'Stock 48\n\nInitial',
  title: 'Test',
  version: 'original',
}
const session = {
  page: original,
  userId: 'author',
  username: 'test',
  canEdit: true,
}
let connection: ReturnType<typeof joinDocument>
let state: LiveState
let update: (value: string) => void
let socket: MockSocket
class MockSocket {
  close = vi.fn()
  onmessage!: (message: { data: string }) => void
  page(page: typeof original, previousVersion?: string) {
    this.onmessage({
      data: JSON.stringify({ type: 'page', page, previousVersion }),
    })
  }
}
beforeEach(async () => {
  vi.useFakeTimers()
  socket = new MockSocket()
  vi.stubGlobal(
    'WebSocket',
    class {
      constructor() {
        return socket
      }
    },
  )
  localStorage.clear()
  apiFetch.mockReset().mockResolvedValueOnce(session)
  editor.mockImplementation((_host, _markdown, options) => {
    update = options.onChange
    return {
      applyRemote: () => true,
      setPeers: vi.fn(),
      setEditable: vi.fn(),
      destroy: vi.fn(),
    }
  })
  connection = joinDocument(
    document.createElement('div'),
    'page',
    'author',
    'doc',
    (s) => {
      state = s
    },
    vi.fn(),
  )
  await vi.advanceTimersByTimeAsync(0)
  socket.page(original)
})
afterEach(() => {
  connection.destroy()
  vi.unstubAllGlobals()
  vi.useRealTimers()
  localStorage.clear()
})

it('keeps member and caret colors distinct for a small room even when the IDs collide', () => {
  const group = Array.from({ length: 8 }, (_, i) => ({
    clientId: 'abcdef' + i,
    username: 'test',
    canEdit: true,
  }))
  const colors = colorMembers(group).map((m) => m.color)
  expect(new Set(colors.slice(0, 6)).size).toBe(6)
  expect(colors[6]).toBe(colors[0])
})

it('distinguishes a failed revision from a failed document and never resends it', async () => {
  const content = 'record one'
  apiFetch.mockResolvedValueOnce({
    ...session,
    page: { ...original, content, version: 'written', revisionFailed: true },
  })
  update(content)
  expect(state.status).toBe('pending')
  await vi.advanceTimersByTimeAsync(650)
  expect(state.status).toBe('historyFailed')
  expect(state.dirty).toBe(false)
  socket.page({ ...original, content, version: 'written' })
  expect(state.status).toBe('historyFailed')
  await vi.advanceTimersByTimeAsync(6000)
  expect(apiFetch).toHaveBeenCalledTimes(2)
})

it('limits the wait when a writer never pauses', async () => {
  apiFetch.mockImplementation((_path, { body }) => ({
    ...session,
    page: {
      ...original,
      content: JSON.parse(body).content,
      version: 'written',
    },
  }))
  for (let i = 1; i <= 6; i++) {
    update('line ' + i)
    await vi.advanceTimersByTimeAsync(500)
  }
  expect(apiFetch).toHaveBeenCalledTimes(2)
  expect(state.status).toBe('saved')
  expect(connection.text()).toBe('line 6')
})

it('protects the local draft after an external restore even for separate paragraphs', async () => {
  update('Stock 24\n\nInitial')
  socket.page({
    ...original,
    version: 'restored',
    content: 'Stock 48\n\nRestored',
  })
  await vi.advanceTimersByTimeAsync(5000)
  expect(state.status).toBe('conflict')
  expect(state.conflict).toContain('Restored')
  expect(apiFetch).toHaveBeenCalledTimes(1)
  expect(draftStore('author', 'page', 'other').read()[0].content).toContain(
    'Stock 24',
  )
  expect(draftStore('viewer', 'page', 'other').read()).toEqual([])
  expect(draftStore('author', 'different', 'other').read()).toEqual([])
  connection.adopt()
  expect(connection.text()).toContain('Restored')
  expect(draftStore('author', 'page', 'other').read()).toEqual([])
})

it('does not send drafts under a new session identity', async () => {
  update('private')
  apiFetch.mockResolvedValueOnce({ ...session, userId: 'other' })
  connection.retry()
  await vi.advanceTimersByTimeAsync(5000)
  expect(state.status).toBe('denied')
  expect(apiFetch).toHaveBeenCalledTimes(2)
  expect(apiFetch.mock.calls[1][1].method).toBeUndefined()
})

it('never treats a malformed acknowledgement as durable', async () => {
  apiFetch.mockResolvedValueOnce(session)
  update('private')
  await vi.advanceTimersByTimeAsync(700)
  expect(state.status).toBe('invalid')
  expect(state.dirty).toBe(true)
  expect(draftStore('author', 'page', 'other').read()[0].content).toBe(
    'private',
  )
})

it('allows independent paragraphs, but pauses on numbers, nearby lines and structural changes', () => {
  expect(mergeParagraphs('48', '12', '24')).toBeNull()
  expect(mergeParagraphs('a\nb', 'x\nb', 'a\ny')).toBeNull()
  expect(mergeParagraphs('a\n\nb', 'a\n\nb\nc', 'x\n\nb')).toBeNull()
  expect(mergeParagraphs('a\n\nb', 'x\n\nb', 'a\n\ny')).toBe('x\n\ny')
})
