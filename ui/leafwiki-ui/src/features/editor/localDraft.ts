import { BASE_PATH } from '@/lib/config'
import type { Page } from '@/lib/api/pages'
import { useConfigStore } from '@/stores/config'
import { useSessionStore } from '@/stores/session'
import {
  isDirtyState,
  fieldsForPage,
  usePageEditorStore,
  type PageEditorState,
} from './pageEditorStore'
import {
  reconcileSavedProperties,
  type EditorPropertyField,
} from './typedFrontmatter'

export type Draft = Pick<
  PageEditorState,
  'title' | 'slug' | 'tags' | 'frontmatterFields' | 'content'
> & {
  version: string | null
  bodyChanged: boolean
  base: Pick<PageEditorState, 'title' | 'slug' | 'tags' | 'frontmatterFields'>
  savedAt: number
}

type StoredDraft = { key: string; draft: Draft }

function isField(field: EditorPropertyField) {
  return (
    field &&
    typeof field.key === 'string' &&
    typeof field.value === 'string' &&
    ['text', 'number', 'boolean', 'list', 'object', 'null', 'other'].includes(
      field.type,
    ) &&
    (!field.path ||
      (Array.isArray(field.path) &&
        field.path.every((v) => typeof v === 'string'))) &&
    (field.id === undefined || typeof field.id === 'string')
  )
}

function readDraft(key: string): Draft | undefined {
  const raw = localStorage.getItem(key)
  if (!raw) return
  try {
    const d: Draft = JSON.parse(raw)
    if (
      d &&
      typeof d.bodyChanged === 'boolean' &&
      d.base &&
      typeof d.base.title === 'string' &&
      typeof d.base.slug === 'string' &&
      Array.isArray(d.base.tags) &&
      d.base.tags.every((tag) => typeof tag === 'string') &&
      Array.isArray(d.base.frontmatterFields) &&
      d.base.frontmatterFields.every(isField) &&
      Number.isFinite(d.savedAt) &&
      (typeof d.version === 'string' || d.version === null) &&
      typeof d.title === 'string' &&
      typeof d.slug === 'string' &&
      typeof d.content === 'string' &&
      Array.isArray(d.tags) &&
      d.tags.every((tag) => typeof tag === 'string') &&
      Array.isArray(d.frontmatterFields) &&
      d.frontmatterFields.every(isField)
    )
      return d
  } catch {
    // A truncated record must not prevent access to the server document.
  }
}

function currentOwner() {
  const user = useSessionStore.getState().user
  if (user) return user.role === 'viewer' ? undefined : user.id
  return useConfigStore.getState().authDisabled ? 'local' : undefined
}

function prefix(userId: string, pageId: string) {
  return 'inkrill:draft:v1:' + JSON.stringify([BASE_PATH, userId, pageId]) + ':'
}

export function findDrafts(userId: string, page: Page): StoredDraft[] {
  if (currentOwner() !== userId) return []
  const start = prefix(userId, page.id)
  const drafts: StoredDraft[] = []
  for (let i = 0; i < localStorage.length; ++i) {
    const key = localStorage.key(i)
    if (!key?.startsWith(start)) continue
    const draft = readDraft(key)
    if (draft) drafts.push({ key, draft })
  }
  return drafts.sort((a, b) => b.draft.savedAt - a.draft.savedAt)
}

export function discardDraft(record: StoredDraft) {
  // Another tab may still be editing the same page.
  if (readDraft(record.key)?.savedAt === record.draft.savedAt)
    localStorage.removeItem(record.key)
}

