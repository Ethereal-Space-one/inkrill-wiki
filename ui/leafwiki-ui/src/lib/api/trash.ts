import { fetchWithAuth } from './auth'

export type TrashItem = {
  id: string
  pageId: string
  title: string
  path: string
  slug: string
  parentId: string
  deletedAt: string
  deletedBy: string
  deletedByName?: string
  deletedByCurrentName?: string
  deletedByMissing?: boolean
  pages: number
  assets: number
}

export type TrashList = {
  items: TrashItem[]
  retentionDays: number
}

export function fetchTrash(signal: AbortSignal) {
  return fetchWithAuth<TrashList>('/api/trash', { signal })
}

export function restoreTrash(
  id: string,
  target: { parentId?: string; slug?: string },
) {
  return fetchWithAuth<{ id: string; path: string }>(
    `/api/trash/${encodeURIComponent(id)}/restore`,
    { method: 'POST', body: JSON.stringify(target) },
  )
}

export function purgeTrash(id: string) {
  return fetchWithAuth<void>(`/api/trash/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    body: JSON.stringify({ confirmId: id }),
  })
}
