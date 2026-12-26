import { fetchWithAuth } from './auth'

export type UploadAssetResponse = {
  file: string
}

export type PageAttachment = {
  name: string
  url: string
}

function normalizeAssetUrl(path: string): string {
  if (path.startsWith('/assets/')) return path
  if (path.startsWith('assets/')) return `/${path}`
  return `/assets/${path}`
}

export function listPageAttachments(files: string[]): PageAttachment[] {
  const seen = new Set<string>()
  const attachments: PageAttachment[] = []
  for (const file of files) {
    const url = normalizeAssetUrl(file)
    if (seen.has(url)) continue
    seen.add(url)
    attachments.push({ name: url.split('/').pop() ?? url, url })
  }
  return attachments
}

// Session-scoped cache for the viewer's attachment panel. The SPA remounts
// PageViewer on every visit, so navigating back and forth between pages would
// otherwise refetch GET /api/pages/:id/assets each time even though the result
// almost never changes between visits. Entries are busted whenever an asset is
// uploaded, renamed, or deleted through the mutating helpers below.
const attachmentCache = new Map<string, PageAttachment[]>()
const attachmentRequests = new Map<string, Promise<PageAttachment[]>>()

const attachmentListeners = new Set<(id: string) => void>()

/** Drops any cached attachment list for a page so the next read refetches. */
export function invalidatePageAttachments(pageId: string): void {
  attachmentCache.delete(pageId)
  attachmentRequests.delete(pageId)
  for (const refresh of attachmentListeners) refresh(pageId)
}

// A file operation may finish after its dialog closes without changing the
// page version. Refresh only the active page, ignoring superseded responses.
export function watchPageAttachments(
  pageId: string,
  onChange: (files: PageAttachment[]) => void,
) {
  let request = 0
  function refresh(id: string) {
    if (id !== pageId) return
    const ticket = ++request
    void getPageAttachments(pageId)
      .catch(() => [])
      .then((files) => {
        if (ticket === request) onChange(files)
      })
  }
  attachmentListeners.add(refresh)
  refresh(pageId)
  return () => {
    request++
    attachmentListeners.delete(refresh)
  }
}

export async function getPageAttachments(
  pageId: string,
): Promise<PageAttachment[]> {
  const cached = attachmentCache.get(pageId)
  if (cached) return cached

  const inFlight = attachmentRequests.get(pageId)
  if (inFlight) return inFlight

  const request = getAssets(pageId)
    .then((files) => {
      const attachments = listPageAttachments(files)
      // A restore or upload may have invalidated this request in flight.
      if (attachmentRequests.get(pageId) === request) {
        attachmentCache.set(pageId, attachments)
      }
      return attachments
    })
    .finally(() => {
      if (attachmentRequests.get(pageId) === request) {
        attachmentRequests.delete(pageId)
      }
    })

  attachmentRequests.set(pageId, request)
  return request
}

export async function uploadAsset(
  pageId: string,
  file: File,
  onUploadProgress?: (percent: number) => void,
): Promise<UploadAssetResponse> {
  const form = new FormData()
  form.append('file', file)
  const res = await fetchWithAuth<UploadAssetResponse>(
    `/api/pages/${pageId}/assets`,
    {
      method: 'POST',
      body: form,
      ...(onUploadProgress && { onUploadProgress }),
    },
  )
  invalidatePageAttachments(pageId)
  return res
}

const naturalOrder = new Intl.Collator(undefined, { numeric: true })

export async function getAssets(pageId: string): Promise<string[]> {
  const typedData = await fetchWithAuth<{ files: string[] }>(
    `/api/pages/${pageId}/assets`,
    {},
  )
  return typedData.files.slice().sort(naturalOrder.compare)
}

export async function deleteAsset(pageId: string, filename: string) {
  const res = await fetchWithAuth(
    `/api/pages/${pageId}/assets/${encodeURIComponent(filename)}`,
    {
      method: 'DELETE',
    },
  )
  invalidatePageAttachments(pageId)
  return res
}

export async function renameAsset(
  pageId: string,
  oldFilename: string,
  newFilename: string,
) {
  const res = await fetchWithAuth(`/api/pages/${pageId}/assets/rename`, {
    method: 'PUT',
    body: JSON.stringify({
      old_filename: oldFilename,
      new_filename: newFilename,
    }),
  })
  invalidatePageAttachments(pageId)
  return res
}
