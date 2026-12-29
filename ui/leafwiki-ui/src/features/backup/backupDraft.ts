import { createContext, type RefObject } from 'react'

// Keep transport detection in sync with ClassifyRemote in internal/backup.
// A partial scheme is not enough information to override the user's choice.
export function remoteProtocol(remote: string) {
  if (/^https:\/\//i.test(remote)) return 'HTTPS'
  if (/^http:\/\//i.test(remote)) return 'HTTP'
  if (/^(ssh:\/\/|git@)/i.test(remote)) return 'SSH'
}

export function validRemote(remote: string): boolean {
  if (!remoteProtocol(remote) || /[\s\\]/.test(remote)) return false
  if (/^git@/i.test(remote))
    return /^git@(?:\[[\da-f:]+\]|[^:@/?#]+):[^?#]+$/i.test(remote)
  if (/^[a-z]+:\/\/\//i.test(remote)) return false
  try {
    return !!new URL(remote).hostname
  } catch {
    return false
  }
}

const fields = [
  'remoteUrl',
  'branch',
  'path',
  'authorName',
  'authorEmail',
  'intervalMinutes',
] as const
type Settings = Record<(typeof fields)[number], string>
export type BackupDraft = Partial<Settings>
export const BackupDraftContext =
  createContext<RefObject<BackupDraft | null> | null>(null)

// Overlay changed fields only, so returning to Settings still picks up fresh
// server values. Never copy credential fields or a URL carrying credentials.
export function changedSettings(
  form: Settings,
  saved: Settings,
): BackupDraft | null {
  const draft: BackupDraft = {}
  for (const key of fields) {
    if (form[key] === saved[key]) continue
    if (key === 'remoteUrl') {
      const url = form.remoteUrl.trim()
      if (
        !validRemote(url) ||
        /[?#]/.test(url) ||
        /@/.test(url.replace(/^(git@|ssh:\/\/git@)/i, ''))
      ) {
        // Do not silently pair an edited branch with the old destination.
        draft.remoteUrl = ''
        continue
      }
    }
    draft[key] = form[key]
  }
  return Object.keys(draft).length ? draft : null
}
