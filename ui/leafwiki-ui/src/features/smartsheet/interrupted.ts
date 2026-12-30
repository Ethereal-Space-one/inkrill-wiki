import { useLayoutEffect, useRef, useState } from 'react'
import { BASE_PATH } from '@/lib/config'
import { newId, type Sheet } from './model'

export type Owner = { userId: string; pageId: string; generation?: string }
const memory = new Map<string, string>()
const prefix = (owner: Owner) =>
  'inkrill.sheet:' +
  JSON.stringify([BASE_PATH, owner.generation, owner.userId, owner.pageId]) +
  ':'

// A table being edited has not reached the document's draft store yet. Only
// retain it in this tab if the dialog is torn down unexpectedly (e.g. expiry).
// A restored site or another login must never pick it up or auto-apply it.
export function useInterruptedSheet(
  owner: Owner,
  value: Sheet | undefined,
  close: () => void,
) {
  const [key] = useState(() =>
    owner.generation ? prefix(owner) + newId() : undefined,
  )
  const latest = useRef<Sheet | undefined>(undefined)
  useLayoutEffect(() => {
    latest.current = value
  }, [value])
  useLayoutEffect(() => {
    if (!key) return
    const preserve = () => {
      const sheet = latest.current
      if (!sheet) return
      const text = JSON.stringify({ draft: true, sheet }, null, 2)
      try {
        sessionStorage.setItem(key, text)
        memory.delete(key)
      } catch {
        memory.set(key, text)
      }
    }
    window.addEventListener('pagehide', preserve)
    return () => {
      window.removeEventListener('pagehide', preserve)
      preserve()
    }
  }, [key])
  return () => {
    latest.current = undefined
    if (key) clearInterrupted(key)
    close()
  }
}

export function clearInterrupted(key: string) {
  memory.delete(key)
  try {
    sessionStorage.removeItem(key)
  } catch {
    /* unavailable */
  }
}

export function interruptedSheets(owner: Owner) {
  const start = prefix(owner)
  const entries = new Map<string, string>()
  try {
    for (const k of Object.keys(sessionStorage)) {
      if (k.startsWith(start)) entries.set(k, sessionStorage.getItem(k)!)
    }
  } catch {
    /* memory fallback */
  }
  for (const [k, text] of memory) if (k.startsWith(start)) entries.set(k, text)
  return Array.from(entries, ([key, text]) => {
    try {
      const name = JSON.parse(text)?.sheet?.title
      return {
        key,
        text,
        name: typeof name === 'string' ? name.slice(0, 80) : '',
      }
    } catch {
      return { key, text, name: '' }
    }
  })
}
