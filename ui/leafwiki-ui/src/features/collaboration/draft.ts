import { BASE_PATH } from '@/lib/config'

export type Draft = {
  key: string
  original: string
  content: string
  version: string
  savedAt: number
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
  return {
    write(content: string, version: string, original: string) {
      try {
        localStorage.setItem(
          key,
          JSON.stringify({ content, version, original, savedAt: Date.now() }),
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
          if (!k?.startsWith(prefix) || k === key) continue
          try {
            const d = JSON.parse(localStorage.getItem(k) ?? 'null')
            if (
              typeof d?.content === 'string' &&
              typeof d?.version === 'string' &&
              typeof d?.original === 'string' &&
              Number.isFinite(d.savedAt)
            ) {
              drafts.push({
                key: k,
                original: d.original,
                content: d.content,
                version: d.version,
                savedAt: d.savedAt,
              })
            }
          } catch {
            /* An incomplete record cannot be restored. */
          }
        }
      } catch {
        /* Storage may be disabled. */
      }
      return drafts.sort((a, b) => b.savedAt - a.savedAt)
    },
    remove(draft?: Draft) {
      try {
        if (!draft) localStorage.removeItem(key)
        else if (draft.key.startsWith(prefix)) {
          const current = JSON.parse(localStorage.getItem(draft.key) ?? 'null')
          if (
            current?.savedAt === draft.savedAt &&
            current.version === draft.version &&
            current.content === draft.content
          )
            localStorage.removeItem(draft.key)
        }
      } catch {
        /* Keep the backup if another tab changed it. */
      }
    },
  }
}
