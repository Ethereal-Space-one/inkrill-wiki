import { invalidatePageAttachments } from './assets'
import { fetchWithAuth } from './auth'
import type { Page } from './pages'

export type RevisionUserLabel = {
  id: string
  username: string
}

export type Revision = {
  id: string
  pageId: string
  parentId?: string
  type: string
  authorId: string
  author?: RevisionUserLabel
  createdAt: string
  title: string
  slug: string
  kind: string
  path: string
  contentHash: string
  assetManifestHash: string
  pageCreatedAt?: string
  pageUpdatedAt?: string
  creatorId?: string
  lastAuthorId?: string
  summary?: string
}

export type RevisionAsset = {
  name: string
  sha256: string
  sizeBytes: number
  mimeType?: string
}

export type RevisionSnapshot = {
  revision: Revision
  content: string
  assets: RevisionAsset[]
  frontmatter?: Record<string, unknown>
}

export type RevisionAssetChange = {
  name: string
  status: 'added' | 'removed' | 'modified'
}

export type FrontmatterValue = {
  type:
    | 'missing'
    | 'null'
    | 'boolean'
    | 'string'
    | 'integer'
    | 'number'
    | 'array'
    | 'object'
  // Literal text, including the quotes around strings. Do not parse it.
  value: string
}

export type RevisionComparison = {
  base: RevisionSnapshot
  target: RevisionSnapshot
  contentChanged: boolean
  assetChanges: RevisionAssetChange[]
  frontmatterDiff?: {
    changes: {
      path: string
      before: FrontmatterValue
      after: FrontmatterValue
    }[]
    truncated: boolean
  }
}

export type RevisionListResponse = {
  revisions: Revision[]
  nextCursor: string
}

export async function listRevisions(
  pageId: string,
  cursor = '',
  limit = 50,
): Promise<RevisionListResponse> {
  const params = new URLSearchParams()
  if (cursor) params.set('cursor', cursor)
  params.set('limit', String(limit))
  const query = params.toString()
  return await fetchWithAuth<RevisionListResponse>(
    `/api/pages/${pageId}/revisions${query ? `?${query}` : ''}`,
  )
}

export async function getLatestRevision(pageId: string): Promise<Revision> {
  return await fetchWithAuth<Revision>(`/api/pages/${pageId}/revisions/latest`)
}

export async function getRevisionSnapshot(
  pageId: string,
  revisionId: string,
): Promise<RevisionSnapshot> {
  return await fetchWithAuth<RevisionSnapshot>(
    `/api/pages/${pageId}/revisions/${revisionId}`,
  )
}

export async function compareRevisions(
  pageId: string,
  baseRevisionId: string,
  targetRevisionId: string,
): Promise<RevisionComparison> {
  const params = new URLSearchParams({
    base: baseRevisionId,
    target: targetRevisionId,
  })
  return await fetchWithAuth<RevisionComparison>(
    `/api/pages/${pageId}/revisions/compare?${params.toString()}`,
  )
}

export type RestoreBaseline = {
  version: string
  latestRevisionId: string
  assetManifestHash: string
}

export async function restoreRevision(
  pageId: string,
  revisionId: string,
  baseline: RestoreBaseline,
) {
  const restored = await fetchWithAuth<Page>(
    `/api/pages/${pageId}/revisions/${revisionId}/restore`,
    {
      method: 'POST',
      body: JSON.stringify(baseline),
    },
  )
  invalidatePageAttachments(pageId)
  return restored
}

function encodeAssetName(name: string): string {
  return name
    .split('/')
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment))
    .join('/')
}

export function buildRevisionAssetUrl(
  pageId: string,
  revisionId: string,
  assetName: string,
): string {
  const normalizedAssetName = assetName.replace(/^\/+/, '')
  return `/api/pages/${pageId}/revisions/${revisionId}/assets/${encodeAssetName(
    normalizedAssetName,
  )}`
}

// Unlike a manifest entry, a Markdown URL has already been escaped by the
// renderer. Change its owner without escaping the path, query or fragment twice.
export function resolveRevisionAssetUrl(
  pageId: string,
  revisionId: string,
  src: string,
) {
  const path = src.startsWith('assets/') ? '/' + src : src
  const prefix = `/assets/${pageId}/`
  if (!path.startsWith(prefix)) return src
  const relative = path.slice(prefix.length)
  const [name] = relative.split(/[?#]/, 1)
  let decoded: string
  try {
    decoded = decodeURIComponent(name)
  } catch {
    // Legacy filenames can contain literal percent signs.
    decoded = name
  }
  if (
    !decoded ||
    decoded === '.' ||
    decoded === '..' ||
    /[/\\]/.test(decoded)
  ) {
    return src
  }
  return (
    buildRevisionAssetUrl(pageId, revisionId, decoded) +
    relative.slice(name.length)
  )
}
