import { ApiLocalizedError } from '@/lib/api/errors'
import {
  copyPage,
  getPageById,
  type Page,
  suggestSlug,
  updatePage,
} from '@/lib/api/pages'
import { useSessionStore } from '@/stores/session'
import { useTreeStore } from '@/stores/tree'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { sessionMatches, watchEditorSession } from './editorSession'
import {
  discardDraft,
  findDrafts,
  restoreDraft,
  trackDraft,
} from './localDraft'
import {
  prepareConflictReview,
  fieldsForPage,
  isDirtyState,
  usePageEditorStore,
} from './pageEditorStore'

vi.mock('@/lib/api/pages', async (original) => ({
  ...(await original<typeof import('@/lib/api/pages')>()),
  copyPage: vi.fn(),
  getPageById: vi.fn(),
  suggestSlug: vi.fn(),
  updatePage: vi.fn(),
}))

const page: Page = {
  id: 'one',
  title: 'Original',
  slug: 'original',
  path: 'original',
  version: 'v1',
  content: 'body',
  kind: 'page',
  tags: ['old'],
  frontmatterFields: [
    { path: ['owner'], type: 'text', editable: true, value: 'Alice' },
  ],
}
const server: Page = {
  ...page,
  title: 'Updated',
  version: 'v2',
  content: 'remote',
  tags: ['new'],
  frontmatterFields: [
    { path: ['owner'], type: 'text', editable: true, value: 'Bob' },
    { path: ['reviewer'], type: 'text', editable: true, value: 'Chen' },
  ],
}
const editor = usePageEditorStore
function visit(current: Page) {
  editor.setState({
    ...editor.getInitialState(),
    initialPage: current,
    page: current,
    editorUser: 'alice',
    title: current.title,
    slug: current.slug,
    content: current.content,
    tags: current.tags,
    frontmatterFields: fieldsForPage(current),
  })
}

const user = {
  id: 'alice',
  role: 'editor',
  username: 'alice',
  email: 'alice@example.org',
  totpEnabled: false,
} as const
const onFailure = vi.fn()
let tracker: ReturnType<typeof trackDraft>
beforeEach(() => {
  vi.clearAllMocks()
  useSessionStore.getState().setUser(user)
  useTreeStore.setState({
    getPageById: () => ({ ...page, children: null, parentId: 'root' }),
    reloadTree: vi.fn(),
  })
  vi.mocked(suggestSlug).mockResolvedValue('original-draft')
  visit(page)
  tracker = trackDraft('alice', page, onFailure)
})
afterEach(() => {
  tracker.stop()
  vi.restoreAllMocks()
  editor.setState(editor.getInitialState())
  useSessionStore.setState(useSessionStore.getInitialState())
  localStorage.clear()
})

it('persists on pagehide before the debounce and isolates users and pages', () => {
  editor.getState().setContent('local')
  window.dispatchEvent(new Event('pagehide'))
  const [record] = findDrafts('alice', page)
  expect(record.draft.content).toBe('local')
  expect(findDrafts('alice', { ...page, id: 'two' })).toEqual([])
  useSessionStore.getState().setUser({ ...user, id: 'bob' })
  expect(findDrafts('alice', page)).toEqual([])
  expect(findDrafts('bob', page)).toEqual([])
  expect(onFailure).not.toHaveBeenCalled()
})

it('restores the active writer after another tab discarded its record, then clears only the saved slot', () => {
  editor.getState().setContent('local')
  tracker.flush()
  const [record] = findDrafts('alice', page)
  discardDraft(record)
  expect(findDrafts('alice', page)).toEqual([])
  window.dispatchEvent(new Event('pagehide'))
  expect(findDrafts('alice', page)[0].draft.content).toBe('local')
  localStorage.setItem(
    record.key + 'other',
    JSON.stringify({ ...record.draft, content: 'other tab' }),
  )
  editor.getState().setPage({ ...page, content: 'local' })
  expect(findDrafts('alice', page).map((d) => d.draft.content)).toEqual([
    'other tab',
  ])
})

