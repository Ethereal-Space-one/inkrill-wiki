import { fetchWithAuth, ApiError } from '@/lib/api/auth'
import { API_BASE_URL } from '@/lib/config'
import { draftStore, type Draft } from './draft'
import { openLiveEditor } from './liveEditor'
import { mergeParagraphs } from './merge'

type Snapshot = {
  id: string
  title: string
  path: string
  content: string
  version: string
  revisionFailed?: boolean
}
type Session = {
  page: Snapshot
  userId: string
  username: string
  canEdit: boolean
}
type Member = {
  clientId: string
  username: string
  canEdit: boolean
  anchor?: number
  head?: number
  version?: string
}
type Update = {
  type: 'page'
  page: Snapshot
  clientId?: string
  previousVersion?: string
}
type LiveEvent = Update | { type: 'presence'; members: Member[] }
export type LiveState = {
  title: string
  status:
    | 'connecting'
    | 'offline'
    | 'pending'
    | 'saving'
    | 'saved'
    | 'historyFailed'
    | 'viewer'
    | 'conflict'
    | 'unavailable'
    | 'invalid'
    | 'denied'
    | 'failed'
  members: (Member & { color: string })[]
  dirty: boolean
  storageFailed: boolean
  conflict?: string
  drafts: Draft[]
}

const palette = [
  '#1d4ed8',
  '#0f766e',
  '#b45309',
  '#a21caf',
  '#be123c',
  '#6d28d9',
]
// The room sorts members by client ID, so every screen resolves palette
// collisions in the same order, including tabs that joined later.
export function colorMembers(peers: Member[]) {
  const used = new Set<string>()
  return peers.map((peer) => {
    if (used.size === palette.length) used.clear()
    let index = parseInt(peer.clientId.slice(0, 6), 16) % palette.length
    while (used.has(palette[index])) index = (index + 1) % palette.length
    const color = palette[index]
    used.add(color)
    return { ...peer, color }
  })
}

function sessionId() {
  // crypto.randomUUID isn't available over plain HTTP on a LAN.
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 15) | 64
  bytes[8] = (bytes[8] & 63) | 128
  return Array.from(
    bytes,
    (n, i) =>
      ([4, 6, 8, 10].includes(i) ? '-' : '') + n.toString(16).padStart(2, '0'),
  ).join('')
}

