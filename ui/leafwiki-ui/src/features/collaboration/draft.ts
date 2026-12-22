import { BASE_PATH } from '@/lib/config'

export type Draft = {
  key: string
  original: string
  content: string
  version: string
  savedAt: number
  manualSave?: boolean
  inMemory?: true
}

// This tab can outlive its editor (e.g. a temporary loss of write access).
// Only keep failed writes here. Use the same full identity as storage so a
// different account, page or restored site cannot pick up an old draft.
const unsaved = new Map<string, Draft>()

function draftPrefix(userId: string, pageId: string, generation: string) {
  return (
    'inkrill:live:v2:' +
    JSON.stringify([BASE_PATH, generation, userId, pageId]) +
    ':'
  )
}

// The visible recovery list must stay empty while the author is read-only.
// Check only for the presence of a volatile copy, even during reconnection.
export function hasVolatileDraft(
  userId: string,
  pageId: string,
  generation: string,
) {
  const prefix = draftPrefix(userId, pageId, generation)
  for (const key of unsaved.keys()) {
    if (key.startsWith(prefix)) return true
  }
  return false
}

// Keep each tab's unconfirmed text separate, even for the same account.
export function draftStore(
  userId: string,
  pageId: string,
  clientId: string,
  generation: string,
) {
  const prefix = draftPrefix(userId, pageId, generation)
  const key = prefix + clientId
  function readOther(k: string): Draft | undefined {
    if (!k.startsWith(prefix) || k === key) return
    const pending = unsaved.get(k)
    if (pending) return pending
    try {
      const d = JSON.parse(localStorage.getItem(k) ?? 'null')
      if (
        typeof d?.content === 'string' &&
        typeof d?.version === 'string' &&
        typeof d?.original === 'string' &&
        Number.isFinite(d.savedAt)
      ) {
        return {
          key: k,
          original: d.original,
          content: d.content,
          version: d.version,
          savedAt: d.savedAt,
          manualSave: d.manualSave === true,
        }
      }
    } catch {
      // Storage may be unavailable or the record incomplete.
    }
  }

  // Preserve the reference only for the exact draft the user was offered.
  // An edit in another tab can have the same timestamp as its predecessor.
  function recheck(draft: Draft) {
    const current = readOther(draft.key)
    if (
      current &&
      current.savedAt === draft.savedAt &&
      current.inMemory === draft.inMemory &&
      current.manualSave === draft.manualSave &&
      current.original === draft.original &&
      current.version === draft.version &&
      current.content === draft.content
    )
      return draft
    return current
  }
  return {
    recheck,
    write(
      content: string,
      version: string,
      original: string,
      manualSave = false,
    ) {
      const record = {
        content,
        version,
        original,
        manualSave,
        savedAt: Date.now(),
      }
      try {
        localStorage.setItem(key, JSON.stringify(record))
        unsaved.delete(key)
        return true
      } catch {
        // Retain the latest text over any older successful write, but still
        // signal failure: a reload can lose this copy. Recovery is explicit.
        unsaved.set(key, { ...record, key, inMemory: true, manualSave: true })
        return false
      }
    },
    read(): Draft[] {
      const drafts = Array.from(unsaved.values()).filter(
        (d) => d.key.startsWith(prefix) && d.key !== key,
      )
      try {
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i)
          if (!k || unsaved.has(k)) continue
          const draft = readOther(k)
          if (draft) drafts.push(draft)
        }
      } catch {
        /* Storage may be disabled. */
      }
      return drafts.sort((a, b) => b.savedAt - a.savedAt)
    },
    remove(draft?: Draft) {
      if (draft && recheck(draft) !== draft) return
      const target = draft?.key ?? key
      unsaved.delete(target)
      try {
        localStorage.removeItem(target)
      } catch {
        /* Storage may be unavailable. */
      }
    },
  }
}
