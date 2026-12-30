import { BASE_PATH } from '@/lib/config'

export type Draft = {
  key: string
  original: string
  content: string
  version: string
  savedAt: number
  writeId?: string
  manualSave?: boolean
  inMemory?: true
}

// This tab can outlive its editor (e.g. a temporary loss of write access).
// Only keep failed writes here. Use the same full identity as storage so a
// different account, page or restored site cannot pick up an old draft.
type Pending = { draft: Draft; fallback?: Draft }
const unsaved = new Map<string, Pending>()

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
    if (pending) return pending.draft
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
          writeId: typeof d.writeId === 'string' ? d.writeId : undefined,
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
      current.writeId === draft.writeId &&
      current.inMemory === draft.inMemory &&
      current.manualSave === draft.manualSave &&
      current.original === draft.original &&
      current.version === draft.version &&
      current.content === draft.content
    )
      return draft
    return current
  }
  // Never rewrite a draft from another window. A separate receipt identifies
  // the exact write, even when two updates have the same timestamp. It holds
  // no text. The original backup stays available to its author.
  const receipt = (target: string) => 'inkrill:confirmed:' + target
  function confirmed(draft: Draft, saved: string) {
    if (draft.manualSave || draft.inMemory || draft.content === draft.original)
      return false
    const matches = draft.content === saved
    if (draft.writeId) {
      try {
        if (matches) localStorage.setItem(receipt(draft.key), draft.writeId)
        else return localStorage.getItem(receipt(draft.key)) === draft.writeId
      } catch {
        // A full store can still retire the candidate for this visit.
      }
    }
    return matches
  }

  function removeStored(target: string) {
    try {
      localStorage.removeItem(target)
      localStorage.removeItem(receipt(target))
    } catch {
      /* Storage may be unavailable. */
    }
  }

  function retirePending(target: string) {
    const fallback = unsaved.get(target)?.fallback
    unsaved.delete(target)
    // Another editor can still own this key. Only retire the exact copy
    // we resumed, after its replacement is durable or explicitly discarded.
    if (fallback && recheck(fallback) === fallback) removeStored(fallback.key)
  }

  return {
    recheck,
    confirmed,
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
        writeId: manualSave
          ? undefined
          : crypto.getRandomValues(new Uint32Array(4)).join('-'),
      }
      try {
        localStorage.setItem(key, JSON.stringify(record))
        retirePending(key)
        return true
      } catch {
        // Retain the latest text over any older successful write, but still
        // signal failure: a reload can lose this copy. Recovery is explicit.
        unsaved.set(key, {
          draft: { ...record, key, inMemory: true, manualSave: true },
          fallback: unsaved.get(key)?.fallback,
        })
        return false
      }
    },
    read(): Draft[] {
      const drafts: Draft[] = []
      const fallbacks = new Set<string>()
      for (const { draft, fallback } of unsaved.values()) {
        if (!draft.key.startsWith(prefix)) continue
        if (draft.key !== key) drafts.push(draft)
        if (fallback && recheck(fallback) === fallback)
          fallbacks.add(fallback.key)
      }
      try {
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i)
          if (!k || unsaved.has(k) || fallbacks.has(k)) continue
          const draft = readOther(k)
          if (draft) drafts.push(draft)
        }
      } catch {
        /* Storage may be disabled. */
      }
      return drafts.sort((a, b) => b.savedAt - a.savedAt)
    },
    // A full store cannot hold both the original and the replacement.
    // Keep one disk fallback across repeated role changes in this tab.
    consume(draft: Draft) {
      if (recheck(draft) !== draft) return false
      const pending = unsaved.get(key)
      if (pending && !draft.inMemory) {
        pending.fallback = draft
        return true
      }
      if (pending) {
        pending.fallback = unsaved.get(draft.key)?.fallback
        unsaved.delete(draft.key)
      } else retirePending(draft.key)
      removeStored(draft.key)
      return true
    },
    remove(draft?: Draft) {
      if (draft && recheck(draft) !== draft) return
      const target = draft?.key ?? key
      retirePending(target)
      removeStored(target)
    },
  }
}
