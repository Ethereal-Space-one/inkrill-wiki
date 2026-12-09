import { API_BASE_URL } from '../config'
import { ApiError, fetchWithAuth } from './auth'

const RESTORE_URL = '/api/admin/restore'

export interface RestoreStatus {
  running: boolean
  phase: string | null
  done: boolean
  error?: string
  versionWarning?: string
  needsIntervention?: boolean
  requiresLogin?: boolean
  indexingIncomplete?: boolean
}

type RestoreAccepted = { ok: true; statusToken?: string }

export async function triggerRestore(id: string): Promise<string | undefined> {
  const accepted = await fetchWithAuth<RestoreAccepted | null>(
    `${RESTORE_URL}/${encodeURIComponent(id)}`,
    { method: 'POST' },
  )
  return accepted?.statusToken
}

export async function triggerRestoreFromUpload(
  file: File,
): Promise<string | undefined> {
  const formData = new FormData()
  formData.append('file', file)
  const accepted = await fetchWithAuth<RestoreAccepted | null>(
    `${RESTORE_URL}/upload`,
    { method: 'POST', body: formData },
  )
  return accepted?.statusToken
}

export async function getRestoreStatus(
  statusToken?: string,
): Promise<RestoreStatus> {
  if (!statusToken) return fetchWithAuth<RestoreStatus>(`${RESTORE_URL}/status`)

  // The temporary status token continues to work after restore revokes the
  // session. A regular authenticated request would try to refresh that session.
  const response = await fetch(`${API_BASE_URL}${RESTORE_URL}/progress`, {
    credentials: 'omit',
    cache: 'no-store',
    headers: { 'X-InkRill-Restore-Token': statusToken },
  })
  if (!response.ok) {
    throw new ApiError('Restore status request failed', response.status)
  }
  return (await response.json()) as RestoreStatus
}

// triggerSelfRestart's request is expected to never receive a clean
// response: the server process replaces itself (Unix) or exits (Windows)
// mid-handler, dropping the connection. Callers should treat any rejection
// from this call as an unremarkable, expected outcome — not a real failure —
// and move on to waiting for the server to come back up.
export async function triggerSelfRestart(): Promise<void> {
  await fetchWithAuth(`${RESTORE_URL}/self-restart`, {
    method: 'POST',
  })
}