it('never removes an unsaved draft on storage failure and warns once', () => {
  editor.getState().setContent('first')
  tracker.flush()
  const [record] = findDrafts('alice', page)
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('quota')
  })
  editor.getState().setContent('second')
  expect(tracker.flush()).toBe(false)
  expect(tracker.flush()).toBe(false)
  expect(onFailure).toHaveBeenCalledTimes(1)
  expect(findDrafts('alice', page)[0]).toEqual(record)
})

it('stops writes before a tab receives the storage event and flushes to the original user', async () => {
  editor.getState().setContent('pending')
  const other = JSON.stringify({ state: { user: { ...user, id: 'bob' } } })
  const key = useSessionStore.persist.getOptions().name
  if (!key) throw new Error('Expected the persisted session storage key')
  const invalidate = vi.fn(() => {
    editor.getState().resetEditorState()
    tracker.stop()
  })
  const stop = watchEditorSession('alice', invalidate)
  try {
    window.dispatchEvent(
      new StorageEvent('storage', { key, newValue: localStorage.getItem(key) }),
    )
    expect(invalidate).not.toHaveBeenCalled()
    localStorage.setItem(key, other)
    expect(sessionMatches('alice')).toBe(false)
    await editor.getState().savePage()
    await editor.getState().savePage({ silent: true })
    await editor.getState().saveCopy(server, 'Copy')
    expect(updatePage).not.toHaveBeenCalled()
    expect(copyPage).not.toHaveBeenCalled()
    window.dispatchEvent(new StorageEvent('storage', { key, newValue: other }))
    expect(invalidate).toHaveBeenCalledOnce()
    expect(editor.getState().page).toBeNull()
    useSessionStore.getState().setUser(user)
    expect(findDrafts('alice', page)[0].draft.content).toBe('pending')
  } finally {
    stop()
  }
})

it('applies only local edits to newly loaded metadata and never auto-saves a recovery', async () => {
  editor.getState().setContent('local')
  tracker.flush()
  const [record] = findDrafts('alice', page)
  tracker.stop()
  visit(server)
  restoreDraft(server, record.draft)
  const state = editor.getState()
  expect(state.review).toBe('conflict')
  expect(state.tags).toEqual(['new'])
  expect(state.title).toBe('Updated')
  expect(state.frontmatterFields).toEqual(fieldsForPage(server))
  await state.savePage({ silent: true })
  await state.savePage()
  expect(updatePage).not.toHaveBeenCalled()
  vi.mocked(copyPage).mockResolvedValueOnce({
    ...server,
    id: 'two',
    slug: 'original-draft',
    path: 'original-draft',
    content: 'local',
  })
  await state.saveCopy(server, 'Copy')
  expect(copyPage).toHaveBeenCalledWith(
    'one',
    'root',
    'Copy',
    'original-draft',
    {
      version: 'v2',
      content: 'local',
      tags: undefined,
      frontmatterChanges: [],
    },
  )
  expect(isDirtyState(editor.getState())).toBe(false)
})

it('keeps a local metadata edit alongside a newer body, tag and reviewer', () => {
  editor
    .getState()
    .setFrontmatterFields([{ ...fieldsForPage(page)[0], value: 'My owner' }])
  editor.getState().setTags(['old', 'local'])
  tracker.flush()
  const [record] = findDrafts('alice', page)
  visit(server)
  restoreDraft(server, record.draft)
  expect(editor.getState().content).toBe('remote')
  expect(editor.getState().tags).toEqual(['new', 'local'])
  expect(editor.getState().frontmatterFields.map((f) => f.value)).toEqual([
    'My owner',
    'Chen',
  ])
})