export function joinDocument(
  host: HTMLElement,
  id: string,
  userId: string,
  label: string,
  render: (state: LiveState) => void,
  rejected: () => void,
) {
  const clientId = sessionId()
  const endpoint = '/api/pages/' + encodeURIComponent(id) + '/collaboration'
  const drafts = draftStore(userId, id, clientId)
  let editor: ReturnType<typeof openLiveEditor> | undefined
  let socket: WebSocket | undefined
  let base: Snapshot | undefined
  let content = ''
  let editable = false
  let online = false
  let writing = false
  let composing = false
  let stopped = false
  let conflict: Snapshot | undefined
  let buffered: Update | undefined
  let fatal: 'denied' | 'unavailable' | 'invalid' | undefined
  let failed = false
  let storageFailed = false
  let members: LiveState['members'] = []
  let previous: Draft[] = []
  let reconnectTimer: number | undefined
  let saveTimer: number | undefined
  let cursorTimer: number | undefined
  let selection: { anchor: number; head: number } | undefined
  let firstChange: number | undefined
  let attempt = 0
  let generation = 0

  function dirty() {
    return !!base && (content !== base.content || writing)
  }
  function status(): LiveState['status'] {
    if (fatal) return fatal
    if (conflict) return 'conflict'
    if (failed) return 'failed'
    if (!online) return !base && attempt === 0 ? 'connecting' : 'offline'
    if (!editable) return 'viewer'
    if (writing) return 'saving'
    if (dirty()) return 'pending'
    return base?.revisionFailed ? 'historyFailed' : 'saved'
  }
  function refresh() {
    if (stopped) return
    render({
      title: base?.title ?? '',
      status: status(),
      dirty: dirty(),
      members,
      storageFailed,
      conflict: conflict?.content,
      drafts: previous,
    })
  }
  function backup() {
    if (!base) return
    if (dirty()) storageFailed = !drafts.write(content, base.version)
    else {
      drafts.remove()
      storageFailed = false
    }
  }
  function presence() {
    editor?.setPeers(
      members.flatMap((peer) => {
        if (
          peer.clientId === clientId ||
          !peer.canEdit ||
          peer.version !== base?.version ||
          dirty() ||
          conflict ||
          peer.anchor === undefined ||
          peer.head === undefined
        )
          return []
        return [
          {
            clientId: peer.clientId,
            username: peer.username,
            anchor: peer.anchor,
            head: peer.head,
            color: peer.color,
          },
        ]
      }),
    )
  }
  function sendCursor() {
    window.clearTimeout(cursorTimer)
    cursorTimer = window.setTimeout(() => {
      if (
        !editable ||
        !online ||
        !selection ||
        !base ||
        dirty() ||
        conflict ||
        socket?.readyState !== WebSocket.OPEN
      )
        return
      socket.send(
        JSON.stringify({ type: 'cursor', ...selection, version: base.version }),
      )
    }, 60)
  }
  function disconnect() {
    generation++
    online = false
    window.clearTimeout(reconnectTimer)
    window.clearTimeout(saveTimer)
    window.clearTimeout(cursorTimer)
    socket?.close()
    socket = undefined
    members = []
    presence()
  }
  function freeze(reason: typeof fatal) {
    fatal = reason
    disconnect()
    editor?.setEditable(false)
    if (reason === 'denied' || reason === 'unavailable') {
      editor?.destroy()
      editor = undefined
      previous = []
      conflict = undefined
    }
    refresh()
  }
  function mount(page: Snapshot) {
    editor?.destroy()
    editor = undefined
    base = page
    content = page.content
    selection = undefined
    try {
      editor = openLiveEditor(host, content, {
        label,
        editable,
        onChange(value) {
          content = value
          backup()
          schedule()
        },
        onInvalid: rejected,
        onSelection(anchor, head) {
          selection = { anchor, head }
          sendCursor()
        },
        onComposition(active) {
          composing = active
          if (!active) {
            drain()
            schedule()
          }
        },
      })
    } catch {
      freeze('invalid')
    }
  }
  function receive(event: Update) {
    if (stopped || fatal || !base || !editor || event.page.id !== id) return
    if (event.page.version === base.version && !conflict) {
      if (event.page.revisionFailed && !base.revisionFailed) {
        base = event.page
        refresh()
      }
      return
    }
    if (writing || composing) {
      buffered = event
      return
    }
    const next = event.page
    // Rebase only when the server attests to the exact parent. In particular
    // never put the latest version on top of a stale offline edit.
    let merged: string | null = next.content
    if (conflict) merged = null
    else if (dirty() && content !== next.content) {
      merged =
        event.previousVersion === base.version
          ? mergeParagraphs(base.content, content, next.content)
          : null
    }
    if (merged === null) {
      conflict = next
      editor.setEditable(false)
    } else if (merged !== content && !editor.applyRemote(merged)) {
      freeze('invalid')
      return
    } else {
      base = next
      content = merged
      selection = undefined
      backup()
    }
    presence()
    schedule()
  }
  function drain() {
    if (!buffered || composing || writing) return
    const update = buffered
    buffered = undefined
    receive(update)
  }
  function schedule() {
    window.clearTimeout(saveTimer)
    if (!dirty()) firstChange = undefined
    refresh()
    if (
      stopped ||
      fatal ||
      failed ||
      !online ||
      !editable ||
      writing ||
      composing ||
      conflict ||
      !dirty()
    )
      return
    const now = Date.now()
    firstChange ??= now
    // Pause briefly between keystrokes, but publish continuous typing too.
    saveTimer = window.setTimeout(
      save,
      Math.min(650, Math.max(0, firstChange + 3000 - now)),
    )
  }
  function handleError(error: unknown) {
    const code = error instanceof ApiError ? error.status : 0
    if (code === 401 || code === 403) freeze('denied')
    else if (code === 404 || code === 410) freeze('unavailable')
    else if (code === 422) freeze('invalid')
    else if (code === 409) reconnect(true)
    else if (code >= 400 && code < 500) {
      failed = true
      refresh()
    } else reconnect()
  }
  async function save() {
    if (
      stopped ||
      fatal ||
      !base ||
      !online ||
      !editable ||
      writing ||
      composing ||
      conflict ||
      !dirty()
    )
      return
    firstChange = undefined
    writing = true
    const sent = content
    refresh()
    try {
      const response = await fetchWithAuth<Session>(endpoint, {
        method: 'PUT',
        body: JSON.stringify({
          version: base.version,
          content: sent,
          userId,
          clientId,
        }),
        signal: AbortSignal.timeout(15000),
      })
      if (stopped || fatal) return
      if (
        response.userId !== userId ||
        !response.canEdit ||
        response.page.id !== id
      ) {
        freeze('denied')
        return
      }
      if (response.page.content !== sent) {
        freeze('invalid')
        return
      }
      base = response.page
      writing = false
      backup()
      drain()
      sendCursor()
      schedule()
    } catch (error) {
      if (stopped || fatal) return
      // A simultaneous save may return 409 before its matching broadcast
      // arrives. Only that ordered event can prove a common base for rebase.
      if (error instanceof ApiError && error.status === 409 && online) {
        if (!buffered)
          await new Promise((resolve) => window.setTimeout(resolve, 250))
        if (stopped || fatal) return
        if (buffered && buffered.page.version !== base.version) {
          writing = false
          drain()
          return
        }
      }
      writing = false
      buffered = undefined
      handleError(error)
    } finally {
      writing = false
      if (!stopped && !fatal && !online && reconnectTimer === undefined)
        reconnect()
    }
  }
  function reconnect(immediate = false) {
    if (stopped || fatal) return
    disconnect()
    buffered = undefined
    const delay = immediate
      ? 0
      : Math.min(1000 * 2 ** Math.min(attempt++, 4), 15000)
    reconnectTimer = window.setTimeout(() => {
      reconnectTimer = undefined
      if (!writing) void connect()
    }, delay)
    refresh()
  }
  async function connect() {
    const ticket = ++generation
    try {
      const session = await fetchWithAuth<Session>(endpoint, {
        cache: 'no-store',
        signal: AbortSignal.timeout(15000),
      })
      if (stopped || generation !== ticket) return
      if (session.userId !== userId || session.page.id !== id) {
        freeze('denied')
        return
      }
      editable = session.canEdit
      if (!base) {
        if (editable) previous = drafts.read()
        mount(session.page)
      } else {
        if (!editable && dirty()) {
          freeze('denied')
          return
        }
        editor?.setEditable(editable && !conflict)
        receive({ type: 'page', page: session.page })
      }
      if (fatal) return
      const url = new URL(API_BASE_URL + endpoint + '/live', location.href)
      url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
      url.searchParams.set('clientId', clientId)
      const ws = new WebSocket(url)
      socket = ws
      ws.onmessage = ({ data }) => {
        if (socket !== ws) return
        const event: LiveEvent = JSON.parse(data)
        if (event.type === 'page') {
          const joined = !online
          online = true
          attempt = 0
          receive(event)
          if (joined) {
            sendCursor()
            schedule()
          }
        } else if (event.type === 'presence') {
          members = colorMembers(event.members)
          presence()
          refresh()
        }
      }
      ws.onclose = ({ code }) => {
        if (socket !== ws) return
        if (code === 4403) freeze('denied')
        else if (code === 4404) freeze('unavailable')
        else reconnect(code === 4401)
      }
      refresh()
    } catch (error) {
      if (!stopped && generation === ticket) handleError(error)
    }
  }
  function warn(event: BeforeUnloadEvent) {
    if (!dirty()) return
    event.preventDefault()
    event.returnValue = true
  }
  function retry() {
    failed = false
    reconnect(true)
  }
  window.addEventListener('beforeunload', warn)
  window.addEventListener('online', retry)
  void connect()
  return {
    retry,
    text: () => content,
    dirty,
    adopt() {
      if (!conflict || fatal || !online) return
      const next = conflict
      conflict = undefined
      mount(next)
      if (!fatal) backup()
      refresh()
    },
    restore(draft: Draft) {
      if (!editor || fatal || !editable || dirty() || conflict || !base) return
      if (!editor.applyRemote(draft.content)) return rejected()
      content = draft.content
      if (draft.version !== base.version && content !== base.content) {
        conflict = base
        editor.setEditable(false)
      }
      backup()
      if (!storageFailed) this.forget(draft)
      schedule()
    },
    forget(draft: Draft) {
      drafts.remove(draft)
      previous = previous.filter((d) => d.key !== draft.key)
      refresh()
    },
    destroy() {
      stopped = true
      disconnect()
      editor?.destroy()
      window.removeEventListener('beforeunload', warn)
      window.removeEventListener('online', retry)
    },
  }
}
