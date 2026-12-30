import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { draftStore } from './draft'
import { mergeParagraphs } from './merge'
import { colorMembers, joinDocument, type LiveState } from './session'

const { apiFetch, editor, ApiError } = vi.hoisted(() => ({
  apiFetch: vi.fn(),
  editor: vi.fn(),
  ApiError: class extends Error {
    constructor(
      message: string,
      readonly status: number,
    ) {
      super(message)
    }
  },
}))
vi.mock('@/lib/api/auth', () => ({
  fetchWithAuth: apiFetch,
  ApiError,
}))
vi.mock('./liveEditor', () => ({ openLiveEditor: editor }))

const original = {
  id: 'page',
  slug: 'notes',
  path: '/notes',
  content: 'Stock 48\n\nInitial',
  title: 'Test',
  version: 'original',
  pageVersion: 'tree-version',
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
  send = vi.fn()
  readyState = 1
  close = vi.fn()
  onclose!: (event: { code: number }) => void
  onmessage!: (message: { data: string }) => void
  page(page: typeof original, previousVersion?: string, clientId?: string) {
    this.onmessage({
      data: JSON.stringify({ type: 'page', page, previousVersion, clientId }),
    })
  }
}
beforeEach(async () => {
  vi.useFakeTimers()
  socket = new MockSocket()
  vi.stubGlobal(
    'WebSocket',
    class {
      static OPEN = 1
      constructor() {
        return socket
      }
    },
  )
  localStorage.clear()
  apiFetch.mockReset().mockResolvedValueOnce(session)
  editor.mockReset().mockImplementation((_host, _markdown, options) => {
    update = options.onChange
    return {
      applyRemote: () => true,
      locate: vi.fn(() => true),
      focusedSelection: vi.fn(),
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
    userId: 'author',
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

it('preserves typing across a metadata-only version change and saves against the new version', async () => {
  const content = original.content + ' while renaming'
  const renamed = {
    ...original,
    version: 'renamed',
    path: '/changed',
    slug: 'changed',
  }
  apiFetch.mockResolvedValueOnce({
    ...session,
    page: { ...renamed, content, version: 'written' },
  })
  update(content)
  socket.page(renamed)
  expect(state.status).toBe('pending')
  expect(connection.text()).toBe(content)
  await vi.advanceTimersByTimeAsync(650)
  expect(JSON.parse(apiFetch.mock.calls[1][1].body)).toMatchObject({
    version: 'renamed',
    content,
  })
  expect(state.status).toBe('saved')
})

it('does not mistake an explicit version gap for a metadata-only change', async () => {
  update(original.content + ' local')
  socket.page({ ...original, version: 'v3', title: 'Rename' }, 'missed')
  await vi.advanceTimersByTimeAsync(4000)
  expect(state.review?.version).toBe('v3')
  expect(apiFetch).toHaveBeenCalledTimes(1)
})

it('maps the cancelled IME selection through each remote edit', () => {
  const { onComposition } = editor.mock.calls[0][2]
  const apply = vi.spyOn(editor.mock.results[0].value, 'applyRemote')
  const first = {
    ...original,
    version: 'v2',
    content: 'New ' + original.content,
  }
  const last = {
    ...original,
    version: 'v3',
    content: first.content.replace('48', '48 items'),
  }
  onComposition(true)
  socket.page(first, original.version)
  socket.page(last, first.version)
  onComposition(false)
  expect(apply).toHaveBeenCalledExactlyOnceWith(last.content, [first.content])
  expect(state.status).toBe('saved')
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

it('releases the IME navigation guard when a failed acknowledgement freezes the editor', async () => {
  apiFetch.mockResolvedValueOnce(session)
  update('draft')
  const save = connection.flush()
  editor.mock.calls[0][2].onComposition(true)
  await vi.advanceTimersByTimeAsync(0)
  expect(await save).toBe(false)
  expect(state).toMatchObject({
    status: 'invalid',
    composing: false,
    dirty: true,
  })
  expect(connection.text()).toBe('draft')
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

async function joinInline(canEdit = true, page = original, deferJoin = false) {
  connection.destroy()
  editor.mockClear()
  socket = new MockSocket()
  apiFetch.mockReset().mockResolvedValueOnce({ ...session, canEdit, page })
  const onSelectionTools = vi.fn()
  connection = joinDocument(
    document.createElement('div'),
    'page',
    'author',
    'doc',
    (s) => {
      state = s
    },
    vi.fn(),
    { inline: true, onSelectionTools },
  )
  await vi.advanceTimersByTimeAsync(0)
  if (!deferJoin) socket.page(page)
  return onSelectionTools
}

it.each([true, false])(
  'revalidates a role changed while joining the room (canEdit %s)',
  async (canEdit) => {
    await joinInline(!canEdit)
    const clientId = state.clientId
    apiFetch.mockResolvedValueOnce({ ...session, canEdit })
    socket.onmessage({
      data: JSON.stringify({
        type: 'presence',
        members: [{ clientId, userId: 'author', username: 'test', canEdit }],
      }),
    })
    expect(state.canEdit).toBe(false)
    await vi.advanceTimersByTimeAsync(0)
    socket.page(original)
    expect(state.canEdit).toBe(canEdit)
    expect(state.status).toBe(canEdit ? 'saved' : 'viewer')
    expect(state.clientId).not.toBe(clientId)
    expect(apiFetch.mock.calls.every(([, init]) => !init.method)).toBe(true)
  },
)

it('rejects a socket joined under another account even if the role matches', async () => {
  await joinInline()
  socket.onmessage({
    data: JSON.stringify({
      type: 'presence',
      members: [
        {
          clientId: state.clientId,
          userId: 'other',
          username: 'peer',
          canEdit: true,
        },
      ],
    }),
  })
  expect(state.status).toBe('denied')
  expect(state.canEdit).toBe(false)
})

it('waits for a first clean live snapshot before opening history', async () => {
  await joinInline(true, original, true)
  expect(state.status).toBe('connecting')
  const ready = connection.readyForHistory()
  socket.page(original)
  expect(await ready).toBe(true)
  expect(state.status).toBe('saved')
  expect(apiFetch).toHaveBeenCalledTimes(1)
})

it('cancels queued history when typing starts without flushing the draft', async () => {
  await joinInline(true, original, true)
  connection.setAutoSave(false)
  const ready = connection.readyForHistory()
  update('local only')
  socket.page(original)
  expect(await ready).toBe(false)
  expect(connection.dirty()).toBe(true)
  expect(apiFetch).toHaveBeenCalledTimes(1)
})

it('expires queued history on timeout, lost access or disconnection', async () => {
  await joinInline(true, original, true)
  const expired = connection.readyForHistory()
  await vi.advanceTimersByTimeAsync(2000)
  expect(await expired).toBe(false)
  const denied = connection.readyForHistory()
  socket.onclose({ code: 4403 })
  expect(await denied).toBe(false)
  expect(await connection.readyForHistory()).toBe(false)
  await joinInline(true, original, true)
  const leaving = connection.readyForHistory()
  connection.destroy()
  expect(await leaving).toBe(false)
})

it('does not offer the committed autosave on reload before the PUT returns', async () => {
  const page = { ...original, content: '已核', version: 'written' }
  apiFetch.mockReturnValueOnce(new Promise(() => {}))
  update(page.content)
  await vi.advanceTimersByTimeAsync(650)
  expect(state.status).toBe('saving')
  const { clientId, version } = JSON.parse(apiFetch.mock.calls[1][1].body)
  socket.page(page, version, clientId)
  expect(state.status).toBe('saving')
  await joinInline(true, page)
  expect(state.drafts).toEqual([])
  expect(connection.text()).toBe(page.content)
  await vi.advanceTimersByTimeAsync(1000)
  expect(apiFetch).toHaveBeenCalledTimes(1)
})

it('skips an identical autosave on entry without deleting an unconfirmed or private draft', async () => {
  const page = { ...original, content: '已核', version: 'written' }
  const reader = draftStore('author', 'page', 'reader', 'epoch')
  draftStore('author', 'page', 'manual', 'epoch').write(
    page.content,
    original.version,
    original.content,
    true,
  )
  apiFetch.mockReturnValueOnce(new Promise(() => {}))
  update(page.content)
  await vi.advanceTimersByTimeAsync(650)
  expect(state.status).toBe('saving')
  // No room event or HTTP response reached this tab before it left.
  await joinInline(true, page)
  expect(state.drafts).toMatchObject([
    { content: page.content, manualSave: true },
  ])
  expect(reader.read()).toHaveLength(2)
  expect(apiFetch).toHaveBeenCalledTimes(1)
})

it('compares recovery candidates with the current room snapshot across a late save', async () => {
  const saved = { ...original, content: '已核', version: 'written' }
  const writer = draftStore('author', 'page', 'other', 'epoch')
  writer.write(saved.content, original.version, original.content)
  await joinInline()
  expect(state.drafts).toHaveLength(1)
  socket.page(saved, original.version)
  expect(state.drafts).toEqual([])
  // An undo that happened after sending the write must reappear if the
  // room reports a newer version than the initial read.
  writer.write(original.content, original.version, original.content)
  await joinInline()
  expect(state.drafts).toEqual([])
  socket.page(saved, original.version)
  expect(state.drafts).toMatchObject([{ content: original.content }])
  expect(apiFetch).toHaveBeenCalledTimes(1)
})

it('keeps an acknowledged autosave out of recovery across further saves and reloads', async () => {
  const saved = { ...original, content: '已核', version: 'written' }
  const newer = { ...saved, content: '下次编辑', version: 'next' }
  const writer = draftStore('author', 'page', 'other', 'epoch')
  const reader = draftStore('author', 'page', 'reader', 'epoch')
  writer.write(saved.content, original.version, original.content)
  await joinInline(true, saved)
  expect(state.drafts).toEqual([])
  socket.page(newer, saved.version)
  expect(state.drafts).toEqual([])
  await joinInline(true, newer)
  expect(state.drafts).toEqual([])
  expect(reader.read()).toMatchObject([{ content: saved.content }])
  writer.write('新的未发送内容', newer.version, newer.content)
  await joinInline(true, newer)
  expect(state.drafts).toMatchObject([{ content: '新的未发送内容' }])
})

it('only retires the submitting tab backup and waits for the HTTP history result', async () => {
  const page = { ...original, content: '已核', version: 'written' }
  const reader = draftStore('author', 'page', 'reader', 'epoch')
  draftStore('author', 'page', 'other', 'epoch').write(
    page.content,
    original.version,
    original.content,
  )
  draftStore('author', 'page', 'manual', 'epoch').write(
    page.content,
    'older',
    'earlier text',
    true,
  )
  const others = reader.read()
  let finish!: (value: unknown) => void
  apiFetch.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve
    }),
  )
  update(page.content)
  await vi.advanceTimersByTimeAsync(650)
  expect(reader.read()).toHaveLength(3)
  socket.page(page, original.version, state.clientId)
  expect(reader.read()).toEqual(others)
  expect(state.snapshot).toEqual(original)
  finish({ ...session, page: { ...page, revisionFailed: true } })
  await vi.advanceTimersByTimeAsync(0)
  expect(state.status).toBe('historyFailed')
  expect(reader.read()).toEqual(others)
})

it('preserves later typing and undo relative to the committed save during a delayed response', async () => {
  const page = { ...original, content: '已核', version: 'written' }
  const reader = draftStore('author', 'page', 'reader', 'epoch')
  apiFetch.mockReturnValueOnce(new Promise(() => {}))
  update(page.content)
  await vi.advanceTimersByTimeAsync(650)
  update('已核，继续写')
  socket.page(page, original.version, state.clientId)
  expect(reader.read()).toMatchObject([
    {
      content: '已核，继续写',
      original: page.content,
      version: page.version,
    },
  ])
  update(original.content)
  window.dispatchEvent(new Event('offline'))
  await joinInline(true, page)
  expect(state.drafts).toMatchObject([
    {
      content: original.content,
      original: page.content,
      version: page.version,
    },
  ])
})

it.each([
  { reason: 'another tab', clientId: 'other' },
  { reason: 'missing previous version', previous: '' },
  { reason: 'different previous version', previous: 'older' },
  { reason: 'missing new version', version: '' },
  { reason: 'unsubmitted text', sent: '已' },
  { reason: 'manual draft', manual: true },
  { reason: 'site restore', generation: 'new' },
])(
  'keeps the backup despite identical broadcast text ($reason)',
  async (test) => {
    const page = {
      ...original,
      content: '已核',
      version: test.version ?? 'written',
      generation: test.generation ?? original.generation,
    }
    apiFetch.mockReturnValueOnce(new Promise(() => {}))
    update(test.sent ?? page.content)
    await vi.advanceTimersByTimeAsync(650)
    if (test.sent) update(page.content)
    if (test.manual) connection.setAutoSave(false)
    const reader = draftStore('author', 'page', 'reader', 'epoch')
    const before = reader.read()
    expect(before).toHaveLength(1)
    socket.page(
      page,
      test.previous ?? original.version,
      test.clientId ?? state.clientId,
    )
    expect(reader.read()).toEqual(before)
  },
)

const calloutSource = ':::info\n**标题**\n\n开会\n:::'
const toggleSource = ':::collapsed 最新\n**新正文**\n:::'
const formulaSource = '$$\nx\n$$'
const withContent = (...parts: string[]) =>
  [original.content, ...parts, formulaSource].join('\n\n')

it.each([
  ['add', withContent(), withContent(calloutSource)],
  ['edit', withContent(calloutSource), withContent(toggleSource)],
  ['remove', withContent(toggleSource), withContent()],
])(
  'restores an explicit inline draft with a safe structured block change (%s)',
  async (_, content, recovered) => {
    draftStore('author', 'page', 'tab', 'epoch').write(
      recovered,
      original.version,
      content,
    )
    await joinInline(true, { ...original, content })
    expect(connection.text()).toBe(content)
    connection.restore(state.drafts[0])
    expect(connection.text()).toBe(recovered)
    expect(connection.dirty()).toBe(true)
    expect(state.drafts).toHaveLength(0)
  },
)

it.each([
  ['older version', withContent(calloutSource), 'older'],
  ['different base', withContent(calloutSource), original.version, 'different'],
  ['missing formula', calloutSource],
  ['duplicate formula', withContent(calloutSource, formulaSource)],
  ['rewritten formula', withContent(calloutSource).replace('\nx\n', '\ny\n')],
  ['nested formula', withContent(':::info\n' + formulaSource + '\n:::')],
  ['unsupported directive', withContent(':::collapsed\nno title\n:::')],
])(
  'keeps a rejected structured draft intact (%s)',
  async (_, recovered, version = original.version, base = withContent()) => {
    const content = withContent()
    draftStore('author', 'page', 'tab', 'epoch').write(recovered, version, base)
    await joinInline(true, { ...original, content })
    const draft = state.drafts[0]
    expect(draft.content).toBe(recovered)
    connection.restore(draft)
    expect(connection.text()).toBe(content)
    expect(connection.dirty()).toBe(false)
    expect(state.drafts).toContain(draft)
  },
)

it('removes a withdrawn recovery choice before a queued storage event can arrive', async () => {
  const other = draftStore('author', 'page', 'tab', 'epoch')
  other.write('withdrawn', original.version, original.content)
  await joinInline()
  const offered = state.drafts[0]
  other.remove()
  connection.restore(offered)
  expect(state.drafts).toEqual([])
  expect(connection.text()).toBe(original.content)
  expect(connection.dirty()).toBe(false)
  await vi.advanceTimersByTimeAsync(4000)
  expect(apiFetch).toHaveBeenCalledTimes(1)
})

it('tracks changed and cleared candidates without importing live typing or stale event data', async () => {
  const other = draftStore('author', 'page', 'tab', 'epoch')
  other.write('first', original.version, original.content)
  await joinInline()
  const offered = state.drafts[0]
  const active = draftStore('author', 'page', 'active', 'epoch')
  active.write('typing', original.version, original.content)
  const key = other.read()[0].key
  window.dispatchEvent(new StorageEvent('storage', { key }))
  expect(state.drafts).toEqual([offered])
  other.write('latest', original.version, original.content)
  window.dispatchEvent(
    new StorageEvent('storage', { key: offered.key, newValue: null }),
  )
  expect(state.drafts.map((d) => d.content)).toEqual(['latest'])
  connection.restore(offered)
  connection.forget(offered)
  expect(connection.text()).toBe(original.content)
  expect(active.read()[0].content).toBe('latest')
  localStorage.clear()
  window.dispatchEvent(new StorageEvent('storage', { key: null }))
  expect(state.drafts).toEqual([])
})

it('will not discard a replacement with a different base but identical content and timestamp', async () => {
  const other = draftStore('author', 'page', 'tab', 'epoch')
  other.write('same', original.version, original.content)
  await joinInline()
  const offered = state.drafts[0]
  other.write('same', original.version, 'new base')
  connection.forget(offered)
  const { writeId, ...prior } = offered
  expect(state.drafts[0].writeId).not.toBe(writeId)
  expect(state.drafts[0]).toEqual({
    ...prior,
    writeId: expect.any(String),
    original: 'new base',
  })
  connection.forget(state.drafts[0])
  expect(state.drafts).toEqual([])
  expect(localStorage.getItem(offered.key)).toBeNull()
})

it('accepts a valid recovery only for this account, page and site generation', async () => {
  for (const [user, id, generation] of [
    ['other', 'page', 'epoch'],
    ['author', 'other', 'epoch'],
    ['author', 'page', 'restored'],
  ]) {
    draftStore(user, id, 'tab', generation).write(
      'unrelated',
      original.version,
      original.content,
    )
  }
  draftStore('author', 'page', 'tab', 'epoch').write(
    'valid',
    original.version,
    original.content,
  )
  await joinInline()
  expect(state.drafts.map((d) => d.content)).toEqual(['valid'])
  const offered = state.drafts[0]
  connection.restore(offered)
  expect(connection.text()).toBe('valid')
  expect(connection.dirty()).toBe(true)
  expect(state.drafts).toEqual([])
  expect(localStorage.getItem(offered.key)).toBeNull()
  expect(draftStore('author', 'page', 'other', 'epoch').read()[0].content).toBe(
    'valid',
  )
})

it('follows confirmed snapshots in the reading view without mounting a hidden editor', async () => {
  await joinInline(false)
  expect(state).toMatchObject({
    status: 'viewer',
    canEdit: false,
    snapshot: original,
  })
  const page = {
    ...original,
    content: 'Next',
    version: 'v2',
    pageVersion: 'tree2',
  }
  socket.page(page, original.version)
  expect(state.snapshot).toEqual(page)
  expect(editor).not.toHaveBeenCalled()
  expect(await connection.flush()).toBe(false)
  expect(apiFetch).toHaveBeenCalledTimes(1)
  socket.page({ ...page, generation: 'other-site' })
  expect(state.status).toBe('restored')
  expect(state.snapshot).toBeUndefined()
})

it('cancels scheduled writes, keeps a local copy and never flushes a manual draft on reconnect', async () => {
  update('local')
  connection.setAutoSave(false)
  expect(state).toMatchObject({
    manualSave: true,
    status: 'pending',
    dirty: true,
  })
  expect(await connection.flush()).toBe(false)
  await vi.advanceTimersByTimeAsync(5000)
  expect(apiFetch).toHaveBeenCalledTimes(1)
  expect(
    draftStore('author', 'page', 'another', 'epoch').read()[0].content,
  ).toBe('local')
  apiFetch.mockResolvedValueOnce(session)
  connection.retry()
  await vi.advanceTimersByTimeAsync(0)
  socket.page(original)
  await vi.advanceTimersByTimeAsync(5000)
  expect(apiFetch).toHaveBeenCalledTimes(2)
  expect(connection.text()).toBe('local')
  expect(state.status).toBe('pending')
})

it('still requires consent when a manual draft is restored in a new auto-save session', async () => {
  connection.setAutoSave(false)
  update('private')
  await joinInline()
  expect(state.manualSave).toBe(false)
  const draft = state.drafts[0]
  expect(draft.manualSave).toBe(true)
  connection.restore(draft)
  expect(state).toMatchObject({ manualSave: true, status: 'pending' })
  expect(await connection.flush()).toBe(false)
  await vi.advanceTimersByTimeAsync(5000)
  expect(apiFetch).toHaveBeenCalledTimes(1)
  expect(connection.text()).toBe('private')
})

it('a manual save only sends the text present at the time of the click', async () => {
  connection.setAutoSave(false)
  update('ready')
  let ack!: (value: unknown) => void
  apiFetch.mockReturnValueOnce(
    new Promise((resolve) => {
      ack = resolve
    }),
  )
  const saving = connection.saveNow()
  expect(JSON.parse(apiFetch.mock.calls[1][1].body).content).toBe('ready')
  update('ready and still editing')
  ack({ ...session, page: { ...original, content: 'ready', version: 'v2' } })
  await saving
  await vi.advanceTimersByTimeAsync(5000)
  expect(apiFetch).toHaveBeenCalledTimes(2)
  expect(connection.text()).toBe('ready and still editing')
  expect(state).toMatchObject({ status: 'pending', manualSave: true })
})

it('enabling auto-save does not publish an existing private draft without consent', async () => {
  connection.setAutoSave(false)
  update('private')
  connection.setAutoSave(true)
  await vi.advanceTimersByTimeAsync(5000)
  expect(apiFetch).toHaveBeenCalledTimes(1)
  expect(state.manualSave).toBe(true)
  apiFetch.mockResolvedValueOnce({
    ...session,
    page: { ...original, content: 'private', version: 'v2' },
  })
  await connection.saveNow()
  expect(state).toMatchObject({ status: 'saved', manualSave: false })
  update('auto')
  apiFetch.mockResolvedValueOnce({
    ...session,
    page: { ...original, content: 'auto', version: 'v3' },
  })
  await vi.advanceTimersByTimeAsync(1000)
  expect(apiFetch).toHaveBeenCalledTimes(3)
  expect(state.status).toBe('saved')
})

it('joins a pending autosave and flushes further changes once against the acknowledged version', async () => {
  const onSelectionTools = await joinInline()
  expect(editor.mock.calls[0][2]).toMatchObject({
    inline: true,
    onSelectionTools,
  })
  let release!: (value: unknown) => void
  const first = { ...original, content: 'first', version: 'v2' }
  const next = { ...original, content: 'last', version: 'v3' }
  apiFetch
    .mockReturnValueOnce(
      new Promise((resolve) => {
        release = resolve
      }),
    )
    .mockResolvedValueOnce({ ...session, page: next })
  update('first')
  await vi.advanceTimersByTimeAsync(650)
  const leaving = connection.flush()
  update('last')
  const keyboard = connection.flush()
  expect(state.snapshot).toEqual(original)
  expect(apiFetch).toHaveBeenCalledTimes(2)
  socket.page(first, original.version)
  release({ ...session, page: first })
  await vi.advanceTimersByTimeAsync(0)
  expect(await Promise.all([leaving, keyboard])).toEqual([true, true])
  expect(state.snapshot).toEqual(next)
  expect(state.dirty).toBe(false)
  expect(JSON.parse(apiFetch.mock.calls[2][1].body)).toMatchObject({
    content: 'last',
    version: 'v2',
  })
  expect(await connection.flush()).toBe(true)
  await vi.advanceTimersByTimeAsync(15000)
  expect(apiFetch).toHaveBeenCalledTimes(3)
})

it('does not send an IME candidate or an unresolved draft on flush', async () => {
  const { onComposition } = editor.mock.calls[0][2]
  onComposition(true)
  expect(state.composing).toBe(true)
  expect(await connection.flush()).toBe(false)
  const page = { ...original, content: 'Stock 12\n\nInitial', version: 'v2' }
  socket.page(page, original.version)
  expect(state.snapshot).toEqual(original)
  update('Stock 72\n\nInitial')
  onComposition(false)
  expect(state.composing).toBe(false)
  expect(state.status).toBe('conflict')
  expect(state.snapshot).toEqual(page)
  expect(await connection.flush()).toBe(false)
  expect(apiFetch).toHaveBeenCalledTimes(1)
})

it('keeps an IME edit between two remote changes and saves only against the last version', async () => {
  const base = { ...original, content: 'First\n\nMiddle\n\nLast' }
  await joinInline(true, base)
  const { onComposition } = editor.mock.calls[0][2]
  const content = 'Top\n\nMiddle 中文\n\nBottom'
  apiFetch.mockResolvedValueOnce({
    ...session,
    page: { ...base, version: 'saved', content },
  })
  onComposition(true)
  socket.page(
    { ...base, version: 'v2', content: 'Top\n\nMiddle\n\nLast' },
    base.version,
  )
  socket.page(
    { ...base, version: 'v3', content: 'Top\n\nMiddle\n\nBottom' },
    'v2',
  )
  await vi.advanceTimersByTimeAsync(4000)
  expect(state.snapshot).toEqual(base)
  expect(apiFetch).toHaveBeenCalledTimes(1)
  update('First\n\nMiddle 中文\n\nLast')
  onComposition(false)
  expect(connection.text()).toBe(content)
  await vi.advanceTimersByTimeAsync(4000)
  expect(apiFetch).toHaveBeenCalledTimes(2)
  expect(JSON.parse(apiFetch.mock.calls[1][1].body)).toMatchObject({
    version: 'v3',
    content,
  })
  expect(state.status).toBe('saved')
})

function stockPage(version: string, stock: number, note = 'Initial') {
  return { ...original, version, content: `Stock ${stock}\n\n${note}` }
}

it.each([
  { reason: 'a missing update', previous: 'missed' },
  { reason: 'an external restore', previous: undefined },
])(
  'still requires review after $reason inside a buffered sequence',
  async ({ previous }) => {
    const { onComposition } = editor.mock.calls[0][2]
    onComposition(true)
    socket.page(stockPage('v2', 36), original.version)
    socket.page(stockPage('v3', 24), previous)
    socket.page(stockPage('v4', 12), 'v3')
    update(original.content + ' local')
    onComposition(false)
    await vi.advanceTimersByTimeAsync(4000)
    expect(state.status).toBe('conflict')
    expect(state.review?.version).toBe('v4')
    expect(connection.text()).toBe(original.content + ' local')
    expect(apiFetch).toHaveBeenCalledTimes(1)
  },
)

it('keeps the local IME edit and reviews a buffered conflict against the newest remote text', async () => {
  const { onComposition } = editor.mock.calls[0][2]
  const latest = stockPage('v3', 24, 'Updated')
  onComposition(true)
  socket.page(stockPage('v2', 24), original.version)
  socket.page(latest, 'v2')
  update('Stock 12\n\nInitial')
  onComposition(false)
  await vi.advanceTimersByTimeAsync(4000)
  expect(state).toMatchObject({
    status: 'conflict',
    review: { version: latest.version },
    conflict: latest.content,
  })
  expect(connection.text()).toBe('Stock 12\n\nInitial')
  expect(state.review?.plan?.resolve(['local'])).toBe('Stock 12\n\nUpdated')
  expect(apiFetch).toHaveBeenCalledTimes(1)
})

it.each(['auto', 'manual'])(
  'rebases later typing past a delayed %s save echo and two remote updates',
  async (mode) => {
    const own = stockPage('own', 48, 'First')
    const saved = stockPage('saved', 24, 'First and second')
    let release!: (value: unknown) => void
    apiFetch
      .mockReturnValueOnce(
        new Promise((resolve) => {
          release = resolve
        }),
      )
      .mockResolvedValueOnce({ ...session, page: saved })
    connection.setAutoSave(mode === 'auto')
    update(own.content)
    if (mode === 'manual') void connection.saveNow()
    else await vi.advanceTimersByTimeAsync(650)
    socket.page(own, original.version, state.clientId)
    update(own.content + ' and second')
    socket.page(stockPage('v2', 36, 'First'), own.version)
    socket.page(stockPage('v3', 24, 'First'), 'v2')
    expect(state.status).toBe('saving')
    release({ ...session, page: own })
    await vi.advanceTimersByTimeAsync(4000)
    expect(connection.text()).toBe(saved.content)
    if (mode === 'manual') {
      expect(state.status).toBe('pending')
      expect(await connection.flush()).toBe(false)
      expect(apiFetch).toHaveBeenCalledTimes(2)
      await connection.saveNow()
    }
    expect(state.status).toBe('saved')
    expect(apiFetch).toHaveBeenCalledTimes(3)
    expect(JSON.parse(apiFetch.mock.calls[2][1].body)).toMatchObject({
      version: 'v3',
      content: saved.content,
    })
  },
)

it('retries a 409 once against the last of two ordered broadcasts', async () => {
  const saved = stockPage('saved', 24, 'Initial local')
  apiFetch
    .mockRejectedValueOnce(new ApiError('Conflict', 409))
    .mockResolvedValueOnce({
      ...session,
      page: saved,
    })
  update(original.content + ' local')
  await vi.advanceTimersByTimeAsync(650)
  expect(state.status).toBe('saving')
  socket.page(stockPage('v2', 36), original.version)
  socket.page(stockPage('v3', 24), 'v2')
  await vi.advanceTimersByTimeAsync(4000)
  expect(state.status).toBe('saved')
  expect(apiFetch).toHaveBeenCalledTimes(3)
  expect(JSON.parse(apiFetch.mock.calls[2][1].body)).toMatchObject({
    version: 'v3',
    content: saved.content,
  })
})

it('merges both ends around a local edit in one paragraph and ignores a duplicate broadcast', async () => {
  const { onComposition } = editor.mock.calls[0][2]
  const first = {
    ...original,
    version: 'v2',
    content: 'New ' + original.content,
  }
  const last = {
    ...original,
    version: 'v3',
    content: first.content.replace('48', '48 items'),
  }
  connection.setAutoSave(false)
  onComposition(true)
  socket.page(first, original.version)
  socket.page(first, original.version)
  socket.page(last, first.version)
  update(original.content.replace('Stock', 'Sto已核ck'))
  onComposition(false)
  await vi.advanceTimersByTimeAsync(4000)
  expect(connection.text()).toBe('New Sto已核ck 48 items\n\nInitial')
  expect(state.snapshot).toEqual(last)
  expect(state.status).toBe('pending')
  expect(apiFetch).toHaveBeenCalledTimes(1)
})

it('keeps the latest snapshot for review when a burst exceeds the replay limit', async () => {
  const { onComposition } = editor.mock.calls[0][2]
  onComposition(true)
  let previous = original.version
  for (let i = 1; i <= 18; i++) {
    socket.page(stockPage('v' + i, i), previous)
    previous = 'v' + i
  }
  update(original.content + ' local')
  onComposition(false)
  await vi.advanceTimersByTimeAsync(4000)
  expect(state.review?.version).toBe('v18')
  expect(connection.text()).toBe(original.content + ' local')
  expect(apiFetch).toHaveBeenCalledTimes(1)
})

it('limits a navigation wait without cancelling or retrying the pending save', async () => {
  let release!: (value: unknown) => void
  apiFetch.mockReturnValueOnce(
    new Promise((resolve) => {
      release = resolve
    }),
  )
  update('last')
  const leaving = connection.flush()
  expect(state.status).toBe('saving')
  await vi.advanceTimersByTimeAsync(10000)
  expect(await leaving).toBe(false)
  expect(state.dirty).toBe(true)
  const pending = connection.flush()
  release({ ...session, page: { ...original, content: 'last', version: 'v2' } })
  expect(await pending).toBe(true)
  expect(apiFetch).toHaveBeenCalledTimes(2)
})

it('rejects pending flushes on disconnect and ignores callbacks from a destroyed page', async () => {
  let release!: (value: unknown) => void
  apiFetch.mockReturnValueOnce(
    new Promise((resolve) => {
      release = resolve
    }),
  )
  update('offline')
  const saving = connection.flush()
  window.dispatchEvent(new Event('offline'))
  expect(await saving).toBe(false)
  expect(await connection.flush()).toBe(false)
  connection.destroy()
  update('stale callback')
  release({
    ...session,
    page: { ...original, content: 'offline', version: 'v2' },
  })
  await vi.advanceTimersByTimeAsync(15000)
  expect(draftStore('author', 'page', 'next', 'epoch').read()[0].content).toBe(
    'offline',
  )
  expect(apiFetch).toHaveBeenCalledTimes(2)
})

it('publishes the remapped selection after a remote save only if the inline editor has focus', async () => {
  await joinInline()
  const { focusedSelection } = editor.mock.results[0].value
  const { onSelection } = editor.mock.calls[0][2]
  onSelection(1, 3)
  focusedSelection.mockReturnValue({ anchor: 6, head: 8 })
  socket.page(
    { ...original, content: 'Other ' + original.content, version: 'v2' },
    original.version,
  )
  await vi.advanceTimersByTimeAsync(100)
  expect(socket.send).toHaveBeenCalledTimes(1)
  expect(JSON.parse(socket.send.mock.calls[0][0])).toEqual({
    type: 'cursor',
    version: 'v2',
    anchor: 6,
    head: 8,
  })
  focusedSelection.mockReturnValue(undefined)
  socket.page({ ...original, version: 'v3' }, 'v2')
  await vi.advanceTimersByTimeAsync(100)
  expect(socket.send).toHaveBeenCalledTimes(1)
})

it('jump targets must be active editors with a cursor on the confirmed local version', async () => {
  await joinInline()
  const { locate } = editor.mock.results[0].value
  const peer = {
    clientId: 'abcdef',
    userId: 'peer',
    username: 'peer',
    canEdit: true,
    version: 'original',
    anchor: 1,
    head: 4,
  }
  socket.onmessage({
    data: JSON.stringify({
      type: 'presence',
      members: [
        peer,
        { ...peer, clientId: state.clientId, userId: session.userId },
        { ...peer, clientId: 'bbbbbb', canEdit: false },
        { ...peer, clientId: '222222', version: 'old' },
        { ...peer, clientId: '333333', anchor: -1 },
      ],
    }),
  })
  for (const id of [state.clientId!, 'bbbbbb', '222222', '333333', 'missing']) {
    expect(connection.locate(id)).toBe(false)
  }
  expect(connection.locate(peer.clientId)).toBe(true)
  expect(locate).toHaveBeenCalledExactlyOnceWith(4, peer.clientId)
  update('rebase required')
  expect(connection.locate(peer.clientId)).toBe(false)
  expect(locate).toHaveBeenCalledTimes(1)
})

it('drops the editor immediately on a role change and never publishes a draft on promotion', async () => {
  await joinInline()
  const oldEditor = editor.mock.results[0].value
  const firstId = state.clientId
  const stale = update
  update('unconfirmed')
  apiFetch.mockResolvedValueOnce({ ...session, canEdit: false })
  socket.onclose({ code: 4403 })
  expect(oldEditor.destroy).toHaveBeenCalledTimes(1)
  expect(state.snapshot).toBeUndefined()
  expect(state.canEdit).toBe(false)
  stale('discarded')
  expect(connection.text()).toBe('')
  await vi.advanceTimersByTimeAsync(0)
  socket.page(original)
  expect(state.status).toBe('viewer')
  expect(state.drafts).toEqual([])
  expect(state.clientId).not.toBe(firstId)
  expect(editor).toHaveBeenCalledTimes(1)
  apiFetch.mockResolvedValueOnce(session)
  socket.onclose({ code: 4403 })
  await vi.advanceTimersByTimeAsync(0)
  socket.page(original)
  expect(editor).toHaveBeenCalledTimes(2)
  expect(state.status).toBe('saved')
  expect(state.drafts[0].content).toBe('unconfirmed')
  stale('stale from editor one')
  await vi.advanceTimersByTimeAsync(5000)
  expect(connection.text()).toBe(original.content)
  expect(apiFetch.mock.calls.every(([, init]) => !init.method)).toBe(true)
})

it.each([4403, 4401])(
  'keeps the newest draft through a full store and role change (socket %i)',
  async (code) => {
    await joinInline()
    connection.setAutoSave(false)
    update('older copy on disk')
    const storage = vi
      .spyOn(Storage.prototype, 'setItem')
      .mockImplementation(() => {
        throw new DOMException('full', 'QuotaExceededError')
      })
    async function changeRole(canEdit: boolean) {
      apiFetch.mockResolvedValueOnce({ ...session, canEdit })
      socket.onclose({ code })
      await vi.advanceTimersByTimeAsync(0)
      socket.page(original)
    }
    try {
      update('first failed write')
      update('latest private text')
      expect(state.storageFailed).toBe(true)
      const stale = update
      await changeRole(false)
      stale('late callback')
      const readOnlyUnload = new Event('beforeunload', { cancelable: true })
      window.dispatchEvent(readOnlyUnload)
      expect(readOnlyUnload.defaultPrevented).toBe(true)
      expect(state).toMatchObject({
        status: 'viewer',
        drafts: [],
        storageFailed: false,
        snapshot: original,
      })
      expect(connection.text()).toBe(original.content)
      connection.setAutoSave(true)
      await changeRole(true)
      expect(state.drafts).toEqual([
        expect.objectContaining({
          content: 'latest private text',
          inMemory: true,
          manualSave: true,
        }),
      ])
      const recovery = state.drafts[0]
      window.dispatchEvent(new StorageEvent('storage', { key: recovery.key }))
      const unload = new Event('beforeunload', { cancelable: true })
      window.dispatchEvent(unload)
      expect(unload.defaultPrevented).toBe(true)
      expect(connection.text()).toBe(original.content)
      connection.restore(recovery)
      expect(connection.text()).toBe('latest private text')
      expect(state.drafts).toEqual([])
      expect(await connection.flush()).toBe(false)
      update('after recovery')
      await changeRole(false)
      await changeRole(true)
      expect(state.drafts.map((d) => d.content)).toEqual(['after recovery'])
      connection.restore(recovery)
      expect(connection.text()).toBe(original.content)
      connection.restore(state.drafts[0])
      await vi.advanceTimersByTimeAsync(5000)
      expect(apiFetch.mock.calls.every(([, init]) => !init.method)).toBe(true)
      expect(state).toMatchObject({ manualSave: true, storageFailed: true })
      apiFetch.mockResolvedValueOnce({
        ...session,
        page: { ...original, version: 'saved', content: 'after recovery' },
      })
      await connection.saveNow()
      expect(state).toMatchObject({
        status: 'saved',
        dirty: false,
        storageFailed: false,
      })
      expect(draftStore('author', 'page', 'check', 'epoch').read()).toEqual([])
      const savedUnload = new Event('beforeunload', { cancelable: true })
      window.dispatchEvent(savedUnload)
      expect(savedUnload.defaultPrevented).toBe(false)
    } finally {
      storage.mockRestore()
    }
  },
)

it('isolates failed writes and does not discard a newer in-memory draft', () => {
  const author = draftStore('a', 'doc', 'first', 'site')
  const reader = draftStore('a', 'doc', 'other', 'site')
  const storage = vi
    .spyOn(Storage.prototype, 'setItem')
    .mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError')
    })
  try {
    author.write('one', 'v', 'base')
    const stale = reader.read()[0]
    author.write('two', 'v', 'base')
    reader.remove(stale)
    expect(reader.read().map((d) => d.content)).toEqual(['two'])
    expect(author.read()).toEqual([])
    expect(draftStore('b', 'doc', 'other', 'site').read()).toEqual([])
    expect(draftStore('a', 'new', 'other', 'site').read()).toEqual([])
    expect(draftStore('a', 'doc', 'other', 'restored').read()).toEqual([])
    reader.remove(reader.read()[0])
    expect(reader.read()).toEqual([])
  } finally {
    storage.mockRestore()
    author.remove()
  }
})

it('retires a resumed disk draft after a successful manual save even when the store stayed full', async () => {
  const source = draftStore('author', 'page', 'source', 'epoch')
  source.write('on disk', original.version, original.content, true)
  await joinInline()
  const storage = vi
    .spyOn(Storage.prototype, 'setItem')
    .mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError')
    })
  try {
    connection.restore(state.drafts[0])
    update('latest')
    expect(state.storageFailed).toBe(true)
    expect(localStorage.length).toBe(1)
    expect(state.drafts).toEqual([])
    await joinInline(false)
    expect(state.drafts).toEqual([])
    await joinInline()
    expect(state.drafts.map((d) => d.content)).toEqual(['latest'])
    connection.restore(state.drafts[0])
    expect(localStorage.length).toBe(1)
    expect(state.manualSave).toBe(true)
    apiFetch.mockResolvedValueOnce({
      ...session,
      page: { ...original, version: 'saved', content: 'latest' },
    })
    await connection.saveNow()
    expect(state.status).toBe('saved')
    expect(draftStore('author', 'page', 'check', 'epoch').read()).toEqual([])
    expect(state.drafts).toEqual([])
  } finally {
    storage.mockRestore()
  }
})

it.each([false, true])(
  'cleans up the exact fallback when storage recovers (other tab changed: %s)',
  async (changed) => {
    const source = draftStore('author', 'page', 'source', 'epoch')
    source.write('on disk', original.version, original.content, true)
    await joinInline()
    vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => {
      throw new DOMException('full', 'QuotaExceededError')
    })
    try {
      connection.restore(state.drafts[0])
      expect(state.storageFailed).toBe(true)
      if (changed)
        source.write('other tab edit', original.version, original.content, true)
      update('new local text')
      expect(state.storageFailed).toBe(false)
      const drafts = draftStore('author', 'page', 'check', 'epoch').read()
      expect(drafts.map((d) => d.content).sort()).toEqual(
        changed ? ['new local text', 'other tab edit'] : ['new local text'],
      )
    } finally {
      vi.mocked(Storage.prototype.setItem).mockRestore()
    }
  },
)
it.each(['Initial', 'Local note'])(
  'keeps buffered local typing if an intermediate shared edit was later overwritten (%s)',
  async (note) => {
    const { onComposition } = editor.mock.calls[0][2]
    connection.setAutoSave(false)
    onComposition(true)
    socket.page(stockPage('v2', 24), original.version)
    socket.page(stockPage('v3', 36), 'v2')
    const local = stockPage('mine', 24, note).content
    update(local)
    onComposition(false)
    await vi.advanceTimersByTimeAsync(4000)
    expect(connection.text()).toBe(local)
    expect(state.status).toBe('conflict')
    expect(state.review?.version).toBe('v3')
    expect(state.review?.plan?.resolve(['local'])).toBe(local)
    expect(
      draftStore('author', 'page', 'reader', 'epoch').read()[0].content,
    ).toBe(local)
    expect(apiFetch).toHaveBeenCalledTimes(1)
  },
)

it('retains a shared table cell during review even when a different local cell is still dirty', async () => {
  const table = (stock: number, note: string) =>
    '| Item | Qty | Note |\n| --- | --- | --- |\n| Tea | ' +
    stock +
    ' | ' +
    note +
    ' |'
  const base = { ...original, content: table(48, 'Initial') }
  await joinInline(true, base)
  const { onComposition } = editor.mock.calls[0][2]
  onComposition(true)
  socket.page(
    { ...base, content: table(24, 'Initial'), version: 'v2' },
    base.version,
  )
  socket.page({ ...base, content: table(36, 'Initial'), version: 'v3' }, 'v2')
  update(table(24, 'Local'))
  onComposition(false)
  await vi.advanceTimersByTimeAsync(4000)
  expect(state.status).toBe('conflict')
  expect(state.review?.plan?.resolve(['local'])).toBe(table(24, 'Local'))
  expect(state.review?.plan?.resolve(['remote'])).toBe(table(36, 'Local'))
  expect(apiFetch).toHaveBeenCalledTimes(1)
})

it('keeps matching edits without review when later peer edits stay independent', async () => {
  const { onComposition } = editor.mock.calls[0][2]
  onComposition(true)
  socket.page(stockPage('v2', 24), original.version)
  socket.page(stockPage('v3', 24, 'Later'), 'v2')
  update(stockPage('mine', 24).content)
  onComposition(false)
  await vi.advanceTimersByTimeAsync(4000)
  expect(state.status).toBe('saved')
  expect(connection.text()).toBe(stockPage('v3', 24, 'Later').content)
  expect(apiFetch).toHaveBeenCalledTimes(1)
})

it('lets a peer overwrite a confirmed save after its own delayed echo', async () => {
  let complete!: (value: unknown) => void
  apiFetch.mockReturnValueOnce(
    new Promise((r) => {
      complete = r
    }),
  )
  const own = stockPage('own', 24)
  update(own.content)
  await vi.advanceTimersByTimeAsync(650)
  socket.page(own, original.version, state.clientId)
  socket.page(stockPage('v2', 36), own.version)
  complete({ ...session, page: own })
  await vi.advanceTimersByTimeAsync(4000)
  expect(state.status).toBe('saved')
  expect(connection.text()).toBe(stockPage('v2', 36).content)
  expect(apiFetch).toHaveBeenCalledTimes(2)
})
