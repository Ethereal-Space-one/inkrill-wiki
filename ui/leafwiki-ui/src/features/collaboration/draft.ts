import { BASE_PATH } from '@/lib/config'

export type Draft = {
  key: string
  original: string
  content: string
  version: string
  savedAt: number
  manualSave?: boolean
}

// Keep each tab's unconfirmed text separate, even for the same account.
export function draftStore(
  userId: string,
  pageId: string,
  clientId: string,
  generation: string,
) {
  const prefix =
    'inkrill:live:v2:' +
    JSON.stringify([BASE_PATH, generation, userId, pageId]) +
    ':'
  const key = prefix + clientId
  function readOther(k: string): Draft | undefined {
    if (!k.startsWith(prefix) || k === key) return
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
      try {
        localStorage.setItem(
          key,
          JSON.stringify({
            content,
            version,
            original,
            manualSave,
            savedAt: Date.now(),
          }),
        )
        return true
      } catch {
        return false
      }
    },
    read(): Draft[] {
      const drafts: Draft[] = []
      try {
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i)
          const draft = k && readOther(k)
          if (draft) drafts.push(draft)
        }
      } catch {
        /* Storage may be disabled. */
      }
      return drafts.sort((a, b) => b.savedAt - a.savedAt)
    },
    remove(draft?: Draft) {
      try {
        if (!draft) localStorage.removeItem(key)
        else if (recheck(draft) === draft) localStorage.removeItem(draft.key)
      } catch {
        /* Keep the backup if another tab changed it. */
      }
    },
  }
}
