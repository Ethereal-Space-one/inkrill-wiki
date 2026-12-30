import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { undo, redo } from 'prosemirror-history'
import { writeSheet, type Sheet } from '../smartsheet/model'
import { joinDocument, type LiveState } from './session'
import { draftStore } from './draft'
import { applyStructured } from './StructuredBlockCommands'

const fetchSession = vi.hoisted(() => vi.fn())
vi.mock('@/lib/api/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api/auth')>()),
  fetchWithAuth: fetchSession,
}))

function sheet(count = '12', done = 'false', id = 'tickets'): Sheet {
  return {
    kind: 'smartsheet',
    version: 1,
    id,
    title: '入场券',
    fields: [
      { id: 'count', name: '数量', type: 'number', options: [] },
      { id: 'done', name: '已印', type: 'checkbox', options: [] },
    ],
    rows: [{ id: 'row', cells: { count, done } }],
    views: [
      {
        id: 'grid',
        name: '列表',
        kind: 'grid',
        groupBy: '',
        filters: [],
        sorts: [],
      },
    ],
    defaultView: 'grid',
  }
}
const doc = (s = sheet(), note = '附注') => [writeSheet(s)!, note].join('\n\n')
const original = {
  id: 'page',
  title: '活动',
  slug: 'club',
  path: '/club',
  version: 'base',
  pageVersion: 'v1',
  generation: 'site',
  content: doc(),
}
const identity = { userId: 'author', username: 'editor', canEdit: true }
let connection: ReturnType<typeof joinDocument>
let state: LiveState
let socket: Socket
class Socket {
  onmessage!: (event: { data: string }) => void
  close = vi.fn()
  sendPage(
    content: string,
    version = 'peer',
    clientId = 'peer',
    previousVersion = 'base',
  ) {
    this.onmessage({
      data: JSON.stringify({
        type: 'page',
        page: { ...original, content, version },
        clientId,
        previousVersion,
      }),
    })
  }
}
beforeEach(() => {
  vi.useFakeTimers()
  socket = new Socket()
  vi.stubGlobal(
    'WebSocket',
    class {
      constructor() {
        return socket
      }
    },
  )
  localStorage.clear()
  fetchSession.mockReset()
})
afterEach(() => {
  connection?.destroy()
  vi.unstubAllGlobals()
  vi.useRealTimers()
  localStorage.clear()
})

// Use real structured transactions, ProseMirror history and draft recovery.
// Simulate only the server so remote changes can arrive before a manual save.
async function start(content = doc(), autoSave = false) {
  fetchSession.mockResolvedValueOnce({
    ...identity,
    page: { ...original, content },
  })
  connection = joinDocument(
    document.createElement('div'),
    'page',
    'author',
    'doc',
    (s) => {
      state = s
    },
    () => {
      throw new Error('unexpected rejection')
    },
    { inline: true, autoSave },
  )
  await vi.advanceTimersByTimeAsync(0)
  socket.sendPage(content, 'base')
  const view = connection.commandView()!
  expect(state.status).toBe('saved')
  return view
}
const mine = sheet('30', 'true')

it.each([
  ['same whole sheet', doc(mine)],
  ['matching checkbox only', doc(sheet('12', 'true'))],
  [
    'matching checkbox plus a paragraph edit',
    doc(sheet('12', 'true'), '已确认'),
  ],
])(
  'does not undo a peer confirmation hidden under a local change (%s)',
  async (_, remote) => {
    const view = await start()
    expect(
      applyStructured(view, view.state, mine, view.state.doc.firstChild!),
    ).toBe(true)
    expect(undo(view.state)).toBe(true)
    socket.sendPage(remote)
    expect(state.snapshot?.version).toBe('peer')
    expect(undo(view.state, view.dispatch)).toBe(false)
    expect(connection.text()).toBe(
      doc(mine, remote.endsWith('已确认') ? '已确认' : '附注'),
    )
  },
)

it('preserves ordinary undo after a local acknowledgement and unrelated changes', async () => {
  const view = await start()
  expect(
    applyStructured(view, view.state, mine, view.state.doc.firstChild!),
  ).toBe(true)
  fetchSession.mockImplementationOnce(async () => {
    socket.sendPage(doc(mine), 'own', state.clientId)
    return {
      ...identity,
      page: { ...original, version: 'own', content: doc(mine) },
    }
  })
  await connection.saveNow()
  expect(state.status).toBe('saved')
  socket.sendPage(doc(mine, '已确认'), 'other', 'peer', 'own')
  expect(undo(view.state, view.dispatch)).toBe(true)
  expect(connection.text()).toBe(doc(sheet(), '已确认'))
  expect(redo(view.state, view.dispatch)).toBe(true)
  expect(connection.text()).toBe(doc(mine, '已确认'))
})

it('keeps the local sheet undo when a peer edits only a separate sheet', async () => {
  const other = sheet('4', 'false', 'materials')
  const view = await start(doc(sheet(), writeSheet(other)))
  expect(
    applyStructured(view, view.state, mine, view.state.doc.firstChild!),
  ).toBe(true)
  const remote = doc(sheet(), writeSheet(sheet('7', 'false', 'materials')))
  socket.sendPage(remote)
  expect(undo(view.state, view.dispatch)).toBe(true)
  expect(connection.text()).toBe(remote)
})

it.each([
  ['paragraph', doc(sheet(), '已确认'), []],
  ['other cell', doc(sheet('12', 'true')), []],
  ['same cell', doc(sheet('64')), ['local'] as const],
] as const)(
  'requires review to resume a manual sheet draft over a newer %s',
  async (_, remote, picks) => {
    draftStore('author', 'page', 'oldtab', 'site').write(
      doc(sheet('30')),
      'old',
      doc(),
      true,
    )
    await start(remote, true)
    connection.restore(state.drafts[0])
    expect(state.status).toBe('conflict')
    expect(state.review?.plan?.differences).toHaveLength(picks.length)
    connection.resolve('base', [...picks])
    const expected = remote
      .replace('"count":"12"', '"count":"30"')
      .replace('"count":"64"', '"count":"30"')
    expect(connection.text()).toBe(expected)
    await vi.advanceTimersByTimeAsync(3000)
    expect(state.manualSave).toBe(true)
    expect(fetchSession).toHaveBeenCalledTimes(1)
    fetchSession.mockResolvedValueOnce({
      ...identity,
      page: { ...original, version: 'saved', content: expected },
    })
    await connection.saveNow()
    expect(JSON.parse(fetchSession.mock.calls[1][1].body)).toMatchObject({
      version: 'base',
      content: expected,
    })
    expect(state.status).toBe('saved')
  },
)
