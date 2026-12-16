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
  generation: 'epoch',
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
  expect(
    draftStore('author', 'page', 'other', 'epoch').read()[0].content,
  ).toContain('Stock 24')
  expect(draftStore('viewer', 'page', 'other', 'epoch').read()).toEqual([])
  expect(draftStore('author', 'different', 'other', 'epoch').read()).toEqual([])
  connection.adopt('restored')
  expect(connection.text()).toContain('Restored')
  expect(draftStore('author', 'page', 'other', 'epoch').read()).toEqual([])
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
  expect(draftStore('author', 'page', 'other', 'epoch').read()[0].content).toBe(
    'private',
  )
})

it('merges separate blocks with line breaks but pauses on overlapping edits', () => {
  expect(mergeParagraphs('48', '12', '24')).toBeNull()
  expect(mergeParagraphs('a\nb', 'x\nb', 'a\ny')).toBeNull()
  expect(mergeParagraphs('a\n\nb', 'a\n\nb\nc', 'x\n\nb')).toBe('x\n\nb\nc')
  expect(mergeParagraphs('a\n\nb', 'x\n\nb', 'a\n\ny')).toBe('x\n\ny')
})

it('keeps a stale draft quarantined across restore, even with identical bytes', async () => {
  update('from old site')
  const originalStore = draftStore('author', 'page', 'rejoin', 'epoch')
  expect(originalStore.read()).toHaveLength(1)
  expect(
    draftStore('author', 'page', 'rejoin', 'restored').read(),
  ).toHaveLength(0)
  apiFetch.mockResolvedValueOnce({
    ...session,
    page: { ...original, generation: 'restored' },
  })
  connection.retry()
  await vi.advanceTimersByTimeAsync(4000)
  expect(state.status).toBe('restored')
  expect(state.drafts).toHaveLength(0)
  expect(connection.text()).toBe('')
  expect(originalStore.read()[0].content).toBe('from old site')
  expect(apiFetch).toHaveBeenCalledTimes(2)
})
it('forces a fresh choice when another writer saves during review', async () => {
  update('Stock 12\n\nInitial')
  socket.page(
    { ...original, content: 'Stock 24\n\nInitial', version: 'second' },
    original.version,
  )
  expect(state.review?.plan?.differences[0].original).toBe('Stock 48')
  socket.page(
    { ...original, content: 'Stock 24\n\nNew', version: 'third' },
    'second',
  )
  connection.resolve('second', ['local'])
  connection.adopt('second')
  expect(state.status).toBe('conflict')
  expect(state.review?.version).toBe('third')
  expect(connection.text()).toContain('Stock 12')
  apiFetch.mockResolvedValueOnce({
    ...session,
    page: { ...original, version: 'fourth', content: 'Stock 12\n\nNew' },
  })
  connection.resolve('third', ['local'])
  await vi.advanceTimersByTimeAsync(900)
  expect(state.status).toBe('saved')
  expect(JSON.parse(apiFetch.mock.calls[1][1].body)).toMatchObject({
    version: 'third',
    content: 'Stock 12\n\nNew',
  })
})
it('never replays an unacknowledged write that was already committed', async () => {
  const page = { ...original, content: 'accepted', version: 'written' }
  apiFetch
    .mockRejectedValueOnce(new Error('response lost'))
    .mockResolvedValueOnce({ ...session, page })
  update(page.content)
  await vi.advanceTimersByTimeAsync(1800)
  socket.page(page)
  await vi.advanceTimersByTimeAsync(7000)
  expect(state.status).toBe('saved')
  expect(state.dirty).toBe(false)
  expect(
    apiFetch.mock.calls.filter(([, init]) => init.method === 'PUT'),
  ).toHaveLength(1)
})
it('keeps later input when the network goes away during a write', async () => {
  let release!: (value: unknown) => void
  const pending = new Promise((resolve) => {
    release = resolve
  })
  const page = { ...original, version: 'written', content: 'first' }
  apiFetch
    .mockReturnValueOnce(pending)
    .mockResolvedValueOnce({ ...session, page })
  update('first')
  await vi.advanceTimersByTimeAsync(700)
  window.dispatchEvent(new Event('offline'))
  update('first and second')
  window.dispatchEvent(new Event('online'))
  await vi.advanceTimersByTimeAsync(10)
  release({ ...session, page })
  await vi.advanceTimersByTimeAsync(1100)
  socket.page(page)
  expect(state.status).toBe('conflict')
  expect(connection.text()).toBe('first and second')
  expect(state.conflict).toBe('first')
  expect(
    apiFetch.mock.calls.filter(([, init]) => init.method === 'PUT'),
  ).toHaveLength(1)
})
it('retains a draft when writing storage fails and allows a safe recovery', async () => {
  const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('full')
  })
  try {
    update('changed')
    expect(state.storageFailed).toBe(true)
    expect(connection.text()).toBe('changed')
  } finally {
    spy.mockRestore()
  }
  update('recovered')
  expect(state.storageFailed).toBe(false)
  expect(
    draftStore('author', 'page', 'second', 'epoch').read()[0].content,
  ).toBe('recovered')
})
it('does not overtake a second tab writing a newer draft within one millisecond', () => {
  const other = draftStore('author', 'page', 'tab', 'epoch')
  const owner = draftStore('author', 'page', 'owner', 'epoch')
  other.write('one', 'a', 'base')
  const first = owner.read()[0]
  other.write('two', 'a', 'base')
  owner.remove(first)
  expect(owner.read()[0].content).toBe('two')
})
