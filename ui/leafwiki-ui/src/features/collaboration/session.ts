import type { ReactNode } from 'react'
import { fetchWithAuth, ApiError } from '@/lib/api/auth'
import { API_BASE_URL } from '@/lib/config'
import { draftStore, hasVolatileDraft, type Draft } from './draft'
import { openLiveEditor, type TablePasteChoice } from './liveEditor'
import type { VisualTablePasteError } from '../editor/visual/visualTablePaste'
import {
  changedSheets,
  planMerge,
  sameMergeProtectedBlocks,
  type Choice,
  type MergePlan,
} from './merge'
import { sameProtectedBlocks } from './protectedMarkdown'
import { sameUnmanagedSources } from './StructuredBlockSource'
import type { RegisterInlineBlock } from './InlineBlocksViews'

export type Snapshot = {
  id: string
  title: string
  slug: string
  path: string
  content: string
  version: string
  pageVersion: string
  generation: string
  revisionFailed?: boolean
}
type Session = {
  page: Snapshot
  userId: string
  username: string
  canEdit: boolean
}
type Member = {
  userId: string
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
  username?: string
}
type PendingUpdates = {
  latest: Update
  earlier: Update[] | null
  size: number
}

// Keep only a short, ordered series during composition or an in-flight PUT.
// Once a link is missing, later broadcasts cannot re-establish the old base.
function enqueue(
  pending: PendingUpdates | undefined,
  latest: Update,
): PendingUpdates {
  if (!pending) return { latest, earlier: [], size: latest.page.content.length }
  const last = pending.latest
  if (
    last.page.version === latest.page.version &&
    last.page.content === latest.page.content
  )
    return pending
  const size = pending.size + latest.page.content.length
  if (
    !pending.earlier ||
    !latest.previousVersion ||
    latest.previousVersion !== last.page.version ||
    pending.earlier.length >= 15 ||
    size > 2_000_000
  )
    return { latest, earlier: null, size: 0 }
  return { latest, earlier: [...pending.earlier, last], size }
}

// Plan against each successive base without changing the editor or backup.
// A failed step must leave the entire original local draft available for review.
function rebase(base: Snapshot, local: string, updates: Update[]) {
  const original = base.content
  const draft = local
  let verifySharedEdit = false
  let sharedSheet = false
  const steps: string[] = []
  for (const update of updates) {
    if (!update.previousVersion || update.previousVersion !== base.version)
      return null
    const next = update.page
    if (base.content !== next.content) {
      const plan = planMerge(base.content, local, next.content)
      if (!plan) return null
      sharedSheet ||= plan.sharedSheet
      if (plan.sharedEdit && update !== updates.at(-1)) verifySharedEdit = true
      const merged = plan.resolve([])
      if (merged == null) return null
      if (merged !== local) steps.push(merged)
      local = merged
    }
    base = next
  }
  // Matching an intermediate peer edit is not an acknowledgement. It can
  // disappear from the next step's diff and then be silently overwritten.
  // Verify against the original intent only when that overlap occurred.
  if (
    verifySharedEdit &&
    planMerge(original, draft, base.content)?.resolve([]) !== local
  )
    return null
  return { steps, sharedSheet }
}