it('keeps the original dirty state if the server ignores the draft or returns an invalid copy', async () => {
  editor.getState().setContent('local')
  tracker.flush()
  vi.mocked(copyPage)
    .mockResolvedValueOnce(server)
    .mockResolvedValueOnce(undefined as unknown as Page)
    .mockResolvedValueOnce({
      ...server,
      id: 'two',
      slug: 'original-draft',
      path: 'original-draft',
    })
  for (let i = 0; i < 3; i++) {
    await expect(editor.getState().saveCopy(server, 'Copy')).rejects.toThrow()
    expect(isDirtyState(editor.getState())).toBe(true)
    expect(findDrafts('alice', page)[0].draft.content).toBe('local')
  }
})

it('accepts a confirmed copy with rewritten attachment references and unchanged code examples', async () => {
  const content = '![asset](/assets/one/a.png)\n`/assets/one/a.png`'
  editor.getState().setContent(content)
  tracker.flush()
  vi.mocked(copyPage).mockResolvedValueOnce({
    ...server,
    id: 'two',
    slug: 'original-draft',
    path: 'original-draft',
    content: content.replace('assets/one/', 'assets/two/'),
  })
  await editor.getState().saveCopy(server, 'Copy')
  expect(findDrafts('alice', page)).toEqual([])
})

it('does not advance a draft to an unseen third revision after a second conflict', async () => {
  editor.getState().setContent('local')
  const conflict = new ApiLocalizedError({
    code: 'page_version_conflict',
    message: 'conflict',
    template: 'conflict',
  })
  vi.mocked(updatePage).mockRejectedValue(conflict)
  await expect(editor.getState().savePage({ silent: true })).rejects.toThrow()
  expect(editor.getState().review).toBe('conflict')
  await expect(
    editor.getState().savePage({ reviewed: server }),
  ).rejects.toThrow()
  expect(vi.mocked(updatePage).mock.calls.map((call) => call[1])).toEqual([
    'v1',
    'v2',
  ])
  expect(editor.getState().page?.version).toBe('v1')
  expect(editor.getState().content).toBe('local')
  await editor.getState().savePage({ silent: true })
  expect(updatePage).toHaveBeenCalledTimes(2)
})

function startReview(fresh = server, signal = new AbortController().signal) {
  editor.setState({ review: 'conflict', content: 'local' })
  vi.mocked(getPageById).mockResolvedValueOnce(fresh)
  return prepareConflictReview(page, signal)
}

it('rejects a late comparison after navigating even to the same document', async () => {
  const pending = startReview()
  visit({ ...page })
  await expect(pending).rejects.toThrow()
})

it.each([
  { ...server, version: '' },
  { ...server, id: 'other' },
])('rejects an incomplete or unrelated comparison', async (fresh) => {
  await expect(startReview(fresh)).rejects.toThrow()
  expect(updatePage).not.toHaveBeenCalled()
})

it('binds the conflict action to the current baseline, session and open dialog', async () => {
  const controller = new AbortController()
  const closed = await startReview(server, controller.signal)
  controller.abort()
  await expect(closed.save()).rejects.toThrow()
  const stale = await startReview()
  editor.setState({ page: { ...page, version: 'changed' } })
  await expect(stale.save()).rejects.toThrow()
  const changedUser = await startReview()
  useSessionStore.getState().setUser({ ...user, id: 'bob' })
  await expect(changedUser.save()).rejects.toThrow()
  await expect(changedUser.save('copy')).rejects.toThrow()
  expect(updatePage).not.toHaveBeenCalled()
  expect(copyPage).not.toHaveBeenCalled()
})

it('consumes the compared version once, even when the write fails', async () => {
  const action = await startReview()
  editor.getState().setContent('continued typing')
  vi.mocked(updatePage).mockRejectedValueOnce(new Error('write failed'))
  await expect(action.save()).rejects.toThrow('write failed')
  await expect(action.save()).rejects.toThrow()
  expect(updatePage).toHaveBeenCalledTimes(1)
  expect(vi.mocked(updatePage).mock.calls[0].slice(0, 5)).toEqual([
    page.id,
    server.version,
    page.title,
    page.slug,
    'continued typing',
  ])
  expect(editor.getState().page?.version).toBe(page.version)
})