export function restoreDraft(page: Page, draft: Draft) {
  const { base } = draft
  // Recreate reference identity for untouched rows after JSON round-tripping.
  // The same reconciliation used for edits during an in-flight save keeps
  // newer server fields and applies only the draft author's edits/deletions.
  const originals = new Map(
    base.frontmatterFields.map((field) => [field.id ?? field.key, field]),
  )
  const localFields = draft.frontmatterFields.map((field) => {
    const previous = originals.get(field.id ?? field.key)
    return previous &&
      previous.key === field.key &&
      previous.value === field.value &&
      previous.type === field.type
      ? previous
      : field
  })
  const frontmatterFields = reconcileSavedProperties(
    fieldsForPage(page),
    base.frontmatterFields,
    localFields,
  )
  const removed = new Set(base.tags.filter((tag) => !draft.tags.includes(tag)))
  const added = draft.tags.filter((tag) => !base.tags.includes(tag))
  const tags = [
    ...new Set([
      ...(page.tags ?? []).filter((tag) => !removed.has(tag)),
      ...added,
    ]),
  ]
  usePageEditorStore.setState({
    title: draft.title === base.title ? page.title : draft.title,
    slug: draft.slug === base.slug ? page.slug : draft.slug,
    content: draft.bodyChanged ? draft.content : page.content,
    tags,
    frontmatterFields,
    frontmatterErrors: {},
    review: page.version === draft.version ? 'restored' : 'conflict',
  })
}

// A distinct slot per visit prevents saves or cleanups in another tab from
// removing this editor's unsaved work. Write immediately on pagehide as well
// as after a short debounce, independently of server auto-save.
export function trackDraft(userId: string, visit: Page, onError: () => void) {
  const key =
    prefix(userId, visit.id) +
    (crypto.randomUUID?.() ?? Math.random().toString(36))
  let timer: ReturnType<typeof setTimeout> | undefined
  let pending: PageEditorState | undefined
  let latest: PageEditorState | undefined
  let written = false
  let warned = false
  const flush = () => {
    clearTimeout(timer)
    if (!pending) return true
    const state = pending
    try {
      if (state.page && isDirtyState(state)) {
        const { title, slug, content, tags, frontmatterFields } = state
        const draft: Draft = {
          base: {
            title: state.page.title,
            slug: state.page.slug,
            tags: state.page.tags ?? [],
            frontmatterFields: fieldsForPage(state.page),
          },
          bodyChanged: content !== state.page.content,
          title,
          slug,
          content,
          tags,
          frontmatterFields,
          version: state.review === 'conflict' ? null : state.page.version,
          savedAt: Date.now(),
        }
        localStorage.setItem(key, JSON.stringify(draft))
        written = true
      } else if (written) {
        localStorage.removeItem(key)
        written = false
      }
      pending = undefined
      return true
    } catch {
      if (!warned) onError()
      warned = true
      return false
    }
  }
  const unsubscribe = usePageEditorStore.subscribe((state) => {
    if (state.initialPage !== visit || currentOwner() !== userId) return
    latest = state
    pending = state
    clearTimeout(timer)
    if (!isDirtyState(state)) flush()
    else timer = setTimeout(flush, 250)
  })
  // If a second tab discards the visible record, the active editor still
  // owns its unsaved content. Re-check on departure even if no more keys
  // were pressed or the storage event has not run yet.
  const ensureStored = () => {
    if (!pending && written && latest) {
      try {
        if (!localStorage.getItem(key)) pending = latest
      } catch {
        pending = latest
      }
    }
    return flush()
  }
  const onStorage = (event: StorageEvent) => {
    if (event.key === key && event.newValue === null) ensureStored()
  }
  window.addEventListener('storage', onStorage)
  window.addEventListener('pagehide', ensureStored)
  window.addEventListener('beforeunload', ensureStored)
  document.addEventListener('visibilitychange', ensureStored)
  return {
    flush,
    stop() {
      unsubscribe()
      window.removeEventListener('storage', onStorage)
      window.removeEventListener('pagehide', ensureStored)
      window.removeEventListener('beforeunload', ensureStored)
      document.removeEventListener('visibilitychange', ensureStored)
      ensureStored()
    },
  }
}
