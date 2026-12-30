import { useLayoutEffect, useRef, useState } from 'react'
import { BASE_PATH } from '@/lib/config'

export type CommentOwner = {
  userId: string
  pageId: string
  generation: string
}
const memory = new Map<string, string>()

export function remove(key: string) {
  memory.delete(key)
  try {
    sessionStorage.removeItem(key)
  } catch {
    /* Storage is unavailable. */
  }
}

// Store only the author's words, never the selection, other participants,
// recipient IDs or a request to replay. A response may have been lost.
export function useInterruptedComment(owner?: CommentOwner) {
  const scope = owner?.generation
    ? 'inkrill.comment:' +
      JSON.stringify([
        BASE_PATH,
        owner.generation,
        owner.userId,
        owner.pageId,
      ]) +
      ':'
    : undefined
  // A permission change can clear the snapshot before teardown. Always
  // preserve the original scope of this page/account-keyed panel.
  const [key] = useState(() =>
    scope
      ? scope + crypto.getRandomValues(new Uint32Array(4)).join('-')
      : undefined,
  )
  const body = useRef('')
  useLayoutEffect(() => {
    if (!key) return
    const save = () => {
      if (!body.current.trim()) return
      try {
        sessionStorage.setItem(key, body.current)
        memory.delete(key)
      } catch {
        memory.set(key, body.current)
      }
    }
    window.addEventListener('pagehide', save)
    return () => {
      window.removeEventListener('pagehide', save)
      save()
    }
  }, [key])
  return {
    trackBody(text: string) {
      body.current = text
      if (!text.trim() && key) remove(key)
    },
    recovery:
      scope && owner && key?.startsWith(scope)
        ? { scope, userId: owner.userId, active: key }
        : undefined,
  }
}

export function interruptedComments(scope: string, active: string) {
  const drafts = new Map<string, string>()
  try {
    for (const key of Object.keys(sessionStorage)) {
      if (!key.startsWith(scope)) continue
      const text = sessionStorage.getItem(key)
      if (text) drafts.set(key, text)
    }
  } catch {
    /* Use the in-memory fallback when storage is disabled. */
  }
  for (const [key, text] of memory)
    if (key.startsWith(scope)) drafts.set(key, text)
  drafts.delete(active)
  return [...drafts]
}