type LiveEvent = Update | { type: 'presence'; members: Member[] }
export type Review = {
  version: string
  username?: string
  plan: MergePlan | null
}
export type LiveState = {
  clientId?: string
  canEdit?: boolean
  snapshot?: Snapshot
  composing?: boolean
  connected: boolean
  review?: Review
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
    | 'restored'
    | 'denied'
    | 'failed'
  members: (Member & { color: string })[]
  dirty: boolean
  manualSave?: boolean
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
  rejected: (reason?: VisualTablePasteError) => void,
  options: {
    inline?: boolean
    autoSave?: boolean
    onBlock?: RegisterInlineBlock
    offerPasteUndo?: (action: () => void) => () => void
    onTablePaste?: (choice: TablePasteChoice | null) => void
    onPlainPasteChange?: (pending: boolean) => void
    onSelectionTools?: (tools: ReactNode) => void
  } = {},
) {
  let clientId = sessionId()
  let siteGeneration: string | undefined
  const endpoint = '/api/pages/' + encodeURIComponent(id) + '/collaboration'
  let drafts: ReturnType<typeof draftStore> | undefined
  let editor: ReturnType<typeof openLiveEditor> | undefined
  let socket: WebSocket | undefined
  let base: Snapshot | undefined
  let content = ''
  let editable = false
  let online = false
  let writing: { sent: string; confirmed?: Snapshot } | undefined
  let composing = false
  let stopped = false
  let conflict: Snapshot | undefined
  let review: Review | undefined
  // When a response is lost, the submitted version may already be on disk.
  // Even an undo back to the old base must survive until the next handshake.
  let uncertain = false
  let handshakeTimer: number | undefined
  let buffered: PendingUpdates | undefined
  let fatal: 'denied' | 'unavailable' | 'invalid' | 'restored' | undefined
  let failed = false
  let storageFailed = false
  let members: LiveState['members'] = []
  let previous: Draft[] = []
  let reconnectTimer: number | undefined
  let autoSave = options.autoSave ?? true
  // Turning auto-save on in another tab must not publish a private draft.
  let requireSave = false
  let saveTimer: number | undefined
  let cursorTimer: number | undefined
  let selection: { anchor: number; head: number } | undefined
  let firstChange: number | undefined
  let attempt = 0
  let generation = 0
  let editorVisit = 0
  const flushes = new Set<(ok: boolean) => void>()
  const historyWaiters = new Set<(ready: boolean) => void>()

  // The initial GET can mount the editor before the first socket snapshot.
  // Only wait on this clean handoff. A reconnect, draft or change of session
  // must never replay an earlier click or request a save.
  function joining() {
    return generation === 1 && !!socket && !online
  }
  function readyForHistory() {
    if (online) return true
    if (!joining() || dirty() || composing || !editable) return false
    return new Promise<boolean>((resolve) => {
      function finish(ready: boolean) {
        window.clearTimeout(timeout)
        historyWaiters.delete(finish)
        resolve(ready)
      }
      const timeout = window.setTimeout(() => finish(false), 2000)
      historyWaiters.add(finish)
    })
  }

  function dirty() {
    return (
      !!base &&
      (content !== base.content || !!writing || uncertain || !!conflict)
    )
  }
  function manualSave() {
    return !autoSave || requireSave
  }
  function status(): LiveState['status'] {
    if (fatal) return fatal
    if (conflict) return 'conflict'
    if (failed) return 'failed'
    if (!online)
      return joining() || (!base && attempt === 0) ? 'connecting' : 'offline'
    if (!editable) return 'viewer'
    if (writing) return 'saving'
    if (dirty()) return 'pending'
    return base?.revisionFailed ? 'historyFailed' : 'saved'
  }
  function refresh() {
    if (stopped) return
    if (!dirty()) requireSave = false
    if (historyWaiters.size && (online || dirty() || composing)) {
      for (const finish of historyWaiters) finish(canFlush() && !dirty())
    }
    if (flushes.size) {
      if (!canFlush()) settleFlushes(false)
      else if (!dirty()) settleFlushes(true)
    }
    // Never expose a draft, composition or an unconfirmed PUT as a
    // reading snapshot. A recovered draft can carry an older base.
    const snapshot = fatal ? undefined : (conflict ?? base)
    // A reload may beat the save response. Once a changed autosave matches
    // a confirmed snapshot, later edits must not resurrect that older copy.
    // An undo back to the original is ambiguous until the room catches up.
    const store = drafts
    if (snapshot && store && previous.length)
      previous = previous.filter(
        (draft) => !store.confirmed(draft, snapshot.content),
      )
    render({
      clientId,
      canEdit: editable && !fatal,
      snapshot,
      composing,
      title: base?.title ?? '',
      status: status(),
      dirty: dirty(),
      manualSave: manualSave(),
      members,
      storageFailed,
      connected: online,
      review,
      conflict: conflict?.content,
      // The initial read can race a save. Compare with the current snapshot
      // without deleting an unconfirmed backup or another tab's text.
      drafts: previous.filter(
        (draft) => draft.manualSave || draft.content !== snapshot?.content,
      ),
    })
  }
  function backup() {
    if (!base || !drafts) return
    const confirmed = writing?.confirmed
    const origin = confirmed ?? base
    if (confirmed ? content !== confirmed.content : dirty())
      storageFailed = !drafts.write(
        content,
        origin.version,
        origin.content,
        manualSave(),
      )
    else {
      drafts.remove()
      storageFailed = false
    }
  }
  // Only track recovery candidates found on entry. Another active tab's
  // first keystroke must not create a recovery prompt in this editor.
  function refreshDrafts(key: string | null) {
    const store = drafts
    if (stopped || fatal || !editable || !store || !previous.length) return
    if (key !== null && !previous.some((draft) => draft.key === key)) return
    const next = previous.flatMap((draft) =>
      key === null || draft.key === key ? (store.recheck(draft) ?? []) : draft,
    )
    if (
      next.length === previous.length &&
      next.every((d, i) => d === previous[i])
    )
      return
    previous = next.sort((a, b) => b.savedAt - a.savedAt)
    refresh()
  }
  function onStorage(event: StorageEvent) {
    // The event may be queued behind a later update. Read storage itself.
    refreshDrafts(event.key)
  }
  function currentCursor(peer: LiveState['members'][number]) {
    if (
      stopped ||
      fatal ||
      !online ||
      !base ||
      composing ||
      dirty() ||
      peer.clientId === clientId ||
      !peer.canEdit ||
      peer.version !== base.version ||
      peer.anchor === undefined ||
      !Number.isInteger(peer.anchor) ||
      peer.anchor < 0 ||
      peer.head === undefined ||
      !Number.isInteger(peer.head) ||
      peer.head < 0
    )
      return
    return { ...peer, anchor: peer.anchor, head: peer.head }
  }
  function presence() {
    editor?.setPeers(members.flatMap((peer) => currentCursor(peer) ?? []))
  }
  function sendCursor() {
    window.clearTimeout(cursorTimer)
    cursorTimer = window.setTimeout(() => {
      if (
        !editable ||
        !online ||
        !base ||
        composing ||
        dirty() ||
        conflict ||
        socket?.readyState !== WebSocket.OPEN
      )
        return
      const cursor = options.inline ? editor?.focusedSelection() : selection
      if (!cursor) return
      socket.send(
        JSON.stringify({ type: 'cursor', ...cursor, version: base.version }),
      )
    }, 60)
  }
  function disconnect() {
    for (const finish of historyWaiters) finish(false)
    settleFlushes(false)
    generation++
    online = false
    window.clearTimeout(reconnectTimer)
    window.clearTimeout(handshakeTimer)
    reconnectTimer = undefined
    window.clearTimeout(saveTimer)
    window.clearTimeout(cursorTimer)
    const oldSocket = socket
    socket = undefined
    oldSocket?.close()
    members = []
    presence()
  }
  function clearDocument() {
    editorVisit++
    editor?.destroy()
    editor = undefined
    editable = false
    composing = false
    selection = undefined
    drafts = undefined
    previous = []
    conflict = undefined
    review = undefined
    buffered = undefined
    base = undefined
    content = ''
    storageFailed = false
    uncertain = false
    failed = false
    firstChange = undefined
  }
  function recheckRole() {
    // Drop the old editor *before* verifying the new role. Never submit
    // its draft automatically, even if write access is granted again.
    clearDocument()
    clientId = sessionId()
    reconnect(true)
  }
  function freeze(reason: NonNullable<typeof fatal>) {
    fatal = reason
    disconnect()
    composing = false
    if (reason === 'invalid') editor?.setEditable(false)
    else clearDocument()
    refresh()
  }
  function mount(page: Snapshot) {
    const visit = ++editorVisit
    const current = () => visit === editorVisit && !stopped && !fatal
    editor?.destroy()
    editor = undefined
    base = page
    content = page.content
    selection = undefined
    // Inline readers use the existing Markdown preview, including embeds
    // and navigation. Don't parse or mount a second, hidden editor for them.
    if (options.inline && !editable) return
    try {
      editor = openLiveEditor(host, content, {
        label,
        editable,
        inline: options.inline,
        onBlock: options.onBlock,
        onSelectionTools: options.onSelectionTools,
        offerPasteUndo: options.offerPasteUndo,
        onTablePaste: options.onTablePaste,
        onPlainPasteChange: options.onPlainPasteChange,
        onChange(value) {
          if (!current() || !editable || conflict) return
          content = value
          backup()
          schedule()
        },
        onInvalid: rejected,
        onSelection(anchor, head) {
          if (!current() || !editable || conflict) return
          selection = { anchor, head }
          sendCursor()
        },
        onComposition(active) {
          if (!current()) return
          composing = active
          if (active) refresh()
          else {
            drain()
            presence()
            schedule()
          }
        },
      })
    } catch {
      freeze('invalid')
    }
  }
  function pauseForReview(
    next: Snapshot,
    plan: MergePlan | null,
    username?: string,
  ) {
    conflict = next
    review = { version: next.version, username, plan }
    editor?.setEditable(false)
    backup()
  }
  function receive(event: Update, earlier: Update[] | null = []) {
    if (stopped || fatal || !base || event.page.id !== id) return
    const next = event.page
    if (next.generation !== base.generation) {
      freeze('restored')
      return
    }
    if (next.version === base.version && !conflict && !uncertain) return
    if (!editor) {
      if (options.inline && !editable) {
        content = next.content
        base = next
        refresh()
      }
      return
    }
    if (writing || composing) {
      // The room broadcasts a successful write before the PUT can return.
      // Advance only this tab's backup, leaving the HTTP identity and history
      // checks in place. A later keystroke or undo still needs its own copy.
      if (
        writing &&
        !manualSave() &&
        event.clientId === clientId &&
        event.previousVersion === base.version &&
        typeof next.version === 'string' &&
        next.version &&
        next.content === writing.sent
      ) {
        writing.confirmed = next
        backup()
      }
      buffered = enqueue(buffered, event)
      return
    }
    if (conflict?.version === next.version) return
    if (next.version === base.version && !conflict) {
      if (uncertain) {
        uncertain = false
        backup()
        schedule()
      }
      return
    }
    const localChanges = dirty()
    const ordered =
      earlier && (earlier[0] ?? event).previousVersion === base.version
    // A rename or tag edit can change the version without changing a
    // single byte of the base Markdown. Retain typing during the refresh.
    const metadataOnly =
      localChanges &&
      !uncertain &&
      !conflict &&
      earlier?.length === 0 &&
      (!event.previousVersion || ordered) &&
      next.content === base.content
    if (!metadataOnly && localChanges && content !== next.content) {
      // A new connection, a history restore, or a missed event requires a
      // human decision, even if all visible changes are in different blocks.
      const rebased =
        !conflict && !uncertain && ordered
          ? rebase(base, content, [...earlier, event])
          : null
      const candidate = rebased?.steps.pop() ?? content
      uncertain = false
      if (
        !rebased ||
        ((candidate !== content || rebased.sharedSheet) &&
          !editor.applyRemote(candidate, rebased.steps, rebased.sharedSheet))
      ) {
        pauseForReview(
          next,
          planMerge(base.content, content, next.content),
          event.username,
        )
        presence()
        schedule()
        return
      }
      content = candidate
    } else if (!metadataOnly && next.content !== content) {
      // Even a cancelled composition can leave a caret between two edits.
      // With no local changes the latest valid snapshot is authoritative.
      const via = ordered ? earlier.map(({ page }) => page.content) : []
      if (
        !editor.applyRemote(next.content, via) &&
        (!via.length || !editor.applyRemote(next.content))
      ) {
        freeze('invalid')
        return
      }
      content = next.content
    } else if (
      localChanges &&
      next.content === content &&
      event.clientId !== clientId &&
      base.content !== content &&
      changedSheets(base.content, content) &&
      !editor.applyRemote(content, [], true)
    ) {
      // A peer can commit exactly the same sheet change before our save.
      // Its inverse would now roll back an independently confirmed edit.
      freeze('invalid')
      return
    }
    uncertain = false
    conflict = undefined
    review = undefined
    base = next
    editor.setEditable(editable)
    selection = undefined
    backup()
    presence()
    // The room invalidates every cursor on a new version. Republish only
    // the focused selection after the editor has mapped it onto that version.
    if (options.inline) sendCursor()
    schedule()
  }
  function drain() {
    if (!buffered || composing || writing) return
    const { latest, earlier } = buffered
    buffered = undefined
    // A successful PUT has already advanced the base past its own broadcast.
    // A 409 has not. Only skip the exact acknowledged snapshot.
    if (
      base &&
      earlier?.[0]?.page.version === base.version &&
      earlier[0].page.content === base.content
    )
      earlier.shift()
    receive(latest, earlier)
  }
  function canFlush() {
    return (
      !stopped &&
      !fatal &&
      !failed &&
      online &&
      editable &&
      !!base &&
      !composing &&
      !conflict
    )
  }
  function settleFlushes(ok: boolean) {
    for (const finish of flushes) finish(ok)
  }
  // Page actions and navigation can wait for an automatic save. They must
  // never act as consent to publish a local draft in manual mode.
  function flush() {
    if (!canFlush()) return Promise.resolve(false)
    if (!dirty()) return Promise.resolve(true)
    if (manualSave()) return Promise.resolve(false)
    return new Promise<boolean>((resolve) => {
      function finish(ok: boolean) {
        flushes.delete(finish)
        window.clearTimeout(timeout)
        resolve(ok)
      }
      // Timing out never aborts a write or discards the browser backup.
      const timeout = window.setTimeout(() => finish(false), 10000)
      flushes.add(finish)
      window.clearTimeout(saveTimer)
      if (!writing) void save()
    })
  }
  function schedule() {
    window.clearTimeout(saveTimer)
    if (!dirty()) firstChange = undefined
    refresh()
    if (!canFlush() || writing || !dirty() || manualSave()) return
    if (flushes.size) {
      // Let the previous PUT's finally run before starting a follow-up.
      queueMicrotask(() => {
        if (flushes.size) void save()
      })
      return
    }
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
    if (!canFlush() || !base || writing || !dirty()) return
    firstChange = undefined
    const sent = content
    writing = { sent }
    const ticket = generation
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
      if (ticket !== generation) {
        uncertain = !!base
        return
      }
      if (
        response.userId !== userId ||
        !response.canEdit ||
        response.page.id !== id
      ) {
        freeze('denied')
        return
      }
      if (response.page.generation !== base.generation) {
        freeze('restored')
        return
      }
      if (response.page.content !== sent) {
        freeze('invalid')
        return
      }
      uncertain = false
      base = response.page
      writing = undefined
      backup()
      drain()
      sendCursor()
      schedule()
    } catch (error) {
      if (stopped || fatal) return
      if (ticket !== generation) {
        uncertain = !!base
        return
      }
      if (options.inline && error instanceof ApiError && error.status === 403) {
        recheckRole()
        return
      }
      // A simultaneous save may return 409 before its matching broadcast
      // arrives. Only that ordered event can prove a common base for rebase.
      if (error instanceof ApiError && error.status === 409 && online) {
        if (!buffered)
          await new Promise((resolve) => window.setTimeout(resolve, 250))
        if (stopped || fatal || ticket !== generation) return
        if (buffered && buffered.latest.page.version !== base.version) {
          writing = undefined
          drain()
          return
        }
      }
      writing = undefined
      buffered = undefined
      uncertain = !(error instanceof ApiError) || error.status >= 500
      handleError(error)
    } finally {
      writing = undefined
      if (!stopped && !fatal && !online && reconnectTimer === undefined)
        reconnect(navigator.onLine !== false)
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
      if (
        !session.page.generation ||
        (siteGeneration && session.page.generation !== siteGeneration)
      ) {
        freeze('restored')
        return
      }
      siteGeneration = session.page.generation
      if (options.inline && base && session.canEdit !== editable) {
        clearDocument()
        clientId = sessionId()
      }
      editable = session.canEdit
      if (!base) {
        drafts = draftStore(userId, id, clientId, session.page.generation)
        if (editable) previous = drafts.read()
        mount(session.page)
      } else {
        if (!editable) previous = []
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
      handshakeTimer = window.setTimeout(() => {
        if (socket === ws && !online) reconnect()
      }, 12000)
      ws.onmessage = ({ data }) => {
        if (socket !== ws) return
        let event: LiveEvent
        try {
          event = JSON.parse(data)
        } catch {
          reconnect()
          return
        }
        if (event.type === 'page') {
          if (!event.page || event.page.id !== id) {
            reconnect()
            return
          }
          window.clearTimeout(handshakeTimer)
          const joined = !online
          online = true
          attempt = 0
          receive(event)
          if (joined) {
            sendCursor()
            schedule()
          }
        } else if (event.type === 'presence') {
          // The snapshot and socket authenticate separately. A role change
          // between them precedes the room's ongoing permission checks.
          const self = event.members.find(
            (member) => member.clientId === clientId,
          )
          if (self && self.userId !== userId) return freeze('denied')
          if (self && self.canEdit !== editable) {
            if (options.inline) return recheckRole()
            return freeze('denied')
          }
          members = colorMembers(event.members)
          presence()
          refresh()
        }
      }
      ws.onclose = ({ code }) => {
        if (socket !== ws) return
        if (code === 4403 && options.inline) recheckRole()
        else if (code === 4403) freeze('denied')
        else if (code === 4404) freeze('unavailable')
        else reconnect(code === 4401 && attempt++ === 0)
      }
      refresh()
    } catch (error) {
      if (!stopped && generation === ticket) handleError(error)
    }
  }
  function warn(event: BeforeUnloadEvent) {
    if (
      !dirty() &&
      !composing &&
      !(siteGeneration && hasVolatileDraft(userId, id, siteGeneration))
    )
      return
    event.preventDefault()
    event.returnValue = true
  }
  function offline() {
    if (stopped || fatal) return
    disconnect()
    buffered = undefined
    backup()
    refresh()
  }
  function onPageShow(event: PageTransitionEvent) {
    if (event.persisted) retry()
  }
  function retry() {
    failed = false
    reconnect(true)
  }
  window.addEventListener('beforeunload', warn)
  window.addEventListener('online', retry)
  window.addEventListener('offline', offline)
  window.addEventListener('pageshow', onPageShow)
  window.addEventListener('storage', onStorage)
  void connect()
  function commandView() {
    if (!stopped && !fatal && !conflict && editable && !composing)
      return editor?.commandView()
  }

  return {
    retry,
    flush,
    readyForHistory,
    manualSave,
    setAutoSave(enabled: boolean) {
      if (stopped || autoSave === enabled) return
      if (enabled && dirty()) requireSave = true
      autoSave = enabled
      if (!enabled) {
        settleFlushes(false)
        if (dirty()) backup()
        firstChange = undefined
      }
      schedule()
    },
    saveNow() {
      if (!manualSave()) return flush()
      // Only send what was present at the click. Later typing needs its own
      // explicit save, even while this request is in flight.
      return save()
    },
    commandView,
    pastePlainOnce(pending = true) {
      if (commandView()) editor?.pastePlainOnce(pending)
    },
    sourceSnapshot() {
      if (canFlush() && !dirty() && base && commandView()) return base
    },
    applySource(expected: Snapshot, markdown: string) {
      // A corrections dialog never replaces changes received while it was open.
      if (!canFlush() || dirty() || expected !== base || !commandView())
        return false
      if (markdown === content) return true
      if (!editor?.applyRemote(markdown)) return false
      content = markdown
      backup()
      schedule()
      return true
    },
    locate(peerId: string) {
      if (!editable || !editor) return false
      const peer = members.find((member) => member.clientId === peerId)
      const cursor = peer && currentCursor(peer)
      return cursor ? editor.locate(cursor.head, peerId) : false
    },
    text: () => content,
    dirty,
    adopt(version: string) {
      if (!conflict || conflict.version !== version || fatal || !online) return
      const next = conflict
      conflict = undefined
      review = undefined
      mount(next)
      if (!fatal) backup()
      refresh()
    },
    resolve(version: string, choices: Choice[]) {
      if (
        !conflict ||
        conflict.version !== version ||
        !review?.plan ||
        fatal ||
        !online ||
        !editable ||
        !editor
      )
        return
      const merged = review.plan.resolve(choices)
      if (
        merged === null ||
        !sameMergeProtectedBlocks(conflict.content, merged)
      )
        return rejected()
      // A decision starts a new undo history. Only a guarded save against
      // the reviewed version may publish it. A later change is checked again.
      const target = conflict
      if (!editor.applyRemote(merged)) return rejected()
      conflict = undefined
      review = undefined
      mount({ ...target, content: merged })
      if (fatal) return
      base = target
      backup()
      schedule()
    },
    restore(draft: Draft) {
      // An action can run before the cross-tab storage notification.
      refreshDrafts(draft.key)
      if (
        stopped ||
        !editor ||
        fatal ||
        !editable ||
        composing ||
        dirty() ||
        conflict ||
        !base ||
        !drafts ||
        !previous.includes(draft)
      )
        return
      const sameBase =
        draft.version === base.version && draft.original === base.content
      const plan =
        !sameBase && draft.content !== base.content
          ? planMerge(draft.original, draft.content, base.content)
          : null
      // A stale draft that edits a sheet must pass the entire three-way
      // protection check (IDs, multiplicity and untouched source) and review.
      const preservesSources =
        sameProtectedBlocks(base.content, draft.content) ||
        (options.inline &&
          (sameBase
            ? sameUnmanagedSources(base.content, draft.content)
            : !!plan))
      if (!preservesSources || !editor.applyRemote(draft.content))
        return rejected()
      content = draft.content
      if (draft.manualSave) requireSave = true
      if (!sameBase && content !== base.content) {
        const current = base
        base = { ...current, content: draft.original, version: draft.version }
        pauseForReview(current, plan)
      }
      backup()
      if (drafts.consume(draft)) previous = previous.filter((d) => d !== draft)
      else refreshDrafts(draft.key)
      schedule()
    },
    forget(draft: Draft) {
      if (stopped || fatal || !editable || !previous.includes(draft)) return
      drafts?.remove(draft)
      refreshDrafts(draft.key)
    },
    destroy() {
      stopped = true
      disconnect()
      editor?.destroy()
      window.removeEventListener('beforeunload', warn)
      window.removeEventListener('online', retry)
      window.removeEventListener('offline', offline)
      window.removeEventListener('pageshow', onPageShow)
      window.removeEventListener('storage', onStorage)
    },
  }
}
